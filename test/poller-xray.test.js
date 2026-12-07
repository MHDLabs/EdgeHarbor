'use strict';
// Integration: the usage poller against the REAL pinned Xray binary.
// Skips honestly when the /tmp fixture is absent; never mocks Xray here.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createSubscriber } = require('../src/subscribers');
const { createRebuilder } = require('../src/rebuild');
const { createUsagePoller } = require('../src/usage-poller');
const { decryptSubscriberUuid } = require('../src/subscribers');
const {
  pinnedBinary, makeManager, clientConfigJson, startXrayClient,
  fetchViaProxy, startTarget, freePort, waitPort,
} = require('./xray-e2e-helpers');

const BIN = pinnedBinary();
const skipNoBin = BIN ? false : 'pinned Xray binary absent from /tmp (local fixture only)';

test('poller + rebuild with real Xray: traffic accumulates, restart preserves totals, new traffic adds deltas', { skip: skipNoBin }, async () => {
  const ctx = await makeManager({ transports: ['ws'] });
  try {
    const { subscriber } = await createSubscriber(ctx.db, ctx.config.encryptionKey, { name: 'Ali' });
    const uuid = await decryptSubscriberUuid(ctx.db, ctx.config.encryptionKey, subscriber.id);
    const statsId = subscriber.statsId;

    const rebuilder = createRebuilder({ db: ctx.db, config: ctx.config, dataPlane: ctx.manager });
    const applied = await rebuilder.rebuild('test');
    assert.equal(applied.ok, true, JSON.stringify(applied));
    assert.equal(ctx.manager.getStatus().state, 'running');

    const poller = createUsagePoller({
      db: ctx.db,
      queryStatsFn: () => ctx.manager.queryStats(),
      getStatusFn: () => ctx.manager.getStatus(),
      intervalMs: 10000,
    });

    const target = await startTarget((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('hello-poller'); });
    const httpPort = await freePort();
    const client = { id: uuid, email: statsId };
    const xclient = await startXrayClient(BIN, clientConfigJson({
      transport: 'ws', serverHost: '127.0.0.1', serverPort: ctx.wsPort, client, httpPort,
    }), ctx.dir, 'poller-client');
    assert.equal(await waitPort(httpPort), true);
    try {
      const fetched = await fetchViaProxy({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/` });
      assert.equal(fetched.status, 200);
      assert.equal(fetched.body, 'hello-poller');
    } finally {
      await xclient.stop();
      target.server.close();
    }

    const first = await poller.pollOnce();
    assert.equal(first.ok, true, JSON.stringify(first));
    let usage = await ctx.db.execute('SELECT * FROM subscriber_usage WHERE subscriber_id = ?', [subscriber.id]);
    const up1 = Number(usage.rows[0].upload_total_bytes);
    const down1 = Number(usage.rows[0].download_total_bytes);
    assert.ok(up1 > 0, `uplink total must be > 0, got ${up1}`);
    assert.ok(down1 > 0, `downlink total must be > 0, got ${down1}`);

    // Restart Xray (stop + re-apply): counters reset server-side. A poll
    // with no new traffic must leave totals untouched.
    await ctx.manager.stop();
    assert.equal((await ctx.manager.applyConfig({
      transports: ['ws'], clients: [client],
      wsPort: ctx.wsPort, xhttpPort: ctx.xhttpPort, apiPort: ctx.apiPort,
    })).ok, true);
    const afterRestart = await poller.pollOnce();
    assert.equal(afterRestart.ok, true);
    usage = await ctx.db.execute('SELECT * FROM subscriber_usage WHERE subscriber_id = ?', [subscriber.id]);
    assert.equal(Number(usage.rows[0].upload_total_bytes), up1);
    assert.equal(Number(usage.rows[0].download_total_bytes), down1);

    // New traffic after the restart adds on top of the preserved totals.
    const target2 = await startTarget((req, res) => { res.writeHead(200); res.end('again'); });
    const httpPort2 = await freePort();
    const xclient2 = await startXrayClient(BIN, clientConfigJson({
      transport: 'ws', serverHost: '127.0.0.1', serverPort: ctx.wsPort, client, httpPort: httpPort2,
    }), ctx.dir, 'poller-client2');
    assert.equal(await waitPort(httpPort2), true);
    try {
      const fetched = await fetchViaProxy({ proxyPort: httpPort2, targetUrl: `http://127.0.0.2:${target2.port}/` });
      assert.equal(fetched.status, 200);
    } finally {
      await xclient2.stop();
      target2.server.close();
    }
    await poller.pollOnce();
    usage = await ctx.db.execute('SELECT * FROM subscriber_usage WHERE subscriber_id = ?', [subscriber.id]);
    assert.ok(Number(usage.rows[0].upload_total_bytes) > up1, 'post-restart traffic must add to preserved totals');
    assert.ok(Number(usage.rows[0].download_total_bytes) > down1);
    const acc = await ctx.db.execute('SELECT consecutive_failures FROM accounting_state WHERE id = 1');
    assert.equal(Number(acc.rows[0].consecutive_failures), 0);
  } finally { await ctx.close(); }
});

test('startup rebuild policy with real Xray: active set applied, empty set leaves Xray stopped', { skip: skipNoBin }, async () => {
  const ctx = await makeManager({ transports: ['ws'] });
  try {
    const rebuilder = createRebuilder({ db: ctx.db, config: ctx.config, dataPlane: ctx.manager });
    const empty = await rebuilder.rebuild('startup');
    assert.equal(empty.skipped, 'no-active-subscribers');
    assert.notEqual(ctx.manager.getStatus().state, 'running');
    const { subscriber } = await createSubscriber(ctx.db, ctx.config.encryptionKey, { name: 'Ali' });
    const uuid = await decryptSubscriberUuid(ctx.db, ctx.config.encryptionKey, subscriber.id);
    const started = await rebuilder.rebuild('startup');
    assert.equal(started.ok, true);
    assert.equal(ctx.manager.getStatus().state, 'running');
    const good = await ctx.manager.readLastGood();
    assert.match(good.configJson, new RegExp(uuid));
  } finally { await ctx.close(); }
});
