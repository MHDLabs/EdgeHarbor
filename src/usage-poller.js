'use strict';
// Traffic accounting poller. Every interval it queries Xray stats ONCE and
// persists DELTAS per stats-id in the same transaction that updates the
// last-seen counters, so a crash between the two cannot double-count.
// Counter reset (current < last-seen) means Xray restarted: the delta is
// the current value, accumulated usage is never reduced, and a restart
// audit note is written. A missing counter means "no traffic since
// restart": last-seen is kept, nothing is added. A FAILED stats query
// never changes accumulated usage or last-seen counters, never
// reactivates anyone, and only records the failure (consecutive count +
// secret-free error code) so the admin status can show stale data
// honestly. The poller never overlaps runs, never polls while Xray is
// not running, and stops cleanly.
const { stateFor, usageRow } = require('./subscribers');
const { insertAudit } = require('./audit');
const { log } = require('./logger');

const KNOWN_ERRORS = new Set(['query-failed', 'timeout', 'bad-output', 'binary-unavailable', 'invalid-api-port']);

function createUsagePoller({
  db, queryStatsFn, getStatusFn, onStateFlip,
  intervalMs = 10000, nowFn = Date.now,
} = {}) {
  if (!db) throw new Error('usage poller requires a database');
  if (typeof queryStatsFn !== 'function') throw new Error('usage poller requires queryStatsFn');
  if (typeof getStatusFn !== 'function') throw new Error('usage poller requires getStatusFn');
  if (!Number.isInteger(intervalMs) || intervalMs < 1000 || intervalMs > 300000) {
    throw new Error('poll interval must be an integer in 1000..300000 ms');
  }
  let timer = null;
  let inFlight = null;
  let lastPoll = null;

  function getLastPoll() { return lastPoll; }

  async function readAccountingState() {
    const r = await db.execute('SELECT consecutive_failures, last_error, last_success_at, last_attempt_at FROM accounting_state WHERE id = 1');
    const row = r.rows[0];
    if (!row) return { consecutiveFailures: 0, lastError: null, lastSuccessAt: null, lastAttemptAt: null };
    return {
      consecutiveFailures: Number(row.consecutive_failures),
      lastError: row.last_error,
      lastSuccessAt: row.last_success_at === null ? null : Number(row.last_success_at),
      lastAttemptAt: row.last_attempt_at === null ? null : Number(row.last_attempt_at),
    };
  }

  async function recordFailure(errorCode) {
    const code = KNOWN_ERRORS.has(errorCode) ? errorCode : 'stats-error';
    const now = nowFn();
    await db.transaction(async (tx) => {
      await tx.execute(
        'UPDATE accounting_state SET consecutive_failures = consecutive_failures + 1, last_error = ?, last_attempt_at = ?, updated_at = ? WHERE id = 1',
        [code, now, now],
      );
      // Degraded flag only: no counter or total is touched here.
      await tx.execute("UPDATE subscriber_usage SET accounting_state = 'degraded'");
    });
  }

  async function pollOnce() {
    if (inFlight) return { skipped: 'overlap' };
    const run = (async () => {
      let status = null;
      try { status = getStatusFn(); } catch { status = null; }
      if (!status || status.available !== true) {
        lastPoll = { at: nowFn(), skipped: 'xray-unavailable' };
        return lastPoll;
      }
      let result;
      try {
        result = await queryStatsFn();
      } catch (err) {
        log('error', 'stats query threw', { error: err.message });
        result = { ok: false, error: 'query-failed' };
      }
      if (!result || result.ok !== true) {
        const errorCode = result && typeof result.error === 'string' ? result.error : 'query-failed';
        await recordFailure(errorCode);
        lastPoll = { at: nowFn(), ok: false, error: KNOWN_ERRORS.has(errorCode) ? errorCode : 'stats-error' };
        return lastPoll;
      }
      const now = nowFn();
      const perUser = result.perUser instanceof Map ? result.perUser : new Map();
      const rows = await db.execute(
        'SELECT s.id, s.archived_at, s.enabled, s.expires_at, s.quota_bytes, s.stats_id, u.upload_total_bytes, u.download_total_bytes, u.xray_upload_last, u.xray_download_last, u.last_sample_at FROM subscribers s LEFT JOIN subscriber_usage u ON u.subscriber_id = s.id',
      );
      const updates = [];
      const zeroed = [];
      const restarts = [];
      let flipped = false;
      for (const row of rows.rows) {
        const current = perUser.get(row.stats_id);
        const sub = {
          archivedAt: row.archived_at === null ? null : Number(row.archived_at),
          enabled: Number(row.enabled) === 1,
          expiresAt: row.expires_at === null ? null : Number(row.expires_at),
          quotaBytes: row.quota_bytes === null ? null : Number(row.quota_bytes),
        };
        const usage = usageRow({ ...row, subscriber_id: row.id });
        if (!current) {
          // No counter: no traffic in this Xray lifetime (restart, or the
          // subscriber is not in the config). Zero the last-seen counters
          // so the NEXT sample counts from zero instead of comparing
          // against a previous lifetime's values — otherwise traffic
          // that lands exactly on the old totals would be lost as a
          // zero delta. Totals are untouched here. NULL last-seen (a
          // manual reset pending re-baseline) is left alone.
          if (usage.xrayUploadLast !== null && usage.xrayDownloadLast !== null
            && (usage.xrayUploadLast !== 0 || usage.xrayDownloadLast !== 0)) {
            zeroed.push({ id: Number(row.id) });
          }
          continue;
        }
        const lastUp = usage.xrayUploadLast;
        const lastDown = usage.xrayDownloadLast;
        if (lastUp === null || lastDown === null) {
          // Re-baseline after a manual reset: store the counters, add nothing.
          updates.push({
            id: Number(row.id), uploadTotal: usage.uploadTotal, downloadTotal: usage.downloadTotal,
            lastUp: current.uplink, lastDown: current.downlink,
          });
          continue;
        }
        const restarted = current.uplink < lastUp || current.downlink < lastDown;
        const deltaUp = current.uplink >= lastUp ? current.uplink - lastUp : current.uplink;
        const deltaDown = current.downlink >= lastDown ? current.downlink - lastDown : current.downlink;
        if (restarted) restarts.push(Number(row.id));
        const nextUsage = {
          uploadTotal: usage.uploadTotal + deltaUp,
          downloadTotal: usage.downloadTotal + deltaDown,
        };
        if (stateFor(sub, usage, now) !== stateFor(sub, nextUsage, now)) flipped = true;
        updates.push({
          id: Number(row.id), uploadTotal: nextUsage.uploadTotal, downloadTotal: nextUsage.downloadTotal,
          lastUp: current.uplink, lastDown: current.downlink,
        });
      }
      await db.transaction(async (tx) => {
        for (const u of updates) {
          await tx.execute(
            'UPDATE subscriber_usage SET upload_total_bytes = ?, download_total_bytes = ?, xray_upload_last = ?, xray_download_last = ?, last_sample_at = ?, accounting_state = ? WHERE subscriber_id = ?',
            [u.uploadTotal, u.downloadTotal, u.lastUp, u.lastDown, now, 'healthy', u.id],
          );
        }
        for (const z of zeroed) {
          await tx.execute(
            'UPDATE subscriber_usage SET xray_upload_last = 0, xray_download_last = 0, last_sample_at = ?, accounting_state = ? WHERE subscriber_id = ?',
            [now, 'healthy', z.id],
          );
        }
        for (const id of restarts) {
          await insertAudit(tx, {
            actor: 'system', action: 'stats.restart_detected', targetType: 'subscriber', targetId: id,
            summary: 'شمارنده‌های Xray بازنشانی شدند؛ آمار انباشته حفظ شد.',
          });
        }
        await tx.execute(
          'UPDATE accounting_state SET consecutive_failures = 0, last_error = NULL, last_success_at = ?, last_attempt_at = ?, updated_at = ? WHERE id = 1',
          [now, now, now],
        );
      });
      lastPoll = { at: now, ok: true, updated: updates.length, zeroed: zeroed.length, restarts: restarts.length, flipped };
      if (flipped && typeof onStateFlip === 'function') {
        await onStateFlip('poll-state-flip');
      }
      return lastPoll;
    })();
    inFlight = run;
    try {
      return await run;
    } finally {
      inFlight = null;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      pollOnce().catch((err) => log('error', 'usage poll failed', { error: err.message }));
    }, intervalMs);
    if (timer.unref) timer.unref();
  }

  async function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    if (inFlight) {
      try { await inFlight; } catch { /* stop must not throw */ }
    }
  }

  return {
    pollOnce, start, stop, getLastPoll, readAccountingState,
    get intervalMs() { return intervalMs; },
  };
}

module.exports = { createUsagePoller };
