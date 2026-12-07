'use strict';
// Entry point: validate config, connect to the database, apply migrations,
// then listen on the platform-assigned port. Fails fast on bad config or
// failed migrations; never starts serving with an unmigrated database.
const { loadConfig } = require('./src/config');
const { createDatabase } = require('./src/db');
const { applyMigrations } = require('./src/migrate');
const { createApp } = require('./src/app');
const { createXrayManager } = require('./src/xray-manager');
const { createRebuilder } = require('./src/rebuild');
const { createUsagePoller } = require('./src/usage-poller');
const { log } = require('./src/logger');

async function main() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    log('error', 'configuration invalid', { error: err.message });
    process.exit(1);
  }
  if (config.publicBaseUrlWarned) {
    log('warn', 'PUBLIC_BASE_URL unset in development; using loopback default');
  }
  if (!config.isProduction) {
    log('warn', 'running in development mode: session cookie is not Secure and HSTS is off');
  }
  const db = createDatabase({ databaseUrl: config.databaseUrl, authToken: config.databaseAuthToken });
  let migrationsApplied = false;
  try {
    const applied = await applyMigrations(db);
    migrationsApplied = true;
    if (applied.length) log('info', 'migrations applied', { versions: applied.join(',') });
  } catch (err) {
    log('error', 'migrations failed; refusing to start', { error: err.message });
    db.close();
    process.exit(1);
  }

  // Phase 2/3: the Xray manager exists so status is evidence-based. It
  // does not auto-start on its own: the rebuilder (D-41) applies the
  // validated ACTIVE subscriber set on startup and on lifecycle
  // changes, and stays stopped when there is no active subscriber. A
  // manager that cannot be created must never prevent the control
  // plane from starting.
  let xrayManager = null;
  try {
    xrayManager = createXrayManager({ db, config });
  } catch (err) {
    log('error', 'xray manager unavailable; control plane continues without a data plane', { error: err.message });
  }
  const dataPlane = xrayManager
    ? { getStatus: () => xrayManager.getStatus(), stop: () => xrayManager.stop() }
    : undefined;

  const rebuilder = createRebuilder({ db, config, dataPlane: xrayManager || null });
  const poller = createUsagePoller({
    db,
    queryStatsFn: async () => (xrayManager
      ? xrayManager.queryStats()
      : { ok: false, error: 'binary-unavailable', rawAt: Date.now() }),
    getStatusFn: () => (xrayManager ? xrayManager.getStatus() : { available: false, state: 'unavailable' }),
    onStateFlip: () => rebuilder.rebuild('poll-state-flip'),
    intervalMs: config.statsPollIntervalMs,
  });

  const { server, close } = createApp({
    config,
    db,
    migrationsApplied,
    dataPlane,
    onSubscriberChange: () => rebuilder.rebuild('lifecycle-change'),
    ops: {
      getLastRebuild: () => rebuilder.getLastRebuild(),
      getLastPoll: () => poller.getLastPoll(),
      restartDataPlane: async () => {
        if (xrayManager) {
          try { await xrayManager.stop(); } catch { /* rebuild decides the outcome */ }
        }
        return rebuilder.rebuild('admin-restart');
      },
    },
  });
  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    log('info', 'shutting down', { signal });
    const deadline = setTimeout(() => { process.exit(1); }, 10000);
    deadline.unref();
    try { await poller.stop(); } catch (err) { log('error', 'poller stop error', { error: err.message }); }
    try { await close(); } catch (err) { log('error', 'shutdown error', { error: err.message }); }
    log('info', 'shutdown complete');
    process.exit(0);
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  server.listen(config.port, config.host, () => {
    log('info', 'listening', { port: config.port, portSource: config.portSource, host: config.host });
    // Startup rebuild (D-41) and stats polling start after the listener
    // is up so a data-plane failure never blocks serving. Both report
    // honestly through the admin status pages.
    rebuilder.rebuild('startup').catch((err) => log('error', 'startup rebuild failed', { error: err.message }));
    poller.start();
  });
}

if (require.main === module) {
  main().catch((err) => {
    log('error', 'startup failed', { error: err.message });
    process.exit(1);
  });
}

module.exports = { main };
