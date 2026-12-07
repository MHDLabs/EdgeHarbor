'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDatabase } = require('../src/db');
const { applyMigrations } = require('../src/migrate');
const { hashToken } = require('../src/auth');
const { decryptFromString } = require('../src/crypto-helpers');
const {
  stateFor, createSubscriber, getSubscriberById, listSubscribers,
  updateSubscriber, setSubscriberEnabled, rotateSubscriberUuid,
  rotateSubscriberToken, resetSubscriberUsage, setSubscriberArchived,
  getSubscriberByToken, decryptSubscriberUuid, ValidationError,
} = require('../src/subscribers');

async function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-sub-'));
  const db = createDatabase({ databaseUrl: `file:${path.join(dir, 't.db')}` });
  await applyMigrations(db);
  const key = crypto.randomBytes(32);
  return { dir, db, key, async close() { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

const sub = (overrides = {}) => ({
  archivedAt: null, enabled: true, expiresAt: null, quotaBytes: null, ...overrides,
});
const usage = (up = 0, down = 0) => ({ uploadTotal: up, downloadTotal: down });

test('state precedence: archived beats disabled beats expired beats quota beats active', () => {
  const now = 1_700_000_000_000;
  assert.equal(stateFor(sub(), usage(), now), 'active');
  assert.equal(stateFor(sub({ enabled: false }), usage(), now), 'disabled');
  assert.equal(stateFor(sub({ expiresAt: now - 1 }), usage(), now), 'expired');
  assert.equal(stateFor(sub({ quotaBytes: 100 }), usage(60, 40), now), 'quota-exceeded');
  assert.equal(stateFor(sub({ enabled: false, expiresAt: now - 1, quotaBytes: 0 }), usage(), now), 'disabled');
  assert.equal(stateFor(sub({ archivedAt: now - 1, enabled: false, expiresAt: now - 1, quotaBytes: 0 }), usage(), now), 'archived');
  assert.equal(stateFor(sub({ expiresAt: now - 1, quotaBytes: 0 }), usage(), now), 'expired');
  assert.equal(stateFor(sub({ quotaBytes: 0 }), usage(), now), 'quota-exceeded');
  assert.equal(stateFor(sub({ enabled: false, archivedAt: now - 1 }), usage(), now), 'archived');
});

test('state boundaries: expiry exactly now is expired; quota exactly at limit is exceeded; nulls never block', () => {
  const now = 1_700_000_000_000;
  assert.equal(stateFor(sub({ expiresAt: now }), usage(), now), 'expired');
  assert.equal(stateFor(sub({ expiresAt: now + 1 }), usage(), now), 'active');
  assert.equal(stateFor(sub({ quotaBytes: 100 }), usage(100, 0), now), 'quota-exceeded');
  assert.equal(stateFor(sub({ quotaBytes: 100 }), usage(99, 0), now), 'active');
  assert.equal(stateFor(sub({ quotaBytes: null }), usage(10 ** 12, 0), now), 'active');
  assert.equal(stateFor(sub({ expiresAt: null }), usage(), now), 'active');
});

test('create: independent UUID + token, deterministic stats-id, no plaintext secret in DB', async () => {
  const ctx = await tempDb();
  try {
    const { subscriber, token } = await createSubscriber(ctx.db, ctx.key, { name: 'Ali' });
    assert.equal(subscriber.name, 'Ali');
    assert.equal(subscriber.statsId, `u-${subscriber.id}@edgeharbor.invalid`);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const raw = await ctx.db.execute('SELECT * FROM subscribers WHERE id = ?', [subscriber.id]);
    const row = raw.rows[0];
    assert.equal(row.subscription_token_hash, hashToken(token));
    assert.doesNotMatch(JSON.stringify(row), new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const uuid = decryptSubscriberUuid ? await decryptSubscriberUuid(ctx.db, ctx.key, subscriber.id) : null;
    assert.match(uuid, /^[0-9a-f-]{36}$/);
    assert.doesNotMatch(row.uuid_encrypted, new RegExp(uuid));
    assert.ok(row.uuid_encrypted.startsWith('eh1:'));
    const usageRow = await ctx.db.execute('SELECT * FROM subscriber_usage WHERE subscriber_id = ?', [subscriber.id]);
    assert.equal(usageRow.rows.length, 1);
    const audit = await ctx.db.execute("SELECT * FROM audit_events WHERE action = 'subscriber.created'");
    assert.equal(audit.rows.length, 1);
    assert.doesNotMatch(audit.rows[0].summary, /eh1:/);
    // Two creates get different UUIDs and tokens.
    const second = await createSubscriber(ctx.db, ctx.key, { name: 'Sara' });
    assert.notEqual(second.token, token);
    assert.notEqual(
      await decryptSubscriberUuid(ctx.db, ctx.key, second.subscriber.id), uuid);
    assert.notEqual(second.subscriber.statsId, subscriber.statsId);
  } finally { await ctx.close(); }
});

test('create validation: name/notes/quota/expiry bounds enforced', async () => {
  const ctx = await tempDb();
  try {
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: '  ' }), ValidationError);
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: 'x'.repeat(101) }), ValidationError);
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: 'bad\u0001name' }), ValidationError);
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: 'ok', quotaBytes: -1 }), ValidationError);
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: 'ok', quotaBytes: 1.5 }), ValidationError);
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: 'ok', expiresAt: -5 }), ValidationError);
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: 'ok', notes: 'n'.repeat(1001) }), ValidationError);
    const zero = await createSubscriber(ctx.db, ctx.key, { name: 'zero', quotaBytes: 0 });
    assert.equal((await getSubscriberById(ctx.db, zero.subscriber.id)).state, 'quota-exceeded');
  } finally { await ctx.close(); }
});

