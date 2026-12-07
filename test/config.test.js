'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadConfig } = require('../src/config');

function base(overrides = {}) {
  return {
    NODE_ENV: 'production',
    PUBLIC_BASE_URL: 'https://example.com',
    DATABASE_URL: 'libsql://db.example.com',
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    ...overrides,
  };
}

test('PORT takes precedence over SERVER_PORT; default is 3000', () => {
  assert.equal(loadConfig(base({ PORT: '4001', SERVER_PORT: '4002' })).port, 4001);
  assert.equal(loadConfig(base({ PORT: '4001', SERVER_PORT: '4002' })).portSource, 'PORT');
  assert.equal(loadConfig(base({ SERVER_PORT: '4002' })).port, 4002);
  assert.equal(loadConfig(base({ SERVER_PORT: '4002' })).portSource, 'SERVER_PORT');
  const d = loadConfig(base({}));
  assert.equal(d.port, 3000);
  assert.equal(d.portSource, 'default');
});

test('invalid PORT fails fast and does not fall back to SERVER_PORT', () => {
  assert.throws(() => loadConfig(base({ PORT: 'abc', SERVER_PORT: '4002' })), /PORT/);
  assert.throws(() => loadConfig(base({ PORT: '0' })), /PORT/);
  assert.throws(() => loadConfig(base({ PORT: '70000' })), /PORT/);
});

test('error names the bad variable only, never its value', () => {
  assert.throws(
    () => loadConfig(base({ PORT: 'not-a-port-SECRETVALUE' })),
    (e) => e.message.includes('PORT') && !e.message.includes('SECRETVALUE'));
});

test('PUBLIC_BASE_URL: production requires https origin, no path/query/credentials', () => {
  assert.equal(loadConfig(base({ PUBLIC_BASE_URL: 'https://example.com/' })).publicBaseUrl, 'https://example.com');
  assert.throws(() => loadConfig(base({ PUBLIC_BASE_URL: 'http://example.com' })), /PUBLIC_BASE_URL/);
  assert.throws(() => loadConfig(base({ PUBLIC_BASE_URL: '' })), /PUBLIC_BASE_URL/);
  assert.throws(() => loadConfig(base({ PUBLIC_BASE_URL: 'https://example.com/app' })), /PUBLIC_BASE_URL/);
  assert.throws(() => loadConfig(base({ PUBLIC_BASE_URL: 'https://user:pass@example.com' })), /PUBLIC_BASE_URL/);
  assert.throws(() => loadConfig(base({ PUBLIC_BASE_URL: 'https://example.com/?x=1' })), /PUBLIC_BASE_URL/);
});

test('PUBLIC_BASE_URL in development defaults to loopback with a warning flag', () => {
  const c = loadConfig(base({ NODE_ENV: 'development', PUBLIC_BASE_URL: '' }));
  assert.equal(c.publicBaseUrlWarned, true);
  assert.match(c.publicBaseUrl, /^http:\/\/127\.0\.0\.1:/);
});

test('DATABASE_URL: production requires remote libsql/https; file: is dev-only', () => {
  assert.throws(() => loadConfig(base({ DATABASE_URL: 'file:/tmp/x.db' })), /DATABASE_URL/);
  assert.throws(() => loadConfig(base({ DATABASE_URL: 'http://db.example.com' })), /DATABASE_URL/);
  assert.equal(loadConfig(base({ DATABASE_URL: 'https://db.example.com' })).databaseUrl, 'https://db.example.com');
  const dev = loadConfig(base({ NODE_ENV: 'development', DATABASE_URL: 'file:/tmp/x.db' }));
  assert.equal(dev.databaseUrl, 'file:/tmp/x.db');
  assert.throws(() => loadConfig(base({ NODE_ENV: 'development', DATABASE_URL: 'postgres://x' })), /DATABASE_URL/);
});

