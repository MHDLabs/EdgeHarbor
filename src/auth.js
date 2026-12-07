'use strict';
// Password hashing (built-in crypto.scrypt, OWASP parameters), opaque session
// tokens, and CSRF tokens. No Argon2: the host Node version is unknown, so
// only built-ins proven on the tested runtime are used.
const crypto = require('node:crypto');

// OWASP scrypt parameters: N=2^17, r=8, p=1 needs ~128 MiB per hash.
const SCRYPT_N = 131072;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
const SCRYPT_KEYLEN = 32;
const SALT_BYTES = 16;
// shortcut: per-process scrypt semaphore, 2 concurrent hashes max — the Free
// target runs one instance, so per-process is the whole system. Upgrade to a
// cross-process/distributed cap if the deployment ever runs >1 instance.
const MAX_CONCURRENT_VERIFICATIONS = 2;
const MAX_QUEUED_VERIFICATIONS = 4;

let activeVerifications = 0;
const verifyQueue = [];

function getActiveVerifications() { return activeVerifications; }

function pumpQueue() {
  while (activeVerifications < MAX_CONCURRENT_VERIFICATIONS && verifyQueue.length) {
    const job = verifyQueue.shift();
    activeVerifications += 1;
    job();
  }
}

function runWithSlot(fn) {
  return new Promise((resolve, reject) => {
    const job = () => {
      fn().then(
        (v) => { activeVerifications -= 1; pumpQueue(); resolve(v); },
        (e) => { activeVerifications -= 1; pumpQueue(); reject(e); },
      );
    };
    if (activeVerifications < MAX_CONCURRENT_VERIFICATIONS) {
      activeVerifications += 1;
      job();
    } else if (verifyQueue.length < MAX_QUEUED_VERIFICATIONS) {
      verifyQueue.push(job);
    } else {
      const err = new Error('verification busy');
      err.code = 'VERIFY_BUSY';
      reject(err);
    }
  });
}

function scryptAsync(password, salt, n, r, p, maxmem) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, { N: n, r, p, maxmem }, (err, key) => {
      if (err) reject(err); else resolve(key);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scryptAsync(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, SCRYPT_MAXMEM);
  return `$scrypt$N=${SCRYPT_N},r=${SCRYPT_R},p=${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

function parsePasswordHash(stored) {
  if (typeof stored !== 'string') return null;
  const m = /^\$scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/.exec(stored);
  if (!m) return null;
  return {
    n: Number(m[1]), r: Number(m[2]), p: Number(m[3]),
    salt: Buffer.from(m[4], 'base64'), hash: Buffer.from(m[5], 'base64'),
  };
}

// A well-formed dummy hash so a login attempt against a missing admin costs
// the same scrypt work and returns the same generic error (no enumeration).
const DUMMY_HASH = '$scrypt$N=131072,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

async function verifyPassword(password, stored) {
  const parsed = parsePasswordHash(stored) || parsePasswordHash(DUMMY_HASH);
  const candidate = await runWithSlot(() =>
    scryptAsync(password, parsed.salt, parsed.n, parsed.r, parsed.p, SCRYPT_MAXMEM));
  const expected = parsed.hash;
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected) && parsePasswordHash(stored) !== null;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function hashToken(token) {
  return sha256Hex(token);
}

// Constant-time comparison of two secrets via their SHA-256 digests, so
// differing lengths do not leak through timingSafeEqual's length requirement.
function secretsEqual(presented, expected) {
  if (typeof presented !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(sha256Hex(presented), 'hex');
  const b = Buffer.from(sha256Hex(expected), 'hex');
  return crypto.timingSafeEqual(a, b);
}

function hmacHex(key, purpose, value) {
  return crypto.createHmac('sha256', key).update(purpose).update('\0').update(value).digest('hex');
}

module.exports = {
  hashPassword,
  verifyPassword,
  parsePasswordHash,
  randomToken,
  hashToken,
  secretsEqual,
  hmacHex,
  sha256Hex,
  getActiveVerifications,
  SCRYPT_N,
  SCRYPT_R,
  SCRYPT_P,
  MAX_CONCURRENT_VERIFICATIONS,
};
