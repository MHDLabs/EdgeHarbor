'use strict';
// End-to-end ingress proof: the OFFICIAL Xray client binary talks to the
// Node app (/ws upgrade, /xhttp), Node byte-stream-proxies to the loopback
// Xray server, and a local HTTP target answers through the tunnel. No
// traffic leaves loopback. Streaming tests prove incremental delivery
// (first bytes arrive before the target finishes sending), not whole-body
// buffering in Node.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { startTestApp } = require('./helpers');
const { getXrayStatus } = require('../src/xray-status');
const { queryStats } = require('../src/xray-stats');
const {
  pinnedBinary, testClient, makeManager, clientConfigJson, startXrayClient,
  fetchViaProxy, startTarget, freePort, waitPort,
} = require('./xray-e2e-helpers');

const BIN = pinnedBinary();
const skipNoBin = BIN ? false : 'pinned Xray binary absent from /tmp (local fixture only)';

async function setupChain({ transport }) {
  const ctx = await makeManager({ transports: [transport] });
  const client = testClient();
  const applied = await ctx.manager.applyConfig({
    transports: [transport], clients: [client],
    wsPort: ctx.wsPort, xhttpPort: ctx.xhttpPort, apiPort: ctx.apiPort,
  });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const dataPlane = { getStatus: () => ctx.manager.getStatus(), stop: () => ctx.manager.stop() };
  const app = await startTestApp({}, { dataPlane });
  return { ctx, client, app, dataPlane };
}

async function teardownChain(chain) {
  await chain.app.close().catch(() => {});
  await chain.ctx.close().catch(() => {});
}

async function runClient(chain, { transport }) {
  const httpPort = await freePort();
  const appPort = new URL(chain.app.baseUrl).port;
  const xclient = await startXrayClient(BIN, clientConfigJson({
    transport, serverHost: '127.0.0.1', serverPort: Number(appPort),
    client: chain.client, httpPort,
  }), chain.ctx.dir, `proxy-client-${transport}`);
  assert.equal(await waitPort(httpPort), true, 'xray client http inbound must listen');
  return { xclient, httpPort };
}

test('WS through Node ingress: real client fetches a local target and stats increase', { skip: skipNoBin }, async () => {
  const chain = await setupChain({ transport: 'ws' });
  try {
    const status = chain.app.getXrayStatus();
    assert.equal(status.available, true);
    assert.equal(status.state, 'running');
    const target = await startTarget((req, res) => { res.writeHead(200); res.end('ws-tunnel-ok'); });
    const { xclient, httpPort } = await runClient(chain, { transport: 'ws' });
    try {
      const fetched = await fetchViaProxy({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/hello` });
      assert.equal(fetched.status, 200);
      assert.equal(fetched.body, 'ws-tunnel-ok');
      const stats = await queryStats({ binPath: BIN, apiPort: chain.ctx.apiPort });
      const rec = stats.perUser.get(chain.client.email);
      assert.ok(rec && rec.uplink > 0 && rec.downlink > 0, JSON.stringify([...stats.perUser]));
    } finally {
      await xclient.stop();
      target.server.close();
    }
  } finally { await teardownChain(chain); }
});

test('XHTTP through Node ingress: real client fetches a local target and stats increase', { skip: skipNoBin }, async () => {
  const chain = await setupChain({ transport: 'xhttp' });
  try {
    const target = await startTarget((req, res) => { res.writeHead(200); res.end('xhttp-tunnel-ok'); });
    const { xclient, httpPort } = await runClient(chain, { transport: 'xhttp' });
    try {
      const fetched = await fetchViaProxy({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/hello` });
      assert.equal(fetched.status, 200);
      assert.equal(fetched.body, 'xhttp-tunnel-ok');
      const stats = await queryStats({ binPath: BIN, apiPort: chain.ctx.apiPort });
      const rec = stats.perUser.get(chain.client.email);
      assert.ok(rec && rec.uplink > 0 && rec.downlink > 0, JSON.stringify([...stats.perUser]));
    } finally {
      await xclient.stop();
      target.server.close();
    }
  } finally { await teardownChain(chain); }
});

