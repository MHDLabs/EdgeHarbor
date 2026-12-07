'use strict';
// Startup configuration. Every variable is validated here, fail-fast, with
// errors naming only the bad variable — never its value. Nothing in this
// module reads request headers: PUBLIC_BASE_URL is the only canonical origin.
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_PORT = 3000;
const MIN_TOKEN_LENGTH = 16;

function parsePort(raw, name, errors) {
  if (raw === undefined || raw === '') return null;
  if (!/^\d+$/.test(raw.trim())) { errors.push(name); return null; }
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < 1 || n > 65535) { errors.push(name); return null; }
  return n;
}

function parseEncryptionKey(raw, errors) {
  if (raw === undefined || raw === '') { errors.push('APP_ENCRYPTION_KEY'); return null; }
  const v = raw.trim();
  let buf = null;
  if (/^[0-9a-fA-F]{64}$/.test(v)) {
    buf = Buffer.from(v, 'hex');
  } else if (/^[A-Za-z0-9+/=_-]{43,44}$/.test(v)) {
    // 32 bytes encode to 44 base64 chars (43 data + 1 pad) or 43 unpadded.
    const decoded = Buffer.from(v, 'base64');
    if (decoded.length === 32) buf = decoded;
  }
  if (!buf || buf.length !== 32) { errors.push('APP_ENCRYPTION_KEY'); return null; }
  return buf;
}

function parsePublicBaseUrl(raw, isProduction, port, errors) {
  // Production: required. Development: defaults to loopback with a warning.
  if (raw === undefined || raw === '') {
    if (isProduction) { errors.push('PUBLIC_BASE_URL'); return null; }
    return { url: `http://127.0.0.1:${port}`, warned: true };
  }
  let u;
  try { u = new URL(raw.trim()); } catch { errors.push('PUBLIC_BASE_URL'); return null; }
  if (!['http:', 'https:'].includes(u.protocol)) { errors.push('PUBLIC_BASE_URL'); return null; }
  if (isProduction && u.protocol !== 'https:') { errors.push('PUBLIC_BASE_URL'); return null; }
  if (u.username || u.password || u.search || u.hash) { errors.push('PUBLIC_BASE_URL'); return null; }
  // Origin only: no path beyond "/".
  if (u.pathname !== '/' && u.pathname !== '') { errors.push('PUBLIC_BASE_URL'); return null; }
  const normalized = `${u.protocol}//${u.host}`;
  return { url: normalized, warned: false };
}

function parseDatabaseUrl(raw, isProduction, errors) {
  if (raw === undefined || raw === '') { errors.push('DATABASE_URL'); return null; }
  const v = raw.trim();
  if (isProduction) {
    if (!v.startsWith('libsql://') && !v.startsWith('https://')) { errors.push('DATABASE_URL'); return null; }
  } else if (!v.startsWith('libsql://') && !v.startsWith('https://') && !v.startsWith('http://') && !v.startsWith('file:')) {
    errors.push('DATABASE_URL'); return null;
  }
  if (!isProduction && v.startsWith('http://')) {
    let host = '';
    try { host = new URL(v).hostname; } catch { errors.push('DATABASE_URL'); return null; }
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') { errors.push('DATABASE_URL'); return null; }
  }
  return v;
}

function parseOptionalToken(raw, name, errors) {
  if (raw === undefined || raw === '') return undefined;
  const v = raw.trim();
  if (v.length < MIN_TOKEN_LENGTH) { errors.push(name); return undefined; }
  return v;
}

function parseBoolean(raw, name, defaultValue, errors) {
  if (raw === undefined || raw === '') return defaultValue;
  const v = raw.trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  errors.push(name);
  return defaultValue;
}

function parseAbsolutePath(raw, name, errors) {
  if (raw === undefined || raw === '') return undefined;
  const v = raw.trim();
  if (v.includes('\0') || !path.isAbsolute(v)) { errors.push(name); return undefined; }
  return v;
}

function parsePollInterval(raw, errors) {
  if (raw === undefined || raw === '') return 10000;
  if (!/^\d+$/.test(raw.trim())) { errors.push('STATS_POLL_INTERVAL_MS'); return 10000; }
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < 1000 || n > 300000) { errors.push('STATS_POLL_INTERVAL_MS'); return 10000; }
  return n;
}