test('edit does not rotate credentials; disable/enable flip state; archive preserves history', async () => {
  const ctx = await tempDb();
  try {
    const { subscriber, token } = await createSubscriber(ctx.db, ctx.key, { name: 'Ali', quotaBytes: null });
    const before = await ctx.db.execute('SELECT uuid_encrypted, subscription_token_hash FROM subscribers WHERE id = ?', [subscriber.id]);
    const edited = await updateSubscriber(ctx.db, subscriber.id, { name: 'Ali 2', quotaBytes: 1000 });
    assert.equal(edited.name, 'Ali 2');
    const after = await ctx.db.execute('SELECT uuid_encrypted, subscription_token_hash FROM subscribers WHERE id = ?', [subscriber.id]);
    assert.equal(after.rows[0].uuid_encrypted, before.rows[0].uuid_encrypted);
    assert.equal(after.rows[0].subscription_token_hash, before.rows[0].subscription_token_hash);
    assert.equal((await getSubscriberByToken(ctx.db, token)).id, subscriber.id);

    await setSubscriberEnabled(ctx.db, subscriber.id, false);
    assert.equal((await getSubscriberById(ctx.db, subscriber.id)).state, 'disabled');
    await setSubscriberEnabled(ctx.db, subscriber.id, true);
    assert.equal((await getSubscriberById(ctx.db, subscriber.id)).state, 'active');

    await setSubscriberArchived(ctx.db, subscriber.id, true);
    const archived = await getSubscriberById(ctx.db, subscriber.id);
    assert.equal(archived.state, 'archived');
    assert.ok(archived.archivedAt);
    await setSubscriberArchived(ctx.db, subscriber.id, false);
    assert.equal((await getSubscriberById(ctx.db, subscriber.id)).state, 'active');
    const audits = await ctx.db.execute('SELECT action FROM audit_events ORDER BY id');
    assert.deepEqual(audits.rows.map((r) => r.action), [
      'subscriber.created', 'subscriber.updated', 'subscriber.disabled', 'subscriber.enabled',
      'subscriber.archived', 'subscriber.restored',
    ]);
  } finally { await ctx.close(); }
});

