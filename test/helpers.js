'use strict';
// Shared test helpers: real temp libSQL file database + real ephemeral HTTP
// server. No mocks of the app itself.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { applyMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');

function testEnv(overrides = {}) {
  const env = {
    NODE_ENV: 'development',
    PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
    DATABASE_URL: '',
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    SETUP_TOKEN: 'test-setup-token-123456',
  };
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined) env[k] = v;
  }
  return env;
}

async function startTestApp(envOverrides = {}, appOptions = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-test-'));
  const dbFile = path.join(dir, 'test.db');
  const env = testEnv({ DATABASE_URL: `file:${dbFile}`, ...envOverrides });
  const config = loadConfig(env);
  const db = createDatabase({ databaseUrl: config.databaseUrl, authToken: config.databaseAuthToken });
  await applyMigrations(db);
  const app = createApp({ config, db, migrationsApplied: true, ...appOptions });
  const { server, close } = app;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  let cookieJar = '';
  async function request(pathname, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (cookieJar) headers.cookie = cookieJar;
    const res = await fetch(baseUrl + pathname, { ...options, headers, redirect: 'manual' });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookieJar = setCookie.split(';')[0];
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, setCookie, cookieJar };
  }
  return {
    dir, dbFile, config, db, server, baseUrl, request, getXrayStatus: app.getXrayStatus,
    get cookieJar() { return cookieJar; },
    setCookieJar(v) { cookieJar = v; },
    async close(keepDir = false) {
      await close();
      if (!keepDir) fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function freePort() {
  const net = require('node:net');
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

module.exports = { testEnv, startTestApp, freePort };
