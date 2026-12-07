'use strict';
// Xray data-plane status: the single place to ask. With no manager
// attached it reports unavailable honestly. With a manager (Phase 2), it
// returns the manager's live status, which is `available` only while a
// child process passed its config test, started, and answered the stats
// API. This module never synthesizes a running state.
function getXrayStatus(statusProvider) {
  if (typeof statusProvider === 'function') {
    try {
      const s = statusProvider();
      if (s && typeof s === 'object') {
        return {
          available: s.available === true && s.state === 'running',
          state: s.state || 'unavailable',
          reason: s.reason || 'no reason recorded',
          pid: s.pid ?? null,
          version: s.version ?? null,
          transports: Array.isArray(s.transports) ? [...s.transports] : [],
          restarts: typeof s.restarts === 'number' ? s.restarts : 0,
          lastAppliedAt: s.lastAppliedAt ?? null,
        };
      }
    } catch {
      // A broken provider must not fake availability.
    }
  }
  return {
    available: false,
    state: 'unavailable',
    reason: 'xray manager not started; no data plane is running (Phase 2: the manager starts only with a validated config)',
  };
}

module.exports = { getXrayStatus };