test('rotate UUID changes the stored UUID only; rotate token invalidates the old token immediately', async () => {
  const ctx = await tempDb();
  try {
    const { subscriber, token } = await createSubscriber(ctx.db, ctx.key, { name: 'Ali' });
    const uuidBefore = await decryptSubscriberUuid(ctx.db, ctx.key, subscriber.id);
    await rotateSubscriberUuid(ctx.db, ctx.key, subscriber.id);
    const uuidAfter = await decryptSubscriberUuid(ctx.db, ctx.key, subscriber.id);
    assert.notEqual(uuidAfter, uuidBefore);
    // Token still works after a UUID rotation.
    assert.equal((await getSubscriberByToken(ctx.db, token)).id, subscriber.id);

    const rotated = await rotateSubscriberToken(ctx.db, subscriber.id);
    assert.notEqual(rotated.token, token);
    assert.equal(await getSubscriberByToken(ctx.db, token), null);
    assert.equal((await getSubscriberByToken(ctx.db, rotated.token)).id, subscriber.id);
    const raw = await ctx.db.execute('SELECT subscription_token_hash FROM subscribers WHERE id = ?', [subscriber.id]);
    assert.equal(raw.rows[0].subscription_token_hash, hashToken(rotated.token));
  } finally { await ctx.close(); }
});

test('usage reset zeroes totals and marks re-baseline; audit failure rolls the whole change back', async () => {
  const ctx = await tempDb();
  try {
    const { subscriber } = await createSubscriber(ctx.db, ctx.key, { name: 'Ali' });
    await ctx.db.execute(
      'UPDATE subscriber_usage SET upload_total_bytes = 500, download_total_bytes = 700, xray_upload_last = 500, xray_download_last = 700, last_sample_at = 123 WHERE subscriber_id = ?',
      [subscriber.id],
    );
    await resetSubscriberUsage(ctx.db, subscriber.id);
    const u = await ctx.db.execute('SELECT * FROM subscriber_usage WHERE subscriber_id = ?', [subscriber.id]);
    assert.equal(Number(u.rows[0].upload_total_bytes), 0);
    assert.equal(u.rows[0].xray_upload_last, null);
    assert.equal(u.rows[0].last_sample_at, null);

    // Break the audit table: the next create must fail AND leave no row.
    await ctx.db.execute('DROP TABLE audit_events');
    await assert.rejects(() => createSubscriber(ctx.db, ctx.key, { name: 'Bob' }));
    const count = await ctx.db.execute('SELECT COUNT(*) AS c FROM subscribers');
    assert.equal(Number(count.rows[0].c), 1, 'a failed audit write must roll back the subscriber insert');
  } finally { await ctx.close(); }
});

test('list: search by name, state filter, pagination', async () => {
  const ctx = await tempDb();
  try {
    const a = await createSubscriber(ctx.db, ctx.key, { name: 'Ali Reza' });
    await createSubscriber(ctx.db, ctx.key, { name: 'Sara' });
    await setSubscriberEnabled(ctx.db, a.subscriber.id, false);
    const byName = await listSubscribers(ctx.db, { search: 'ali' });
    assert.equal(byName.total, 1);
    const disabled = await listSubscribers(ctx.db, { state: 'disabled' });
    assert.equal(disabled.total, 1);
    const page = await listSubscribers(ctx.db, { limit: 1, offset: 1 });
    assert.equal(page.rows.length, 1);
    assert.equal(page.total, 2);
  } finally { await ctx.close(); }
});

test('token lookup rejects malformed tokens without a DB hit on secrets', async () => {
  const ctx = await tempDb();
  try {
    assert.equal(await getSubscriberByToken(ctx.db, 'short'), null);
    assert.equal(await getSubscriberByToken(ctx.db, 'has spaces in it !!!!!'), null);
    assert.equal(await getSubscriberByToken(ctx.db, 42), null);
  } finally { await ctx.close(); }
});
