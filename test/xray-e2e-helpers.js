'use strict';
// Shared helpers for Phase 2 tests that drive the REAL pinned Xray binary.
// Tests using these helpers skip (with a recorded reason) when the pinned
// binary is absent, e.g. in CI without the /tmp fixture: they never mock
// Xray, and a skip is never reported as a pass of the real behaviour.
//
// Proxy-environment trap (learned empirically 2026-12-07): this sandbox
// sets no_proxy=127.0.0.1, so curl through a proxy to a loopback target
// silently bypasses the proxy. These helpers therefore (a) bind the
// tunnel target to 127.0.0.2 and (b) fetch through the Xray client with
// plain Node http (absolute-form proxy requests), never curl, and never
// rely on environment proxy variables.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { applyMigrations } = require('../src/migrate');
const { createXrayManager } = require('../src/xray-manager');
const { freePort } = require('./helpers');

const PINNED_BIN = '/tmp/edgeharbor-xray-pin/extracted/xray';

function pinnedBinary() {
  try {
    const st = fs.statSync(PINNED_BIN);
    if (!st.isFile()) return null;
    fs.accessSync(PINNED_BIN, fs.constants.X_OK);
    return PINNED_BIN;
  } catch {
    return null;
  }
}

function testClient() {
  return { id: crypto.randomUUID(), email: `u-${crypto.randomBytes(6).toString('hex')}@edgeharbor.invalid` };
}

async function makeManager({ transports = ['ws', 'xhttp'], binPath = pinnedBinary() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-xray-test-'));
  const binDir = path.join(dir, 'bin');
  const dbFile = path.join(dir, 'test.db');
  const config = loadConfig({
    NODE_ENV: 'development',
    PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
    DATABASE_URL: `file:${dbFile}`,
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    XRAY_ENABLED: 'true',
    XRAY_BIN_DIR: binDir,
    XRAY_TRANSPORTS: transports.join(','),
  });
  const db = createDatabase({ databaseUrl: config.databaseUrl, authToken: config.databaseAuthToken });
  await applyMigrations(db);
  const wsPort = await freePort();
  const xhttpPort = await freePort();
  const apiPort = await freePort();
  const manager = createXrayManager({
    db, config, binPath, binDir,
    ports: { wsPort, xhttpPort, apiPort },
    restartDelays: [50, 100, 200],
    stopTimeoutMs: 2000,
    readyTimeoutMs: 5000,
    // Tests only: the tunnel target is a loopback server, which Xray's
    // default freedom policy blocks. Production never sets this.
    allowLoopbackForTests: true,
  });
  return {
    dir, binDir, db, config, manager, wsPort, xhttpPort, apiPort,
    async close() {
      try { await manager.stop(); } catch { /* ignore */ }
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// Client config for the OFFICIAL Xray binary (test-only). The server side
// is always the manager-generated config; the loopback-target allow rule
// lives there behind the test-only allowLoopbackForTests flag, because
// Xray 26.11.9 blocks private/reserved targets by default for VLESS
// traffic and the generated production config keeps that default.
function clientConfigJson({ transport, serverHost, serverPort, client, httpPort }) {
  const settingsKey = transport === 'ws' ? 'wsSettings' : 'xhttpSettings';
  const settingsVal = transport === 'ws'
    ? { path: '/ws' }
    : { path: '/xhttp', mode: 'packet-up' };
  const method = transport === 'ws' ? 'websocket' : 'xhttp';
  return JSON.stringify({
    log: { loglevel: 'warning' },
    inbounds: [{ port: httpPort, listen: '127.0.0.1', protocol: 'http', settings: {} }],
    outbounds: [{
      protocol: 'vless',
      settings: {
        vnext: [{
          address: serverHost, port: serverPort,
          users: [{ id: client.id, level: 0, email: client.email, encryption: 'none' }],
        }],
      },
      streamSettings: { method, security: 'none', [settingsKey]: settingsVal },
    }, { protocol: 'freedom', tag: 'direct' }],
  });
}

async function waitPort(port, host = '127.0.0.1', timeoutMs = 8000) {
  const start = Date.now();
  for (;;) {
    const ok = await new Promise((resolve) => {
      const s = net.connect(port, host);
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
    });
    if (ok) return true;
    if (Date.now() - start > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function startXrayClient(binPath, configJson, dir, name) {
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, configJson, { mode: 0o600 });
  const child = spawn(binPath, ['run', '-config', file], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const stop = async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
  };
  return {
    child, stop,
    get output() { return output; },
  };
}

// Fetch a URL through the Xray client's HTTP inbound (absolute-form proxy
// request). Returns {status, headers, body, firstChunkAt, doneAt}.
function fetchViaProxy({ proxyPort, targetUrl, timeoutMs = 15000 }) {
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
        status: res.statusCode, headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        firstChunkAt, doneAt: Date.now(), startedAt,
      }));
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('fetch via proxy timed out')));
    req.on('error', reject);
    req.end();
  });
}

// Local tunnel target on 127.0.0.2 (outside no_proxy). `handler` receives
// (req, res); the server records whether a request was aborted.
function startTarget(handler) {
  const state = { aborted: 0, requests: 0 };
  const server = http.createServer((req, res) => {
    state.requests += 1;
    req.on('close', () => { if (!req.complete) state.aborted += 1; });
    res.on('close', () => { if (!res.writableEnded) state.aborted += 1; });
    handler(req, res, state);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.2', () => resolve({ server, port: server.address().port, state }));
  });
}

async function assertNoOrphan(manager) {
  const pid = manager.getStatus().pid;
  if (pid === null || pid === undefined) return;
  assert.throws(() => process.kill(pid, 0), /ESRCH/, 'xray child must not remain after stop');
}

module.exports = {
  PINNED_BIN, pinnedBinary, testClient, makeManager, clientConfigJson,
  waitPort, startXrayClient, fetchViaProxy, startTarget, assertNoOrphan, freePort,
};
