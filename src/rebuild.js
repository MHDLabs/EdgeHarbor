'use strict';
// Config rebuild policy (D-41). The database is authoritative: every
// rebuild sends the COMPLETE active client set (state == active) to the
// data plane through the Phase 2 applyConfig contract (no incremental
// API). Rebuilds are serialized through a promise queue so applyConfig
// calls never overlap. Rules:
// - No active subscribers: Xray is not started; the skip is recorded.
// - Xray disabled or no data plane: skip, recorded with the reason.
// - applyConfig failure: last-known-good stays in place (manager
//   contract), the failure is recorded as config-stale with the error
//   code, and an audit event is written. The failure never throws: a
//   lifecycle change already committed in the DB must not be rolled
//   back by a data-plane failure, and the admin status must show it.
// - Startup: server.js calls rebuild('startup'); with no active
//   subscribers nothing starts, which keeps the Phase 2 no-auto-start
//   behavior for the empty case and starts serving only a validated
//   active set otherwise.
const { listActiveClients } = require('./subscribers');
const { insertAudit } = require('./audit');
const { log } = require('./logger');

function createRebuilder({ db, config, dataPlane } = {}) {
  if (!db) throw new Error('rebuilder requires a database');
  if (!config) throw new Error('rebuilder requires config');
  let lastRebuild = null;
  let queue = Promise.resolve();

  function getLastRebuild() { return lastRebuild; }

  async function doRebuild(reason) {
    const at = Date.now();
    try {
      const clients = await listActiveClients(db, config.encryptionKey, at);
      if (clients.length === 0) {
        lastRebuild = { at, ok: true, skipped: 'no-active-subscribers', appliedClients: 0, reason };
        return lastRebuild;
      }
      if (config.xrayEnabled === false) {
        lastRebuild = { at, ok: true, skipped: 'xray-disabled', appliedClients: clients.length, reason };
        return lastRebuild;
      }
      if (!dataPlane || typeof dataPlane.applyConfig !== 'function') {
        lastRebuild = { at, ok: true, skipped: 'no-data-plane', appliedClients: clients.length, reason };
        return lastRebuild;
      }
      let status = null;
      try { status = dataPlane.getStatus(); } catch { status = null; }
      const result = await dataPlane.applyConfig({
        transports: config.xrayTransports,
        clients,
        wsPort: status?.wsPort,
        xhttpPort: status?.xhttpPort,
        apiPort: status?.apiPort,
      });
      if (result.ok) {
        lastRebuild = {
          at, ok: true, unchanged: result.unchanged === true, appliedClients: clients.length, reason,
        };
        if (!result.unchanged) {
          try {
            await insertAudit(db, {
              actor: 'system', action: 'xray.config_applied', targetType: 'xray', targetId: null,
              summary: `پیکربندی Xray با ${clients.length} مشترک فعال اعمال شد.`,
            });
          } catch (err) { log('error', 'rebuild audit failed', { error: err.message }); }
        }
        return lastRebuild;
      }
      lastRebuild = {
        at, ok: false, stale: true, error: result.error || 'apply-failed', reason,
        appliedClients: clients.length,
      };
      try {
        await insertAudit(db, {
          actor: 'system', action: 'xray.config_apply_failed', targetType: 'xray', targetId: null, outcome: 'failure',
          summary: `اعمال پیکربندی Xray ناموفق بود (${lastRebuild.error})؛ پیکربندی خوبِ قبلی حفظ شد.`,
        });
      } catch (err) { log('error', 'rebuild audit failed', { error: err.message }); }
      return lastRebuild;
    } catch (err) {
      log('error', 'config rebuild failed', { error: err.message });
      lastRebuild = { at, ok: false, stale: true, error: 'rebuild-error', reason };
      return lastRebuild;
    }
  }

  function rebuild(reason = 'manual') {
    const run = queue.then(() => doRebuild(reason));
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  return { rebuild, getLastRebuild };
}

module.exports = { createRebuilder };
