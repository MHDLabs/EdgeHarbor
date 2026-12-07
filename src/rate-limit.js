'use strict';
// Persistent rate limits (auth_rate_limits). State survives restarts because
// it lives in the database. Keys are HMAC digests — raw peer addresses are
// never stored. Lockout doubles per consecutive lockout, capped at 120 min.
// shortcut: fixed doubling schedule capped at 120 minutes, no adaptive
// backoff. Upgrade if abuse patterns show the cap is hit repeatedly.
const { hmacHex } = require('./auth');
const { deriveKey } = require('./config');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 15 * 60 * 1000;
const MAX_LOCKOUT_MS = 120 * 60 * 1000;

function keyHashFor(encryptionKey, scope, rawKey) {
  const key = deriveKey(encryptionKey, `rate-limit:${scope}`);
  return hmacHex(key, scope, rawKey);
}

async function getRow(db, scope, keyHash) {
  const r = await db.execute(
    'SELECT scope, key_hash, window_started_at, attempts, blocked_until, lockouts FROM auth_rate_limits WHERE scope = ? AND key_hash = ?',
    [scope, keyHash]);
  return r.rows[0] || null;
}

// Returns true when the caller may proceed. A blocked key stays blocked;
// attempts made while blocked do not extend the lockout.
async function checkRateLimit(db, scope, keyHash, nowMs = Date.now()) {
  const row = await getRow(db, scope, keyHash);
  if (!row) return { allowed: true };
  if (row.blocked_until !== null && Number(row.blocked_until) > nowMs) return { allowed: false, blockedUntil: Number(row.blocked_until) };
  return { allowed: true };
}

async function recordFailure(db, scope, keyHash, nowMs = Date.now()) {
  const row = await getRow(db, scope, keyHash);
  if (!row) {
    try {
      await db.execute(
        'INSERT INTO auth_rate_limits (scope, key_hash, window_started_at, attempts, blocked_until, lockouts, updated_at) VALUES (?, ?, ?, 1, NULL, 0, ?)',
        [scope, keyHash, nowMs, nowMs]);
      return { blocked: false };
    } catch (err) {
      // Concurrent first failures can both reach the INSERT: the loser
      // re-reads the winner's row and applies the update branch below
      // instead of surfacing a constraint error as a 500.
      const raced = await getRow(db, scope, keyHash);
      if (!raced) throw err;
      return applyFailure(db, scope, keyHash, raced, nowMs);
    }
  }
  return applyFailure(db, scope, keyHash, row, nowMs);
}

async function applyFailure(db, scope, keyHash, row, nowMs) {
  if (row.blocked_until !== null && Number(row.blocked_until) > nowMs) {
    return { blocked: true, blockedUntil: Number(row.blocked_until) };
  }
  let attempts = Number(row.attempts);
  let windowStartedAt = Number(row.window_started_at);
  if (nowMs - windowStartedAt >= WINDOW_MS) { attempts = 0; windowStartedAt = nowMs; }
  attempts += 1;
  if (attempts >= MAX_ATTEMPTS) {
    const lockouts = Number(row.lockouts) + 1;
    const duration = Math.min(BASE_LOCKOUT_MS * (2 ** Math.min(lockouts - 1, 3)), MAX_LOCKOUT_MS);
    const blockedUntil = nowMs + duration;
    await db.execute(
      'UPDATE auth_rate_limits SET attempts = 0, window_started_at = ?, blocked_until = ?, lockouts = ?, updated_at = ? WHERE scope = ? AND key_hash = ?',
      [windowStartedAt, blockedUntil, lockouts, nowMs, scope, keyHash]);
    return { blocked: true, blockedUntil };
  }
  await db.execute(
    'UPDATE auth_rate_limits SET attempts = ?, window_started_at = ?, updated_at = ? WHERE scope = ? AND key_hash = ?',
    [attempts, windowStartedAt, nowMs, scope, keyHash]);
  return { blocked: false };
}

async function recordSuccess(db, scope, keyHash) {
  await db.execute('DELETE FROM auth_rate_limits WHERE scope = ? AND key_hash = ?', [scope, keyHash]);
}

module.exports = {
  keyHashFor, checkRateLimit, recordFailure, recordSuccess,
  WINDOW_MS, MAX_ATTEMPTS, BASE_LOCKOUT_MS, MAX_LOCKOUT_MS,
};
