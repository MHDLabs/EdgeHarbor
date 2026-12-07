'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDatabase } = require('../src/db');
const { applyMigrations } = require('../src/migrate');
const { createSubscriber, resetSubscriberUsage } = require('../src/subscribers');
const { createUsagePoller } = require('../src/usage-poller');

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-poll-'));
  const db = createDatabase({ databaseUrl: `file:${path.join(dir, 't.db')}` });
  await applyMigrations(db);
  const key = crypto.randomBytes(32);
  const { subscriber } = await createSubscriber(db, key, { name: 'Ali' });
  const row = await db.execute('SELECT stats_id FROM subscribers WHERE id = ?', [subscriber.id]);
  const statsId = row.rows[0].stats_id;
  return { dir, db, key, subscriber, statsId, async close() { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

async function usageOf(db, id) {
  const r = await db.execute('SELECT * FROM subscriber_usage WHERE subscriber_id = ?', [id]);
  return r.rows[0];
}
async function accountingOf(db) {
  const r = await db.execute('SELECT * FROM accounting_state WHERE id = 1');
  return r.rows[0];
}

function pollerFor(ctx, stats, status = { available: true, state: 'running' }) {
  let flips = 0;
  const poller = createUsagePoller({
    db: ctx.db,
    queryStatsFn: async () => stats,
    getStatusFn: () => status,
    onStateFlip: async () => { flips += 1; },
    intervalMs: 10000,
  });
  return { poller, get flips() { return flips; } };
}

test('poller accumulates deltas only, in the same transaction as last-seen counters', async () => {
  const ctx = await setup();
  try {
    const stats = { ok: true, perUser: new Map([[ctx.statsId, { uplink: 100, downlink: 200 }]]), rawAt: Date.now() };
    const { poller } = pollerFor(ctx, stats);
    // First sample from zero baselines: counters start at 0 in a fresh row,
    // so the first delta is the full current value.
    const r1 = await poller.pollOnce();
    assert.equal(r1.ok, true);
    let u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 100);
    assert.equal(Number(u.xray_upload_last), 100);
    // Second sample adds only the delta.
    stats.perUser.set(ctx.statsId, { uplink: 150, downlink: 260 });
    await poller.pollOnce();
    u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 150);
    assert.equal(Number(u.download_total_bytes), 260);
    assert.equal(Number(u.xray_download_last), 260);
    // A counter for another stats-id is ignored.
    stats.perUser.set('u-999@edgeharbor.invalid', { uplink: 9999, downlink: 9999 });
    await poller.pollOnce();
    u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 150);
  } finally { await ctx.close(); }
});

test('poller: missing counter zeroes last-seen (totals frozen) so the next sample counts from zero', async () => {
  const ctx = await setup();
  try {
    const stats = { ok: true, perUser: new Map([[ctx.statsId, { uplink: 500, downlink: 500 }]]), rawAt: Date.now() };
    const { poller } = pollerFor(ctx, stats);
    await poller.pollOnce();
    // Missing counter (restart, no traffic yet): totals frozen, last-seen
    // zeroed so identical post-restart traffic is not lost as a zero delta.
    stats.perUser = new Map();
    const empty = await poller.pollOnce();
    assert.equal(empty.zeroed, 1);
    let u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 500);
    assert.equal(Number(u.xray_upload_last), 0);
    // Counters reappear smaller (restart): delta is the current value.
    stats.perUser = new Map([[ctx.statsId, { uplink: 30, downlink: 40 }]]);
    const r = await poller.pollOnce();
    assert.equal(r.restarts, 0, 'the empty poll already re-baselined; no restart audit is needed');
    u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 530);
    assert.equal(Number(u.download_total_bytes), 540);
    const audits = await ctx.db.execute("SELECT * FROM audit_events WHERE action = 'stats.restart_detected'");
    assert.equal(audits.rows.length, 0);
  } finally { await ctx.close(); }
});

test('poller: counter smaller than last-seen without an empty poll in between is a restart (delta = current, audit written)', async () => {
  const ctx = await setup();
  try {
    const stats = { ok: true, perUser: new Map([[ctx.statsId, { uplink: 500, downlink: 500 }]]), rawAt: Date.now() };
    const { poller } = pollerFor(ctx, stats);
    await poller.pollOnce();
    stats.perUser = new Map([[ctx.statsId, { uplink: 30, downlink: 40 }]]);
    const r = await poller.pollOnce();
    assert.equal(r.restarts, 1);
    const u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 530);
    const audits = await ctx.db.execute("SELECT * FROM audit_events WHERE action = 'stats.restart_detected'");
    assert.equal(audits.rows.length, 1);
    assert.equal(audits.rows[0].actor, 'system');
  } finally { await ctx.close(); }
});