function parseTransports(raw, errors) {
  if (raw === undefined || raw === '') return ['ws', 'xhttp'];
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    if (p !== 'ws' && p !== 'xhttp') { errors.push('XRAY_TRANSPORTS'); return ['ws', 'xhttp']; }
    if (!out.includes(p)) out.push(p);
  }
  if (out.length === 0) { errors.push('XRAY_TRANSPORTS'); return ['ws', 'xhttp']; }
  return out;
}

function loadConfig(env) {
  const errors = [];
  const nodeEnvRaw = env.NODE_ENV === undefined || env.NODE_ENV === '' ? 'production' : env.NODE_ENV;
  let nodeEnv = nodeEnvRaw;
  if (!['production', 'development'].includes(nodeEnvRaw)) errors.push('NODE_ENV');
  const isProduction = nodeEnv === 'production';

  const portFromPort = parsePort(env.PORT, 'PORT', errors);
  const portFromServerPort = portFromPort === null ? parsePort(env.SERVER_PORT, 'SERVER_PORT', errors) : null;
  // If PORT was present but invalid, errors already contains PORT; do not
  // silently fall back to SERVER_PORT in that case.
  let port = DEFAULT_PORT;
  let portSource = 'default';
  if (portFromPort !== null) { port = portFromPort; portSource = 'PORT'; }
  else if (env.PORT !== undefined && env.PORT !== '') { /* invalid PORT: error recorded above */ }
  else if (portFromServerPort !== null) { port = portFromServerPort; portSource = 'SERVER_PORT'; }

  const host = (env.HOST === undefined || env.HOST === '') ? '0.0.0.0' : env.HOST.trim();
  if (/\s/.test(host)) errors.push('HOST');

  const base = parsePublicBaseUrl(env.PUBLIC_BASE_URL, isProduction, port, errors);
  const databaseUrl = parseDatabaseUrl(env.DATABASE_URL, isProduction, errors);
  const encryptionKey = parseEncryptionKey(env.APP_ENCRYPTION_KEY, errors);
  const setupToken = parseOptionalToken(env.SETUP_TOKEN, 'SETUP_TOKEN', errors);
  const recoveryToken = parseOptionalToken(env.RECOVERY_TOKEN, 'RECOVERY_TOKEN', errors);
  const databaseAuthToken = (env.LIBSQL_AUTH_TOKEN === undefined || env.LIBSQL_AUTH_TOKEN === '')
    ? undefined : env.LIBSQL_AUTH_TOKEN;
  // Phase 2 data-plane settings. XRAY_ENABLED=false disables binary
  // acquisition entirely (control plane still starts, data plane reports
  // unavailable). XRAY_BIN_PATH points at an owner-provisioned binary;
  // XRAY_BIN_DIR is where a downloaded binary and temp configs live
  // (default: a tmp dir — never assume the repo dir is writable). The
  // transports list chooses which inbounds the generated config enables.
  const xrayEnabled = parseBoolean(env.XRAY_ENABLED, 'XRAY_ENABLED', true, errors);
  const xrayBinPath = parseAbsolutePath(env.XRAY_BIN_PATH, 'XRAY_BIN_PATH', errors);
  const xrayBinDir = parseAbsolutePath(env.XRAY_BIN_DIR, 'XRAY_BIN_DIR', errors)
    || path.join(os.tmpdir(), 'edgeharbor-xray');
  const xrayTransports = parseTransports(env.XRAY_TRANSPORTS, errors);
  const statsPollIntervalMs = parsePollInterval(env.STATS_POLL_INTERVAL_MS, errors);

  if (errors.length) {
    const unique = [...new Set(errors)];
    throw new Error(`Invalid configuration: ${unique.join(', ')}`);
  }
  return {
    nodeEnv,
    isProduction,
    port,
    portSource,
    host,
    publicBaseUrl: base.url,
    publicBaseUrlWarned: base.warned,
    isHttps: base.url.startsWith('https://'),
    databaseUrl,
    databaseAuthToken,
    encryptionKey,
    setupToken,
    recoveryToken,
    xrayEnabled,
    xrayBinPath,
    xrayBinDir,
    xrayTransports,
    statsPollIntervalMs,
  };
}

// Purpose-derived HMAC key: the raw encryption key never leaves this module
// as a value, and rate-limit/CSRF derivations cannot be confused with each other.
function deriveKey(encryptionKey, purpose) {
  return crypto.createHmac('sha256', encryptionKey).update(purpose).digest();
}

module.exports = { loadConfig, deriveKey, DEFAULT_PORT, MIN_TOKEN_LENGTH };
