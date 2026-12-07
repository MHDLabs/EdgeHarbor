'use strict';
// CSRF protection, two forms:
// 1. Pre-auth (setup/login/recovery pages have no session yet): a stateless
//    HMAC token bound to purpose + timestamp, keyed from APP_ENCRYPTION_KEY.
// 2. Session-bound: a random token per session; only its SHA-256 hash is
//    stored in admin_sessions. Presented tokens are hashed and compared
//    with timingSafeEqual over equal-length digests.
const crypto = require('node:crypto');
const { randomToken, hashToken, sha256Hex } = require('./auth');
const { deriveKey } = require('./config');

const PRE_AUTH_TTL_MS = 15 * 60 * 1000;

function issuePreAuthToken(encryptionKey, purpose, nowMs = Date.now()) {
  const key = deriveKey(encryptionKey, `csrf-preauth:${purpose}`);
  const payload = `${purpose}.${nowMs}`;
  const mac = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${nowMs}.${mac}`;
}

function verifyPreAuthToken(encryptionKey, purpose, token, nowMs = Date.now()) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const ts = Number(parts[0]);
  if (!Number.isInteger(ts) || ts > nowMs || nowMs - ts > PRE_AUTH_TTL_MS) return false;
  const expected = issuePreAuthToken(encryptionKey, purpose, ts);
  const a = Buffer.from(sha256Hex(token), 'hex');
  const b = Buffer.from(sha256Hex(expected), 'hex');
  return crypto.timingSafeEqual(a, b);
}

function issueSessionCsrfToken() {
  const token = randomToken(32);
  return { token, tokenHash: hashToken(token) };
}

// Derived per-session CSRF token (Phase 5): HMAC over the stored session
// token hash, keyed from APP_ENCRYPTION_KEY. Any authenticated GET can
// recompute the token for its forms without a database write or storing
// the plaintext token anywhere; verification still compares the SHA-256
// hash against admin_sessions.csrf_token_hash, exactly like the random
// tokens issued at login in Phase 1. The token is deterministic per
// session and dies with the session.
function derivedSessionCsrfToken(encryptionKey, sessionTokenHash) {
  const key = deriveKey(encryptionKey, 'csrf-session');
  return crypto.createHmac('sha256', key).update(sessionTokenHash).digest('base64url');
}

function verifySessionCsrfToken(presented, storedHash) {
  if (typeof presented !== 'string' || typeof storedHash !== 'string') return false;
  const a = Buffer.from(hashToken(presented), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  issuePreAuthToken, verifyPreAuthToken,
  issueSessionCsrfToken, derivedSessionCsrfToken, verifySessionCsrfToken,
  PRE_AUTH_TTL_MS,
};