test('APP_ENCRYPTION_KEY accepts base64 and hex, rejects wrong lengths', () => {
  const key = crypto.randomBytes(32);
  assert.equal(loadConfig(base({ APP_ENCRYPTION_KEY: key.toString('base64') })).encryptionKey.length, 32);
  assert.equal(loadConfig(base({ APP_ENCRYPTION_KEY: key.toString('hex') })).encryptionKey.length, 32);
  assert.throws(() => loadConfig(base({ APP_ENCRYPTION_KEY: 'short' })), /APP_ENCRYPTION_KEY/);
  assert.throws(() => loadConfig(base({ APP_ENCRYPTION_KEY: crypto.randomBytes(16).toString('base64') })), /APP_ENCRYPTION_KEY/);
  assert.throws(() => loadConfig(base({ APP_ENCRYPTION_KEY: '' })), /APP_ENCRYPTION_KEY/);
});

test('NODE_ENV must be production or development; unset defaults to production', () => {
  assert.throws(() => loadConfig(base({ NODE_ENV: 'staging' })), /NODE_ENV/);
  assert.equal(loadConfig(base({ NODE_ENV: '' })).nodeEnv, 'production');
  assert.equal(loadConfig(base({ NODE_ENV: 'development' })).isProduction, false);
});

test('SETUP_TOKEN and RECOVERY_TOKEN below minimum length are rejected', () => {
  assert.throws(() => loadConfig(base({ SETUP_TOKEN: 'short' })), /SETUP_TOKEN/);
  assert.throws(() => loadConfig(base({ RECOVERY_TOKEN: 'short' })), /RECOVERY_TOKEN/);
  assert.equal(loadConfig(base({ SETUP_TOKEN: 'a'.repeat(16) })).setupToken, 'a'.repeat(16));
});

test('STATS_POLL_INTERVAL_MS: default 10s; 1s..300s accepted; other values fail fast by name', () => {
  assert.equal(loadConfig(base({})).statsPollIntervalMs, 10000);
  assert.equal(loadConfig(base({ STATS_POLL_INTERVAL_MS: '1000' })).statsPollIntervalMs, 1000);
  assert.equal(loadConfig(base({ STATS_POLL_INTERVAL_MS: '300000' })).statsPollIntervalMs, 300000);
  assert.throws(() => loadConfig(base({ STATS_POLL_INTERVAL_MS: '999' })), /STATS_POLL_INTERVAL_MS/);
  assert.throws(() => loadConfig(base({ STATS_POLL_INTERVAL_MS: '300001' })), /STATS_POLL_INTERVAL_MS/);
  assert.throws(() => loadConfig(base({ STATS_POLL_INTERVAL_MS: 'abc' })), /STATS_POLL_INTERVAL_MS/);
});

test('Xray settings: defaults enabled with both transports; invalid values fail fast by name', () => {
  const d = loadConfig(base({}));
  assert.equal(d.xrayEnabled, true);
  assert.deepEqual(d.xrayTransports, ['ws', 'xhttp']);
  assert.equal(d.xrayBinPath, undefined);
  assert.match(d.xrayBinDir, /edgeharbor-xray$/);
  assert.equal(loadConfig(base({ XRAY_ENABLED: 'false' })).xrayEnabled, false);
  assert.equal(loadConfig(base({ XRAY_ENABLED: 'true' })).xrayEnabled, true);
  assert.throws(() => loadConfig(base({ XRAY_ENABLED: 'yes' })), /XRAY_ENABLED/);
  assert.deepEqual(loadConfig(base({ XRAY_TRANSPORTS: 'ws' })).xrayTransports, ['ws']);
  assert.deepEqual(loadConfig(base({ XRAY_TRANSPORTS: 'xhttp,ws' })).xrayTransports, ['xhttp', 'ws']);
  assert.deepEqual(loadConfig(base({ XRAY_TRANSPORTS: 'ws,ws' })).xrayTransports, ['ws']);
  assert.throws(() => loadConfig(base({ XRAY_TRANSPORTS: 'grpc' })), /XRAY_TRANSPORTS/);
  assert.deepEqual(loadConfig(base({ XRAY_TRANSPORTS: '' })).xrayTransports, ['ws', 'xhttp']);
  assert.equal(loadConfig(base({ XRAY_BIN_PATH: '/opt/xray/xray' })).xrayBinPath, '/opt/xray/xray');
  assert.throws(() => loadConfig(base({ XRAY_BIN_PATH: 'relative/xray' })), /XRAY_BIN_PATH/);
  assert.throws(() => loadConfig(base({ XRAY_BIN_DIR: 'relative/dir' })), /XRAY_BIN_DIR/);
});