function streamFetch({ proxyPort, targetUrl }) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let firstChunkAt = null;
    const chunks = [];
    const req = http.request({
      host: '127.0.0.1', port: proxyPort, method: 'GET', path: targetUrl, agent: false,
    }, (res) => {
      res.on('data', (chunk) => {
        if (firstChunkAt === null) firstChunkAt = Date.now();
        chunks.push(chunk);
      });
      res.on('end', () => resolve({
        status: res.statusCode, body: Buffer.concat(chunks).toString(),
        startedAt, firstChunkAt, doneAt: Date.now(),
      }));
      res.on('error', reject);
    });
    req.setTimeout(20000, () => req.destroy(new Error('stream fetch timed out')));
    req.on('error', reject);
    req.end();
  });
}

test('XHTTP streaming: first bytes arrive before the target finishes sending (no whole-body buffering)', { skip: skipNoBin }, async () => {
  const chain = await setupChain({ transport: 'xhttp' });
  try {
    const target = await startTarget((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('A'.repeat(1000));
      setTimeout(() => { res.write('B'.repeat(1000)); res.end(); }, 1500);
    });
    const { xclient, httpPort } = await runClient(chain, { transport: 'xhttp' });
    try {
      const r = await streamFetch({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/slow` });
      assert.equal(r.status, 200);
      assert.equal(r.body, 'A'.repeat(1000) + 'B'.repeat(1000));
      assert.ok(r.firstChunkAt - r.startedAt < 1000, `first chunk took ${r.firstChunkAt - r.startedAt}ms`);
      assert.ok(r.doneAt - r.firstChunkAt >= 1000, 'second chunk must arrive later: delivery is incremental');
    } finally {
      await xclient.stop();
      target.server.close();
    }
  } finally { await teardownChain(chain); }
});

test('WS streaming: slow target chunks arrive incrementally through the upgrade proxy', { skip: skipNoBin }, async () => {
  const chain = await setupChain({ transport: 'ws' });
  try {
    const target = await startTarget((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('A'.repeat(500));
      setTimeout(() => { res.write('B'.repeat(500)); res.end(); }, 1200);
    });
    const { xclient, httpPort } = await runClient(chain, { transport: 'ws' });
    try {
      const r = await streamFetch({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/slow` });
      assert.equal(r.body, 'A'.repeat(500) + 'B'.repeat(500));
      assert.ok(r.firstChunkAt - r.startedAt < 1000, `first chunk took ${r.firstChunkAt - r.startedAt}ms`);
      assert.ok(r.doneAt - r.firstChunkAt >= 800, 'delivery must be incremental');
    } finally {
      await xclient.stop();
      target.server.close();
    }
  } finally { await teardownChain(chain); }
});

test('Node-level abort: destroying an XHTTP client request destroys the upstream request promptly (stub upstream)', async () => {
  // Proves the code EdgeHarbor owns: when Node sees the client go away,
  // it destroys the upstream request instead of leaving it streaming.
  // Tunnel-level cancellation timing is Xray-governed and is NOT claimed
  // here (see the E2E test below and docs/DECISIONS.md).
  let upstreamClosed = false;
  const stub = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.write('first;');
    const timer = setInterval(() => { res.write('more;'); }, 100);
    const done = () => { clearInterval(timer); upstreamClosed = true; };
    req.on('close', done);
    res.on('close', done);
  });
  const stubPort = await freePort();
  await new Promise((r) => stub.listen(stubPort, '127.0.0.1', r));
  const dataPlane = {
    getStatus: () => ({
      available: true, state: 'running', reason: 'running',
      transports: ['xhttp'], wsPort: stubPort, xhttpPort: stubPort, apiPort: stubPort,
    }),
  };
  const app = await startTestApp({}, { dataPlane });
  try {
    const appPort = Number(new URL(app.baseUrl).port);
    await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: appPort, method: 'GET', path: '/xhttp/stream', agent: false }, (res) => {
        res.once('data', () => { req.destroy(); resolve(); });
        res.on('error', () => resolve());
      });
      req.setTimeout(5000, () => req.destroy(new Error('stub abort test timed out')));
      req.on('error', () => resolve());
      req.end();
    });
    const start = Date.now();
    for (;;) {
      if (upstreamClosed) break;
      if (Date.now() - start > 3000) throw new Error('stub upstream never saw the abort');
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal((await app.request('/healthz')).status, 200, 'app stays healthy after an abort');
  } finally {
    await app.close();
    stub.close();
  }
});

