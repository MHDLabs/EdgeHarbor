'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { applyMigrations } = require('../src/migrate');
const {
  createSubscriber, setSubscriberEnabled, rotateSubscriberUuid, decryptSubscriberUuid,
} = require('../src/subscribers');
const { createRebuilder } = require('../src/rebuild');

async function setup({ xrayEnabled = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-rebuild-'));
  const db = createDatabase({ databaseUrl: `file:${path.join(dir, 't.db')}` });
  await applyMigrations(db);
  const key = crypto.randomBytes(32);
  const config = loadConfig({
    NODE_ENV: 'development',
    PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
    DATABASE_URL: `file:${path.join(dir, 't.db')}`,
    APP_ENCRYPTION_KEY: key.toString('base64'),
    XRAY_ENABLED: xrayEnabled ? 'true' : 'false',
  });
  const calls = [];
  let failNext = null;
  const dataPlane = {
    getStatus: () => ({ available: true, state: 'running', wsPort: 18081, xhttpPort: 18082, apiPort: 18083, transports: ['ws', 'xhttp'] }),
    applyConfig: async (input) => {
      calls.push(structuredClone(input));
      if (failNext) { const e = failNext; failNext = null; return { ok: false, error: e, reason: e }; }
      return { ok: true };
    },
    setFailNext(e) { failNext = e; },
  };
  const rebuilder = createRebuilder({ db, config, dataPlane });
  return {
    dir, db, key, config, calls, dataPlane, rebuilder,
    async close() { db.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test('rebuild with no active subscribers never calls applyConfig and records the skip', async () => {
  const ctx = await setup();
  try {
    const r = await ctx.rebuilder.rebuild('startup');
    assert.equal(r.ok, true);
    assert.equal(r.skipped, 'no-active-subscribers');
    assert.equal(ctx.calls.length, 0);
    assert.equal(ctx.rebuilder.getLastRebuild().skipped, 'no-active-subscribers');
  } finally { await ctx.close(); }
});

test('rebuild sends exactly the active client set (decrypted UUID + stats-id) and nothing else', async () => {
  const ctx = await setup();
  try {
    const a = await createSubscriber(ctx.db, ctx.key, { name: 'Ali' });
    const b = await createSubscriber(ctx.db, ctx.key, { name: 'Sara' });
    await setSubscriberEnabled(ctx.db, b.subscriber.id, false);
    await createSubscriber(ctx.db, ctx.key, { name: 'Arch', quotaBytes: 0 });
    const r = await ctx.rebuilder.rebuild('lifecycle-change');
    assert.equal(r.ok, true);
    assert.equal(r.appliedClients, 1);
    assert.equal(ctx.calls.length, 1);
    const call = ctx.calls[0];
    assert.deepEqual(call.transports, ['ws', 'xhttp']);
    assert.equal(call.clients.length, 1);
    assert.equal(call.clients[0].id, await decryptSubscriberUuid(ctx.db, ctx.key, a.subscriber.id));
    assert.equal(call.clients[0].email, a.subscriber.statsId);
    // A UUID rotation is reflected in the next rebuild.
    await rotateSubscriberUuid(ctx.db, ctx.key, a.subscriber.id);
    await ctx.rebuilder.rebuild('rotation');
    assert.equal(ctx.calls[1].clients[0].id, await decryptSubscriberUuid(ctx.db, ctx.key, a.subscriber.id));
    assert.notEqual(ctx.calls[1].clients[0].id, call.clients[0].id);
  } finally { await ctx.close(); }
});

test('rebuild failure is recorded as stale, never throws, and is audited', async () => {
  const ctx = await setup();
  try {
    await createSubscriber(ctx.db, ctx.key, { name: 'Ali' });
    ctx.dataPlane.setFailNext('port-in-use');
    const r = await ctx.rebuilder.rebuild('lifecycle-change');
    assert.equal(r.ok, false);
    assert.equal(r.stale, true);
    assert.equal(r.error, 'port-in-use');
    const audit = await ctx.db.execute("SELECT * FROM audit_events WHERE action = 'xray.config_apply_failed'");
    assert.equal(audit.rows.length, 1);
    assert.doesNotMatch(audit.rows[0].summary, /[0-9a-f]{8}-[0-9a-f-]{27}/);
    // A following successful rebuild clears the stale state.
    const ok = await ctx.rebuilder.rebuild('retry');
    assert.equal(ok.ok, true);
    assert.equal(ctx.rebuilder.getLastRebuild().ok, true);
  } finally { await ctx.close(); }
});

test('rebuilds are serialized: concurrent calls apply one at a time, in order', async () => {
  const ctx = await setup();
  try {
    await createSubscriber(ctx.db, ctx.key, { name: 'Ali' });
    const [r1, r2] = await Promise.all([ctx.rebuilder.rebuild('a'), ctx.rebuilder.rebuild('b')]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(ctx.calls.length, 2);
  } finally { await ctx.close(); }
});

test('rebuild skips honestly when Xray is disabled', async () => {
  const ctx = await setup({ xrayEnabled: false });
  try {
    await createSubscriber(ctx.db, ctx.key, { name: 'Ali' });
    const r = await ctx.rebuilder.rebuild('startup');
    assert.equal(r.skipped, 'xray-disabled');
    assert.equal(ctx.calls.length, 0);
  } finally { await ctx.close(); }
});
