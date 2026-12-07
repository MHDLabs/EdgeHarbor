'use strict';
// Xray child-process supervisor. Fixed argument arrays, no shell, stdio
// piped and capped, no payload inspection. Every activation runs
// `xray run -test -config <file>` FIRST; a failed test never activates and
// never overwrites the last-known-good config stored in the database
// (xray_state, migration 002 — the DB is authoritative, the temp config
// file is only a cache). Restarts are bounded (3 attempts, backoff); after
// that the state is `failed` with an explicit reason — never an infinite
// loop, never a fake running state.
//
// Empirically verified against Xray 26.11.9 on 2026-12-07: SIGTERM exits
// the child with code 0 within milliseconds; `xray run -test` exits 0 on a
// valid config and 23 on an invalid one; a second instance on occupied
// loopback ports does NOT fail synchronously (it prints "started"), so
// this manager pre-checks that its ports are free AND verifies API
// readiness after spawn instead of trusting the child staying alive.
// `xray run -test` without an explicit -config file hangs, so -config is
// always passed explicitly.
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { ensureBinary, getDefaultBinDir } = require('./xray-binary');
const {
  buildXrayConfig, redactConfigText,
  DEFAULT_WS_PORT, DEFAULT_XHTTP_PORT, DEFAULT_API_PORT,
} = require('./xray-config');
const { queryStats } = require('./xray-stats');
const { log } = require('./logger');

const MAX_RESTARTS = 3;
const DEFAULT_RESTART_DELAYS_MS = [1000, 2000, 4000];
const STDIO_CAP_BYTES = 8 * 1024;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkPortFree(port) {
  // shortcut: a pre-check has an inherent TOCTOU race (another process can
  // bind between the check and the spawn); it is only an early signal.
  // The post-spawn API readiness verification is the real gate (upgrade:
  // rely on readiness alone if the race ever produces a false start).
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => resolve({ ok: false, port, code: err.code || 'EADDRINUSE' }));
    server.once('listening', () => server.close(() => resolve({ ok: true, port })));
    server.listen(port, '127.0.0.1');
  });
}