test('Node-level abort: destroying an upgrade socket closes the upstream socket promptly (stub upstream)', async () => {
  let upstreamSocket = null;
  let upstreamClosed = false;
  const stub = net.createServer((socket) => {
    upstreamSocket = socket;
    socket.on('close', () => { upstreamClosed = true; });
    socket.on('data', () => { /* hold the proxied upgrade bytes */ });
  });
  const stubPort = await freePort();
  await new Promise((r) => stub.listen(stubPort, '127.0.0.1', r));
  const dataPlane = {
    getStatus: () => ({
      available: true, state: 'running', reason: 'running',
      transports: ['ws'], wsPort: stubPort, xhttpPort: stubPort, apiPort: stubPort,
    }),
  };
  const app = await startTestApp({}, { dataPlane });
  try {
    const appPort = Number(new URL(app.baseUrl).port);
    const socket = net.connect(appPort, '127.0.0.1', () => {
      socket.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    const start = Date.now();
    for (;;) {
      if (upstreamSocket) break;
      if (Date.now() - start > 3000) throw new Error('stub upstream never accepted the proxied upgrade');
      await new Promise((r) => setTimeout(r, 50));
    }
    socket.destroy();
    const closedAt = Date.now();
    for (;;) {
      if (upstreamClosed) break;
      if (Date.now() - closedAt > 3000) throw new Error('stub upstream socket never closed after client abort');
      await new Promise((r) => setTimeout(r, 50));
    }
  } finally {
    await app.close();
    stub.close();
  }
});

test('aborted tunnel fetch does not kill the data plane; a fresh fetch still works', { skip: skipNoBin }, async () => {
  // NOTE (verified by probing 2026-12-07): destroying the client-side
  // HTTP request did NOT close the destination connection within 30s
  // through the Xray tunnel, on either transport — that timing is
  // Xray-governed and is not asserted here. What IS asserted: the abort
  // does not kill Xray or corrupt later fetches.
  const chain = await setupChain({ transport: 'xhttp' });
  try {
    const target = await startTarget((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      let n = 0;
      const timer = setInterval(() => {
        n += 1;
        if (n >= 5) { clearInterval(timer); res.end(`chunk${n};`); return; }
        res.write(`chunk${n};`);
      }, 300);
      res.on('close', () => clearInterval(timer));
    });
    const { xclient, httpPort } = await runClient(chain, { transport: 'xhttp' });
    try {
      await new Promise((resolve) => {
        const req = http.request({
          host: '127.0.0.1', port: httpPort, method: 'GET',
          path: `http://127.0.0.2:${target.port}/slow`, agent: false,
        }, (res) => {
          res.once('data', () => { req.destroy(); resolve(true); });
          res.on('error', () => resolve(true));
        });
        req.setTimeout(10000, () => req.destroy(new Error('abort test timed out')));
        req.on('error', () => resolve(true));
        req.end();
      });
      assert.equal(chain.ctx.manager.getStatus().state, 'running', 'abort must not kill the data plane');
      const again = await fetchViaProxy({ proxyPort: httpPort, targetUrl: `http://127.0.0.2:${target.port}/` });
      assert.equal(again.status, 200);
    } finally {
      await xclient.stop();
      target.server.close();
    }
  } finally { await teardownChain(chain); }
});

test('large request body streams through the WS tunnel without whole-body buffering', { skip: skipNoBin }, async () => {
  const chain = await setupChain({ transport: 'ws' });
  try {
    let firstByteAt = null;
    let received = 0;
    const target = await startTarget((req, res) => {
      req.on('data', (chunk) => {
        if (firstByteAt === null) firstByteAt = Date.now();
        received += chunk.length;
      });
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(`got:${received}`);
      });
    });
    const { xclient, httpPort } = await runClient(chain, { transport: 'ws' });
    try {
      const CHUNKS = 20;
      const SIZE = 64 * 1024;
      let writeDoneAt = null;
      const writeDone = await new Promise((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1', port: httpPort, method: 'POST',
          path: `http://127.0.0.2:${target.port}/upload`, agent: false,
          headers: { 'content-type': 'application/octet-stream' },
        }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
          res.on('error', reject);
        });
        req.setTimeout(20000, () => req.destroy(new Error('upload timed out')));
        req.on('error', reject);
        let i = 0;
        const writeNext = () => {
          if (i >= CHUNKS) { writeDoneAt = Date.now(); req.end(); return; }
          i += 1;
          req.write(Buffer.alloc(SIZE, 0x61));
          setTimeout(writeNext, 30);
        };
        writeNext();
      });
      assert.equal(writeDone.status, 200);
      assert.equal(writeDone.body, `got:${CHUNKS * SIZE}`);
      assert.ok(firstByteAt !== null && writeDoneAt !== null);
      assert.ok(firstByteAt < writeDoneAt,
        'target must receive early bytes before the client finishes writing: no whole-body buffering');
    } finally {
      await xclient.stop();
      target.server.close();
    }
  } finally { await teardownChain(chain); }
});

