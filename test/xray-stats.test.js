'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStatsOutput, queryStats } = require('../src/xray-stats');
const {
  pinnedBinary, testClient, makeManager, clientConfigJson, startXrayClient,
  fetchViaProxy, startTarget, freePort, waitPort,
} = require('./xray-e2e-helpers');

test('parseStatsOutput maps uplink/downlink per email and ignores other names', () => {
  const out = JSON.stringify({
    stat: [
      { name: 'user>>>a@edgeharbor.invalid>>>traffic>>>uplink', value: 120 },
      { name: 'user>>>a@edgeharbor.invalid>>>traffic>>>downlink', value: 340 },
      { name: 'user>>>b@edgeharbor.invalid>>>traffic>>>uplink', value: 7 },
      { name: 'inbound>>>ws>>>traffic>>>uplink', value: 999 },
      { name: 'user>>>c@edgeharbor.invalid>>>traffic>>>uplink' },
    ],
  });
  const m = parseStatsOutput(out);
  assert.deepEqual(m.get('a@edgeharbor.invalid'), { uplink: 120, downlink: 340 });
  assert.deepEqual(m.get('b@edgeharbor.invalid'), { uplink: 7, downlink: 0 });
  assert.deepEqual(m.get('c@edgeharbor.invalid'), { uplink: 0, downlink: 0 });
  assert.equal(m.has('inbound>>>ws>>>traffic>>>uplink'), false);
  assert.equal(parseStatsOutput('{}').size, 0);
  assert.equal(parseStatsOutput('{"stat":[]}').size, 0);
  assert.throws(() => parseStatsOutput('not json'), /not JSON/);
  assert.throws(() => parseStatsOutput('{"nope":1}'), /no stat array/);
  assert.throws(() => parseStatsOutput(null), /not text/);
});

const BIN = pinnedBinary();
const skipNoBin = BIN ? false : 'pinned Xray binary absent from /tmp (local fixture only)';

test('stats: real traffic is attributed to the right email; dead API fails explicitly', { skip: skipNoBin }, async () => {
  const ctx = await makeManager({ transports: ['ws'] });
  try {
    const client = testClient();
    assert.equal((await ctx.manager.applyConfig({
      transports: ['ws'], clients: [client],
      wsPort: ctx.wsPort, xhttpPort: ctx.xhttpPort, apiPort: ctx.apiPort,
    })).ok, true);
    // Before traffic, counters are absent (empty map), not zeros-as-data.
    const before = await queryStats({ binPath: BIN, apiPort: ctx.apiPort });
    assert.equal(before.ok, true);
    assert.equal(before.perUser.size, 0);

    const target = await startTarget((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('hello-stats');
    });
    const httpPort = await freePort();
    const xclient = await startXrayClient(BIN, clientConfigJson({
      transport: 'ws', serverHost: '127.0.0.1', serverPort: ctx.wsPort,
      client, httpPort,
    }), ctx.dir, 'stats-client');
    assert.equal(await waitPort(httpPort), true, 'xray client http inbound must listen');
    try {
      const fetched = await fetchViaProxy({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/` });
      assert.equal(fetched.status, 200);
      assert.equal(fetched.body, 'hello-stats');
      const after = await queryStats({ binPath: BIN, apiPort: ctx.apiPort });
      assert.equal(after.ok, true);
      const rec = after.perUser.get(client.email);
      assert.ok(rec, 'counters must exist for the traffic email');
      assert.ok(rec.uplink > 0, `uplink must be > 0, got ${rec.uplink}`);
      assert.ok(rec.downlink > 0, `downlink must be > 0, got ${rec.downlink}`);
    } finally {
      await xclient.stop();
      target.server.close();
    }
    // Dead API: ok:false, never zeros-as-success.
    const dead = await queryStats({ binPath: BIN, apiPort: await freePort(), timeoutMs: 1500 });
    assert.equal(dead.ok, false);
    assert.equal(dead.perUser, undefined);
    const noBin = await queryStats({ binPath: '', apiPort: ctx.apiPort });
    assert.equal(noBin.ok, false);
    assert.equal(noBin.error, 'binary-unavailable');
  } finally { await ctx.close(); }
});

test('stats counters reset when Xray restarts (documented Phase 3 constraint)', { skip: skipNoBin }, async () => {
  const ctx = await makeManager({ transports: ['ws'] });
  try {
    const client = testClient();
    assert.equal((await ctx.manager.applyConfig({
      transports: ['ws'], clients: [client],
      wsPort: ctx.wsPort, xhttpPort: ctx.xhttpPort, apiPort: ctx.apiPort,
    })).ok, true);
    const target = await startTarget((req, res) => { res.writeHead(200); res.end('x'); });
    const httpPort = await freePort();
    const xclient = await startXrayClient(BIN, clientConfigJson({
      transport: 'ws', serverHost: '127.0.0.1', serverPort: ctx.wsPort,
      client, httpPort,
    }), ctx.dir, 'reset-client');
    assert.equal(await waitPort(httpPort), true, 'xray client http inbound must listen');
    try {
      await fetchViaProxy({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/` });
    } finally {
      await xclient.stop();
      target.server.close();
    }
    const before = await queryStats({ binPath: BIN, apiPort: ctx.apiPort });
    assert.ok(before.perUser.get(client.email).downlink > 0);
    // Restart via a fresh apply of the same config (new child process).
    const pidBefore = ctx.manager.getStatus().pid;
    const r = await ctx.manager.applyConfig({
      transports: ['ws'], clients: [client],
      wsPort: ctx.wsPort, xhttpPort: ctx.xhttpPort, apiPort: ctx.apiPort,
    });
    // Same config while running is a no-op, so force a real restart by
    // stopping and re-applying instead.
    if (r.unchanged) {
      await ctx.manager.stop();
      assert.equal((await ctx.manager.applyConfig({
        transports: ['ws'], clients: [client],
        wsPort: ctx.wsPort, xhttpPort: ctx.xhttpPort, apiPort: ctx.apiPort,
      })).ok, true);
    }
    assert.notEqual(ctx.manager.getStatus().pid, pidBefore);
    const after = await queryStats({ binPath: BIN, apiPort: ctx.apiPort });
    assert.equal(after.ok, true);
    assert.equal(after.perUser.size, 0, 'counters must be absent after a restart, not carried over');
  } finally { await ctx.close(); }
});
