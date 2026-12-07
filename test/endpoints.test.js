'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDatabase } = require('../src/db');
const { applyMigrations } = require('../src/migrate');
const {
  validateHost, createEndpoint, updateEndpoint, setEndpointEnabled,
  deleteEndpoint, listEndpoints, ValidationError,
} = require('../src/endpoints');

async function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-ep-'));
  const db = createDatabase({ databaseUrl: `file:${path.join(dir, 't.db')}` });
  await applyMigrations(db);
  return { dir, db, async close() { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('validateHost rejects URLs, credentials, paths, localhost, and private addresses', () => {
  assert.throws(() => validateHost('https://example.com'), /hostname or IP/);
  assert.throws(() => validateHost('user:pass@example.com'), /hostname or IP/);
  assert.throws(() => validateHost('example.com/path'), /hostname or IP/);
  assert.throws(() => validateHost('example.com:443'), /hostname or IP/);
  assert.throws(() => validateHost('example.com?x=1'), /hostname or IP/);
  assert.throws(() => validateHost('exa mple.com'), /hostname or IP/);
  assert.throws(() => validateHost('localhost'), /localhost/);
  assert.throws(() => validateHost('127.0.0.1'), /public address/);
  assert.throws(() => validateHost('192.168.1.1'), /public address/);
  assert.throws(() => validateHost('10.0.0.5'), /public address/);
  assert.throws(() => validateHost('::1'), /public address/);
  assert.throws(() => validateHost(''), /invalid/);
  assert.equal(validateHost('Example.COM'), 'example.com');
  assert.equal(validateHost('203.0.113.10'), '203.0.113.10');
  assert.equal(validateHost('2001:db8::1'), '2001:db8::1');
});

test('create: defaults (443, TLS, sni/host_header from host), duplicates rejected, audit written', async () => {
  const ctx = await tempDb();
  try {
    const e = await createEndpoint(ctx.db, { name: 'EU', host: 'eu.example.com' });
    assert.equal(e.port, 443);
    assert.equal(e.tls, true);
    assert.equal(e.sni, 'eu.example.com');
    assert.equal(e.hostHeader, 'eu.example.com');
    await assert.rejects(() => createEndpoint(ctx.db, { name: 'eu', host: 'other.example.com' }), ValidationError);
    await assert.rejects(() => createEndpoint(ctx.db, { name: 'Other', host: 'EU.EXAMPLE.COM' }), ValidationError);
    await assert.rejects(() => createEndpoint(ctx.db, { name: 'Bad', host: 'bad.example.com', port: 8443 }), ValidationError);
    await assert.rejects(() => createEndpoint(ctx.db, { name: 'IP', host: '203.0.113.10' }), ValidationError);
    const ip = await createEndpoint(ctx.db, { name: 'IP2', host: '203.0.113.11', sni: 'sni.example.com' });
    assert.equal(ip.sni, 'sni.example.com');
    const audit = await ctx.db.execute("SELECT COUNT(*) AS c FROM audit_events WHERE action = 'endpoint.created'");
    assert.equal(Number(audit.rows[0].c), 2);
    const all = await listEndpoints(ctx.db);
    assert.equal(all.length, 2);
    assert.equal(all[0].sortOrder, 0);
    assert.equal(all[1].sortOrder, 1);
  } finally { await ctx.close(); }
});

test('update/toggle/delete: validation holds and audit rows are written in the same transaction', async () => {
  const ctx = await tempDb();
  try {
    const e = await createEndpoint(ctx.db, { name: 'A', host: 'a.example.com' });
    const updated = await updateEndpoint(ctx.db, e.id, { name: 'A2', host: 'a2.example.com', tls: false });
    assert.equal(updated.name, 'A2');
    assert.equal(updated.tls, false);
    assert.equal(updated.sni, null);
    await assert.rejects(() => updateEndpoint(ctx.db, e.id, { name: 'A2', host: 'http://x.example.com' }), ValidationError);
    const toggled = await setEndpointEnabled(ctx.db, e.id, false);
    assert.equal(toggled.enabled, false);
    await deleteEndpoint(ctx.db, e.id);
    assert.equal((await listEndpoints(ctx.db)).length, 0);
    const actions = await ctx.db.execute('SELECT action FROM audit_events ORDER BY id');
    assert.deepEqual(actions.rows.map((r) => r.action), [
      'endpoint.created', 'endpoint.updated', 'endpoint.disabled', 'endpoint.deleted',
    ]);
  } finally { await ctx.close(); }
});