test('unavailable data plane refuses upgrades with 503 and XHTTP with 502, never hanging', { skip: skipNoBin }, async () => {
  const chain = await setupChain({ transport: 'ws' });
  try {
    await chain.ctx.manager.stop();
    assert.equal(chain.ctx.manager.getStatus().available, false);
    // WS upgrade refusal.
    const appPort = Number(new URL(chain.app.baseUrl).port);
    const statusLine = await new Promise((resolve, reject) => {
      const socket = net.connect(appPort, '127.0.0.1', () => {
        socket.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
      });
      socket.once('data', (d) => { resolve(d.toString().split('\r\n')[0]); socket.destroy(); });
      socket.once('error', reject);
      setTimeout(() => reject(new Error('upgrade refusal timed out')), 3000);
    });
    assert.match(statusLine, /503/);
    // XHTTP refusal (transport disabled here too, since only ws was
    // enabled — expect 404 for a disabled transport).
    const xhttpRes = await chain.app.request('/xhttp');
    assert.equal(xhttpRes.status, 404);
    // Re-enable both transports, keep Xray stopped: XHTTP must be 502.
    const chain2 = await setupChain({ transport: 'xhttp' });
    try {
      await chain2.ctx.manager.stop();
      const r2 = await chain2.app.request('/xhttp');
      assert.equal(r2.status, 502);
    } finally { await teardownChain(chain2); }
  } finally { await teardownChain(chain); }
});

test('getXrayStatus via the app reflects the live manager and never fakes running', () => {
  const running = getXrayStatus(() => ({
    available: true, state: 'running', reason: 'running', pid: 1234,
    version: '26.11.9', transports: ['ws'], restarts: 0, lastAppliedAt: 1,
  }));
  assert.equal(running.available, true);
  assert.equal(running.state, 'running');
  const broken = getXrayStatus(() => { throw new Error('boom'); });
  assert.equal(broken.available, false);
  const lying = getXrayStatus(() => ({ available: true, state: 'starting', reason: 'x' }));
  assert.equal(lying.available, false, 'available requires state running, not just a true flag');
});
