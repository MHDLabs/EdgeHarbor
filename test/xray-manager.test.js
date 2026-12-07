'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { buildXrayConfigJson } = require('../src/xray-config');
const { queryStats } = require('../src/xray-stats');
const {
  pinnedBinary, testClient, makeManager, assertNoOrphan,
} = require('./xray-e2e-helpers');

const BIN = pinnedBinary();
const skipNoBin = BIN ? false : 'pinned Xray binary absent from /tmp (local fixture only)';

function goodInput(ctx, client, overrides = {}) {
  return {
    transports: ['ws', 'xhttp'], clients: [client],
    wsPort: ctx.wsPort, xhttpPort: ctx.xhttpPort, apiPort: ctx.apiPort,
    ...overrides,
  };
}

async function waitState(manager, wanted, timeoutMs = 8000) {
  const start = Date.now();
  for (;;) {
    const s = manager.getStatus();
    if (s.state === wanted) return s;
    if (Date.now() - start > timeoutMs) throw new Error(`manager did not reach ${wanted}; last state ${s.state} (${s.reason})`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('config-test-before-activation: valid passes, malformed and unknown protocol fail, nothing activates', { skip: skipNoBin }, async () => {
  const ctx = await makeManager();
  try {
    const client = testClient();
    const good = buildXrayConfigJson(goodInput(ctx, client));
    const ok = await ctx.manager.testRawConfig(good);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.match(ok.output, /Configuration OK/);
    const malformed = await ctx.manager.testRawConfig('{not json');
    assert.equal(malformed.ok, false);
    assert.notEqual(malformed.exitCode, 0);
    const bogus = await ctx.manager.testRawConfig(JSON.stringify({
      inbounds: [{ port: 21999, protocol: 'bogus', settings: {} }],
      outbounds: [{ protocol: 'freedom' }],
    }));
    assert.equal(bogus.ok, false);
    assert.equal(bogus.exitCode, 23);
    assert.equal(ctx.manager.getStatus().state, 'unavailable', 'a failed config test must not start anything');
    assert.equal(await ctx.manager.readLastGood(), null);
  } finally { await ctx.close(); }
});

test('lifecycle: start, status available with live pid, last-good persisted, stop leaves no orphan', { skip: skipNoBin }, async () => {
  const ctx = await makeManager();
  try {
    const client = testClient();
    const r = await ctx.manager.applyConfig(goodInput(ctx, client));
    assert.equal(r.ok, true, JSON.stringify(r));
    const s = ctx.manager.getStatus();
    assert.equal(s.available, true);
    assert.equal(s.state, 'running');
    assert.equal(s.version, '26.11.9');
    assert.ok(s.pid);
    assert.doesNotThrow(() => process.kill(s.pid, 0), 'child must be alive');
    const stats = await queryStats({ binPath: BIN, apiPort: ctx.apiPort });
    assert.equal(stats.ok, true, 'stats API must answer while running');
    const good = await ctx.manager.readLastGood();
    assert.ok(good);
    assert.equal(good.version, '26.11.9');
    assert.match(good.configJson, new RegExp(client.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(ctx.manager.currentConfigJson, good.configJson);
    const pid = s.pid;
    await ctx.manager.stop();
    assert.equal(ctx.manager.getStatus().state, 'stopped');
    assert.equal(ctx.manager.getStatus().pid, null);
    assert.throws(() => process.kill(pid, 0), /ESRCH/);
    assert.equal(fs.existsSync(path.join(ctx.binDir, 'xray-config.json')), false, 'temp config cache is removed on stop');
    await assertNoOrphan(ctx.manager);
  } finally { await ctx.close(); }
});

test('invalid input never touches the running child; same config is a no-op', { skip: skipNoBin }, async () => {
  const ctx = await makeManager();
  try {
    const client = testClient();
    assert.equal((await ctx.manager.applyConfig(goodInput(ctx, client))).ok, true);
    const before = ctx.manager.getStatus();
    const bad = await ctx.manager.applyConfig(goodInput(ctx, { id: 'bad', email: 'x@y.invalid' }));
    assert.equal(bad.ok, false);
    assert.equal(bad.error, 'invalid-input');
    const after = ctx.manager.getStatus();
    assert.equal(after.state, 'running');
    assert.equal(after.pid, before.pid, 'running child must survive a rejected config');
    const noop = await ctx.manager.applyConfig(goodInput(ctx, client));
    assert.equal(noop.ok, true);
    assert.equal(noop.unchanged, true);
    assert.equal(ctx.manager.getStatus().pid, before.pid);
  } finally { await ctx.close(); }
});

test('port-in-use fails explicitly without spawning, and rollback restores last-known-good', { skip: skipNoBin }, async () => {
  const ctx = await makeManager();
  try {
    const clientA = testClient();
    assert.equal((await ctx.manager.applyConfig(goodInput(ctx, clientA))).ok, true);
    const firstJson = ctx.manager.currentConfigJson;
    const firstPid = ctx.manager.getStatus().pid;

    // Occupy the ports a NEW config would use.
    const other = await makeManager();
    const occupier = net.createServer();
    await new Promise((r) => occupier.listen(other.wsPort, '127.0.0.1', r));
    try {
      const clientB = testClient();
      const r = await ctx.manager.applyConfig(goodInput(ctx, clientB, {
        wsPort: other.wsPort, xhttpPort: other.xhttpPort, apiPort: other.apiPort,
      }));
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.equal(r.error, 'port-in-use');
      assert.equal(r.rolledBack, true, 'a failed apply must roll back to last-known-good');
      const s = await waitState(ctx.manager, 'running');
      assert.notEqual(s.pid, firstPid, 'rollback spawns a fresh child');
      assert.equal(ctx.manager.currentConfigJson, firstJson, 'last-known-good config is restored, not the failed one');
      const good = await ctx.manager.readLastGood();
      assert.equal(good.configJson, firstJson);
    } finally {
      occupier.close();
      await other.close();
    }
  } finally { await ctx.close(); }
});

test('crash (SIGKILL) restarts the same good config with a new pid', { skip: skipNoBin }, async () => {
  const ctx = await makeManager();
  try {
    const client = testClient();
    assert.equal((await ctx.manager.applyConfig(goodInput(ctx, client))).ok, true);
    const firstPid = ctx.manager.getStatus().pid;
    process.kill(firstPid, 'SIGKILL');
    const start = Date.now();
    let s;
    for (;;) {
      s = ctx.manager.getStatus();
      if (s.state === 'running' && s.pid !== firstPid) break;
      if (Date.now() - start > 8000) throw new Error(`no recovery after crash; state ${s.state}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const stats = await queryStats({ binPath: BIN, apiPort: ctx.apiPort });
    assert.equal(stats.ok, true);
  } finally { await ctx.close(); }
});

test('repeated startup failure exhausts bounded restarts and ends failed, never looping', { skip: skipNoBin }, async () => {
  const { createXrayManager } = require('../src/xray-manager');
  const { loadConfig } = require('../src/config');
  const crypto = require('node:crypto');
  const { createDatabase } = require('../src/db');
  const { applyMigrations } = require('../src/migrate');
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-xray-fail-'));
  const db = createDatabase({ databaseUrl: `file:${path.join(dir, 'f.db')}` });
  await applyMigrations(db);
  const config = loadConfig({
    NODE_ENV: 'development', PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
    DATABASE_URL: `file:${path.join(dir, 'f.db')}`,
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
  });
  const ports = await (async () => {
    const { freePort } = require('./helpers');
    return { ws: await freePort(), xhttp: await freePort(), api: await freePort() };
  })();
  const manager = createXrayManager({
    db, config, binPath: BIN, binDir: path.join(dir, 'bin'),
    // Long backoff on purpose: the occupier must own the API port
    // before the first restart attempt spawns.
    restartDelays: [800, 800, 800], readyTimeoutMs: 3000, stopTimeoutMs: 1000,
  });
  // The occupier holds accepted sockets open: a statsquery dial
  // connects, but no gRPC answer ever arrives, so readiness can never
  // succeed once the occupier owns the API port.
  let occupier = null;
  try {
    const client = testClient();
    assert.equal((await manager.applyConfig({
      transports: ['ws', 'xhttp'], clients: [client],
      wsPort: ports.ws, xhttpPort: ports.xhttp, apiPort: ports.api,
    })).ok, true);
    const pid = manager.getStatus().pid;
    process.kill(pid, 'SIGKILL');
    // Wait until the manager has processed the exit (state `starting`
    // for the first restart attempt): the child is reaped and its ports
    // are released. Binding before this point races the dying child.
    await waitState(manager, 'starting', 3000);
    occupier = await new Promise((resolve) => {
      const attempt = net.createServer();
      attempt.on('error', () => { attempt.close(); resolve(null); });
      attempt.on('connection', () => { /* hold */ });
      attempt.listen(ports.api, '127.0.0.1', () => resolve(attempt));
    });
    assert.ok(occupier, 'occupier must bind the API port after the child is reaped');
    const failed = await waitState(manager, 'failed', 20000);
    assert.match(failed.reason, /restart|api not reachable|exhausted/);
    assert.equal(manager.getStatus().available, false);
  } finally {
    if (occupier) occupier.close();
    try { await manager.stop(); } catch { /* ignore */ }
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
