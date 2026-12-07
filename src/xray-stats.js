'use strict';
// Per-user traffic counters from Xray StatsService, via the official
// `xray api statsquery` subcommand (fixed argument array, no shell, no
// invented gRPC client). Verified against Xray 26.11.9 on 2026-12-07:
// `xray api statsquery --server=127.0.0.1:<apiPort> -pattern "user>>>"`
// exits 0 and prints {"stat":[{"name":"user>>>EMAIL>>>traffic>>>uplink",
// "value":N}, ...]}; a dead API exits 1 with "failed to dial ..."; an
// unknown counter via `stats` exits 1 with NotFound. Counters reset when
// Xray restarts: after a restart, statsquery returns an empty stat list,
// which parses to an empty perUser map with ok:true — callers (Phase 3)
// must treat a missing counter as "no traffic since restart", never as a
// reset of persisted usage. A failed query returns ok:false and NEVER
// zeros-as-success.
const { execFile } = require('node:child_process');

const STAT_NAME_RE = /^user>>>(.+)>>>traffic>>>(uplink|downlink)$/;

// Pure parser for statsquery stdout. Unknown names are ignored; a missing
// value means 0; later duplicates win (names are unique in practice).
function parseStatsOutput(text) {
  if (typeof text !== 'string') throw new Error('stats output is not text');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('stats output is not JSON'); }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.stat)) {
    // An empty object "{}" is what statsquery prints when no counters exist
    // yet in some builds; treat a plain object without `stat` as empty only
    // when it has no other keys. Anything else is malformed.
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length === 0) {
      return new Map();
    }
    throw new Error('stats output has no stat array');
  }
  const perUser = new Map();
  for (const entry of parsed.stat) {
    if (!entry || typeof entry.name !== 'string') continue;
    const m = STAT_NAME_RE.exec(entry.name);
    if (!m) continue;
    const email = m[1];
    const kind = m[2];
    const value = typeof entry.value === 'number' && Number.isFinite(entry.value) ? entry.value : 0;
    let rec = perUser.get(email);
    if (!rec) { rec = { uplink: 0, downlink: 0 }; perUser.set(email, rec); }
    rec[kind] = value;
  }
  return perUser;
}

// Query counters. Returns {ok:true, perUser:Map, rawAt} or
// {ok:false, error:'...', rawAt}. `binPath` must be a verified Xray binary
// (see xray-binary.js); a missing binary is an explicit failure.
// shortcut: no caching or background polling in this module — every call
// spawns one `xray api` subprocess, and the Phase 3 usage poller calls it
// once per interval. Upgrade to caching only if poll volume ever makes
// the subprocess cost measurable on the 512 MB target.
function queryStats({ binPath, apiPort, timeoutMs = 3000 } = {}) {
  return new Promise((resolve) => {
    if (!binPath || typeof binPath !== 'string') {
      resolve({ ok: false, error: 'binary-unavailable', rawAt: Date.now() });
      return;
    }
    if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
      resolve({ ok: false, error: 'invalid-api-port', rawAt: Date.now() });
      return;
    }
    const server = `127.0.0.1:${apiPort}`;
    execFile(binPath, ['api', 'statsquery', `--server=${server}`, '-pattern', 'user>>>'],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        const rawAt = Date.now();
        if (err) {
          if (err.code === 'ETIMEDOUT' || err.killed) { resolve({ ok: false, error: 'timeout', rawAt }); return; }
          resolve({ ok: false, error: 'query-failed', rawAt });
          return;
        }
        try {
          resolve({ ok: true, perUser: parseStatsOutput(String(stdout)), rawAt });
        } catch {
          resolve({ ok: false, error: 'bad-output', rawAt });
        }
      });
  });
}

module.exports = { queryStats, parseStatsOutput, STAT_NAME_RE };