test('poller: a failed query never changes usage or last-seen, never reactivates, and records the failure', async () => {
  const ctx = await setup();
  try {
    const good = { ok: true, perUser: new Map([[ctx.statsId, { uplink: 100, downlink: 100 }]]), rawAt: Date.now() };
    const { poller } = pollerFor(ctx, good);
    await poller.pollOnce();
    // Make the subscriber quota-exceeded, then fail the stats query: the
    // failure must not touch usage, and the state must stay exceeded.
    await ctx.db.execute('UPDATE subscribers SET quota_bytes = 50 WHERE id = ?', [ctx.subscriber.id]);
    const failing = createUsagePoller({
      db: ctx.db,
      queryStatsFn: async () => ({ ok: false, error: 'timeout', rawAt: Date.now() }),
      getStatusFn: () => ({ available: true, state: 'running' }),
      intervalMs: 10000,
    });
    const r = await failing.pollOnce();
    assert.equal(r.ok, false);
    const u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 100);
    assert.equal(Number(u.xray_upload_last), 100);
    assert.equal(u.accounting_state, 'degraded');
    const acc = await accountingOf(ctx.db);
    assert.equal(Number(acc.consecutive_failures), 1);
    assert.equal(acc.last_error, 'timeout');
    // A later success clears the failure count and restores healthy.
    const r2 = await poller.pollOnce();
    assert.equal(r2.ok, true);
    const acc2 = await accountingOf(ctx.db);
    assert.equal(Number(acc2.consecutive_failures), 0);
    assert.equal(acc2.last_error, null);
    const u2 = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(u2.accounting_state, 'healthy');
  } finally { await ctx.close(); }
});

test('poller: does not poll when Xray is not running; does not overlap runs; interval validated', async () => {
  const ctx = await setup();
  try {
    let calls = 0;
    const poller = createUsagePoller({
      db: ctx.db,
      queryStatsFn: async () => { calls += 1; return { ok: true, perUser: new Map(), rawAt: Date.now() }; },
      getStatusFn: () => ({ available: false, state: 'stopped' }),
      intervalMs: 10000,
    });
    const skipped = await poller.pollOnce();
    assert.equal(skipped.skipped, 'xray-unavailable');
    assert.equal(calls, 0);

    // Overlap: a slow stats query blocks a concurrent pollOnce.
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const slow = createUsagePoller({
      db: ctx.db,
      queryStatsFn: async () => { await gate; return { ok: true, perUser: new Map(), rawAt: Date.now() }; },
      getStatusFn: () => ({ available: true, state: 'running' }),
      intervalMs: 10000,
    });
    const first = slow.pollOnce();
    const second = await slow.pollOnce();
    assert.equal(second.skipped, 'overlap');
    release();
    await first;

    assert.throws(() => createUsagePoller({
      db: ctx.db, queryStatsFn: async () => ({}), getStatusFn: () => ({}), intervalMs: 999,
    }), /poll interval/);
  } finally { await ctx.close(); }
});

test('poller: state flip on a quota crossing triggers the rebuild callback exactly once per crossing tick', async () => {
  const ctx = await setup();
  try {
    await ctx.db.execute('UPDATE subscribers SET quota_bytes = 100 WHERE id = ?', [ctx.subscriber.id]);
    const stats = { ok: true, perUser: new Map([[ctx.statsId, { uplink: 60, downlink: 0 }]]), rawAt: Date.now() };
    const h = pollerFor(ctx, stats);
    await h.poller.pollOnce();
    assert.equal(h.flips, 0, '60 < 100: still active');
    stats.perUser.set(ctx.statsId, { uplink: 60, downlink: 40 });
    await h.poller.pollOnce();
    assert.equal(h.flips, 1, '100 >= 100: quota-exceeded flip');
    await h.poller.pollOnce();
    assert.equal(h.flips, 1, 'no further flip while the state is stable');
  } finally { await ctx.close(); }
});

test('poller: after a manual reset, the next sample re-baselines instead of counting old traffic', async () => {
  const ctx = await setup();
  try {
    const stats = { ok: true, perUser: new Map([[ctx.statsId, { uplink: 900, downlink: 900 }]]), rawAt: Date.now() };
    const { poller } = pollerFor(ctx, stats);
    await poller.pollOnce();
    await resetSubscriberUsage(ctx.db, ctx.subscriber.id);
    const r = await poller.pollOnce();
    assert.equal(r.ok, true);
    const u = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u.upload_total_bytes), 0, 'pre-reset traffic must not be counted as new usage');
    assert.equal(Number(u.xray_upload_last), 900);
    stats.perUser.set(ctx.statsId, { uplink: 950, downlink: 900 });
    await poller.pollOnce();
    const u2 = await usageOf(ctx.db, ctx.subscriber.id);
    assert.equal(Number(u2.upload_total_bytes), 50);
  } finally { await ctx.close(); }
});