function createXrayManager({
  db, config: appConfig = {},
  binPath, binDir,
  restartDelays = DEFAULT_RESTART_DELAYS_MS,
  stopTimeoutMs = 5000,
  readyTimeoutMs = 5000,
  testTimeoutMs = 10000,
  // Loopback ports for the generated config. Defaults are the standard
  // loopback ports; callers that allocated their own ports (tests) pass
  // them here so the FIRST applyConfig — and getStatus before it — use
  // the intended ports instead of the defaults.
  ports,
  // TEST ONLY: allow loopback targets in generated configs (see
  // xray-config.js). Never set from server.js or any env var.
  allowLoopbackForTests = false,
} = {}) {
  if (!db) throw new Error('xray manager requires a database');
  const enabled = appConfig.xrayEnabled !== false;
  const configuredBinPath = binPath || appConfig.xrayBinPath || undefined;
  const dir = binDir || appConfig.xrayBinDir || getDefaultBinDir();
  const defaultTransports = Array.isArray(appConfig.xrayTransports) && appConfig.xrayTransports.length
    ? appConfig.xrayTransports : ['ws', 'xhttp'];

  let state = 'unavailable';
  let reason = enabled ? 'xray not started' : 'disabled by XRAY_ENABLED=false';
  let lastError = null;
  let child = null;
  let binaryPath = null;
  let binaryVersion = null;
  let currentConfigJson = null;
  let currentPorts = ports && Number.isInteger(ports.wsPort) && Number.isInteger(ports.xhttpPort) && Number.isInteger(ports.apiPort)
    ? { wsPort: ports.wsPort, xhttpPort: ports.xhttpPort, apiPort: ports.apiPort }
    : { wsPort: DEFAULT_WS_PORT, xhttpPort: DEFAULT_XHTTP_PORT, apiPort: DEFAULT_API_PORT };
  let currentTransports = [...defaultTransports];
  let restarts = 0;
  let lastAppliedAt = null;
  let stopping = false;
  let restartTimer = null;
  let binaryChecked = false;
  let queue = Promise.resolve();
  let epoch = 0;
  // Epoch guard: a restart scheduled before a newer applyConfig/stop must
  // never spawn the old config afterwards. applyConfig/stop bump the
  // epoch; scheduled restarts capture it and abort on mismatch.

  function serialize(fn) {
    const run = queue.then(fn, fn);
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  function getStatus() {
    return {
      available: state === 'running',
      state,
      reason,
      pid: child && child.exitCode === null ? child.pid : null,
      version: binaryVersion,
      transports: [...currentTransports],
      wsPort: currentPorts.wsPort,
      xhttpPort: currentPorts.xhttpPort,
      apiPort: currentPorts.apiPort,
      restarts,
      lastAppliedAt,
      lastError,
    };
  }

  async function resolveBinary() {
    if (binaryChecked && binaryPath) return { ok: true, path: binaryPath, version: binaryVersion };
    const result = await ensureBinary({
      enabled, binPath: configuredBinPath, binDir: dir,
    });
    binaryChecked = true;
    if (!result.ok) {
      state = 'unavailable';
      reason = `xray binary unavailable: ${result.reason}`;
      lastError = result.reason;
      return { ok: false, reason: result.reason };
    }
    binaryPath = result.path;
    binaryVersion = result.version;
    return { ok: true, path: binaryPath, version: binaryVersion };
  }

  function configFilePath() {
    return path.join(dir, 'xray-config.json');
  }

  async function writeConfigFile(configJson) {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const file = configFilePath();
    await fs.promises.writeFile(file, configJson, { mode: 0o600 });
    await fs.promises.chmod(file, 0o600);
    return file;
  }

  function testConfigFile(bin, file) {
    return new Promise((resolve) => {
      execFile(bin, ['run', '-test', '-config', file],
        { timeout: testTimeoutMs, windowsHide: true, maxBuffer: STDIO_CAP_BYTES },
        (err, stdout, stderr) => {
          const output = redactConfigText(`${stdout || ''}${stderr || ''}`.slice(-2000));
          if (err) {
            resolve({ ok: false, exitCode: typeof err.code === 'number' ? err.code : null, output });
          } else {
            resolve({ ok: true, exitCode: 0, output });
          }
        });
    });
  }

  async function waitForExit(proc, timeoutMs) {
    if (proc.exitCode !== null) return { code: proc.exitCode, signal: proc.signalCode };
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      timer.unref();
      proc.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
    });
  }

  async function killChild(proc) {
    if (!proc || proc.exitCode !== null) return;
    // Mark the kill intentional so the exit handler does not treat this
    // deliberate shutdown as a crash to restart.
    proc._intentionalKill = true;
    proc.kill('SIGTERM');
    const exited = await waitForExit(proc, stopTimeoutMs);
    if (!exited) {
      proc.kill('SIGKILL');
      await waitForExit(proc, 2000);
    }
  }

  function portsFromConfigJson(configJson) {
    try {
      const parsed = JSON.parse(configJson);
      const ws = parsed.inbounds.find((i) => i.streamSettings && i.streamSettings.method === 'websocket');
      const xh = parsed.inbounds.find((i) => i.streamSettings && i.streamSettings.method === 'xhttp');
      const api = parsed.inbounds.find((i) => i.tag === 'api');
      return {
        wsPort: ws ? ws.port : DEFAULT_WS_PORT,
        xhttpPort: xh ? xh.port : DEFAULT_XHTTP_PORT,
        apiPort: api ? api.port : DEFAULT_API_PORT,
      };
    } catch {
      return { wsPort: DEFAULT_WS_PORT, xhttpPort: DEFAULT_XHTTP_PORT, apiPort: DEFAULT_API_PORT };
    }
  }

  function attachChild(proc, configJson) {
    child = proc;
    let tail = '';
    const collect = (chunk) => {
      tail = `${tail}${chunk}`.slice(-STDIO_CAP_BYTES);
    };
    if (proc.stdout) proc.stdout.on('data', collect);
    if (proc.stderr) proc.stderr.on('data', collect);
    proc.on('error', (err) => {
      log('error', 'xray child error', { error: err.message });
    });
    proc.on('exit', (code, signal) => {
      if (child !== proc) return;
      child = null;
      if (stopping || proc._intentionalKill) return;
      // Only a verified-running child can crash: exits during startup are
      // the starter's failure, handled by spawnAndVerify, not here.
      if (state !== 'running') return;
      log('error', 'xray exited unexpectedly', { code, signal });
      scheduleRestart(configJson);
    });
  }

  function scheduleRestart(configJson) {
    if (stopping) return;
    if (restarts >= MAX_RESTARTS) {
      state = 'failed';
      reason = 'xray exited repeatedly; bounded restarts exhausted';
      lastError = 'restart-exhausted';
      return;
    }
    const delay = restartDelays[Math.min(restarts, restartDelays.length - 1)];
    restarts += 1;
    state = 'starting';
    reason = `xray exited; restart attempt ${restarts} of ${MAX_RESTARTS}`;
    const capturedEpoch = epoch;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (stopping || capturedEpoch !== epoch) return;
      serialize(() => doRestart(configJson, capturedEpoch)).catch((err) => {
        log('error', 'xray restart failed', { error: err.message });
      });
    }, delay);
    if (restartTimer.unref) restartTimer.unref();
  }

  // One restart attempt: spawn the last-known-good config and verify the
  // API. A failed attempt schedules the next one (bounded by
  // scheduleRestart); a successful one returns to `running`.
  async function doRestart(configJson, capturedEpoch) {
    if (capturedEpoch !== epoch) return { ok: false, reason: 'superseded' };
    const started = await spawnAndVerify(configJson);
    if (started.ok) {
      restarts = 0;
      state = 'running';
      reason = 'running';
      return { ok: true };
    }
    state = 'failed';
    reason = started.reason;
    lastError = 'start-failed';
    scheduleRestart(configJson);
    // scheduleRestart may have moved the state back to `starting` for the
    // next attempt; if it exhausted attempts the state stays `failed`.
    return { ok: false, reason: started.reason };
  }

  async function spawnAndVerify(configJson) {
    const file = await writeConfigFile(configJson);
    const apiPort = portsFromConfigJson(configJson).apiPort;
    const proc = spawn(binaryPath, ['run', '-config', file], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    attachChild(proc, configJson);
    const deadline = Date.now() + readyTimeoutMs;
    for (;;) {
      if (proc.exitCode !== null) {
        return { ok: false, reason: 'xray exited during startup' };
      }
      const stats = await queryStats({ binPath: binaryPath, apiPort, timeoutMs: 1000 });
      if (stats.ok) return { ok: true };
      if (Date.now() > deadline) {
        await killChild(proc);
        return { ok: false, reason: 'xray api not reachable after startup' };
      }
      await sleep(100);
    }
  }

  async function persistLastGood(configJson) {
    const now = Date.now();
    await db.execute(
      'INSERT INTO xray_state (id, config_json, xray_version, applied_at, updated_at) VALUES (1, ?, ?, ?, ?) '
      + 'ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, xray_version = excluded.xray_version, applied_at = excluded.applied_at, updated_at = excluded.updated_at',
      [configJson, binaryVersion, now, now]);
    lastAppliedAt = now;
  }

  async function readLastGood() {
    try {
      const r = await db.execute('SELECT config_json, xray_version FROM xray_state WHERE id = 1');
      const row = r.rows[0];
      if (!row) return null;
      return { configJson: row.config_json, version: row.xray_version };
    } catch {
      return null;
    }
  }

  async function startWithConfig(input, configJson) {
    const bin = await resolveBinary();
    if (!bin.ok) return { ok: false, error: 'binary-unavailable', reason: bin.reason };
    currentPorts = portsFromConfigJson(configJson);
    // Ports must be free before spawning: Xray does not fail synchronously
    // on a loopback port conflict (verified 2026-12-07).
    const ports = [currentPorts.wsPort, currentPorts.xhttpPort, currentPorts.apiPort];
    for (const port of new Set(ports)) {
      const free = await checkPortFree(port);
      if (!free.ok) {
        state = 'failed';
        reason = `loopback port ${port} is already in use`;
        lastError = 'port-in-use';
        return { ok: false, error: 'port-in-use', reason, port };
      }
    }
    const file = await writeConfigFile(configJson);
    const tested = await testConfigFile(binaryPath, file);
    if (!tested.ok) {
      state = 'failed';
      reason = 'xray config test failed';
      lastError = 'config-test-failed';
      log('error', 'xray config test failed', { output: tested.output.slice(0, 500) });
      return { ok: false, error: 'config-test-failed', reason, output: tested.output };
    }
    const started = await spawnAndVerify(configJson);
    if (!started.ok) {
      state = 'failed';
      reason = started.reason;
      lastError = 'start-failed';
      return { ok: false, error: 'start-failed', reason: started.reason };
    }
    try {
      await persistLastGood(configJson);
    } catch (err) {
      await killChild(child);
      child = null;
      state = 'failed';
      reason = 'could not persist last-known-good config';
      lastError = 'persist-failed';
      log('error', 'xray last-good persist failed', { error: err.message });
      return { ok: false, error: 'persist-failed', reason };
    }
    restarts = 0;
    state = 'running';
    reason = 'running';
    return { ok: true };
  }

  // Apply a new validated input. `input` is the buildXrayConfig input
  // shape; validation failures never touch the running child.
  async function applyConfig(input) {
    return serialize(async () => {
      let configJson;
      let parsed;
      try {
        // Ports not named by the caller keep the manager's current
        // (constructor-supplied or last-applied) ports, so the first
        // apply uses the intended ports instead of silently rebinding.
        const withPorts = {
          ...input,
          wsPort: input.wsPort ?? currentPorts.wsPort,
          xhttpPort: input.xhttpPort ?? currentPorts.xhttpPort,
          apiPort: input.apiPort ?? currentPorts.apiPort,
        };
        parsed = buildXrayConfig({ ...withPorts, testOnlyAllowLoopback: allowLoopbackForTests });
        configJson = JSON.stringify(parsed);
      } catch (err) {
        return { ok: false, error: 'invalid-input', reason: err.message };
      }
      currentTransports = [...new Set(input.transports)];
      currentPorts = {
        wsPort: parsed.inbounds.find((i) => i.streamSettings && i.streamSettings.method === 'websocket')?.port ?? DEFAULT_WS_PORT,
        xhttpPort: parsed.inbounds.find((i) => i.streamSettings && i.streamSettings.method === 'xhttp')?.port ?? DEFAULT_XHTTP_PORT,
        apiPort: parsed.inbounds.find((i) => i.tag === 'api')?.port ?? DEFAULT_API_PORT,
      };
      if (state === 'running' && configJson === currentConfigJson) {
        return { ok: true, unchanged: true };
      }
      const previousJson = currentConfigJson;
      const wasRunning = state === 'running';
      if (wasRunning) {
        const old = child;
        child = null;
        await killChild(old);
      }
      if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
      epoch += 1;
      restarts = 0;
      state = 'starting';
      reason = 'applying new config';
      const result = await startWithConfig(input, configJson);
      if (result.ok) {
        currentConfigJson = configJson;
        return { ok: true };
      }
      // Roll back to the last-known-good config when there was one and the
      // new config failed to test or start; the new config never becomes
      // current in that case.
      if (wasRunning && previousJson) {
        const good = await readLastGood();
        const rollbackJson = good ? good.configJson : previousJson;
        const rolled = await startWithConfig(input, rollbackJson);
        if (rolled.ok) {
          currentConfigJson = rollbackJson;
          return { ok: false, error: result.error, reason: result.reason, rolledBack: true };
        }
      }
      return { ok: false, error: result.error, reason: result.reason, rolledBack: false };
    });
  }

  async function stop() {
    return serialize(async () => {
      stopping = true;
      epoch += 1;
      if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
      const proc = child;
      child = null;
      await killChild(proc);
      stopping = false;
      try { await fs.promises.unlink(configFilePath()); } catch { /* cache only */ }
      if (state !== 'failed') {
        state = 'stopped';
        reason = 'stopped';
      } else {
        reason = `${reason}; stopped`;
      }
      return { ok: true };
    });
  }

  return {
    getStatus,
    applyConfig,
    stop,
    readLastGood,
    // On-demand stats for the Phase 3 usage poller. Returns ok:false
    // when no binary has been resolved; the poller checks getStatus
    // first and never calls this while Xray is not running.
    async queryStats() {
      if (!binaryPath) return { ok: false, error: 'binary-unavailable', rawAt: Date.now() };
      return queryStats({ binPath: binaryPath, apiPort: currentPorts.apiPort, timeoutMs: 3000 });
    },
    // Test seam: config-test a raw JSON string without activating it.
    async testRawConfig(configJson) {
      const bin = await resolveBinary();
      if (!bin.ok) return { ok: false, error: 'binary-unavailable' };
      const file = await writeConfigFile(String(configJson));
      try {
        return await testConfigFile(binaryPath, file);
      } finally {
        try { await fs.promises.unlink(file); } catch { /* ignore */ }
      }
    },
    get currentConfigJson() { return currentConfigJson; },
  };
}

module.exports = { createXrayManager, MAX_RESTARTS, DEFAULT_RESTART_DELAYS_MS };
