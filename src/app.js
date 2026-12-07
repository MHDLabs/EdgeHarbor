'use strict';
// HTTP surface, Phase 1 + Phase 2 data-plane ingress. No subscription,
// portal, or admin-UI routes exist yet: unknown paths return 404. Node
// never parses VLESS, never terminates VLESS, and never inspects proxied
// payloads: /ws upgrades and /xhttp requests are byte-stream-proxied to
// the loopback Xray inbounds, with piping/backpressure only.
const http = require('node:http');
const net = require('node:net');
const { URLSearchParams } = require('node:url');
const {
  hashPassword, verifyPassword, randomToken, hashToken, secretsEqual,
} = require('./auth');
const { issuePreAuthToken, verifyPreAuthToken, issueSessionCsrfToken, verifySessionCsrfToken } = require('./csrf');
const { keyHashFor, checkRateLimit, recordFailure, recordSuccess } = require('./rate-limit');
const { getXrayStatus: resolveXrayStatus } = require('./xray-status');
const { log } = require('./logger');

const BODY_LIMIT_BYTES = 64 * 1024;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 12;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookieName(config) {
  return config.isProduction ? '__Host-edgeharbor-session' : 'edgeharbor-session';
}

function sessionCookieHeader(config, token, maxAgeSeconds) {
  const parts = [`${sessionCookieName(config)}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (config.isProduction) parts.push('Secure');
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join('; ');
}

function clearSessionCookieHeader(config) {
  const parts = [`${sessionCookieName(config)}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT'];
  if (config.isProduction) parts.push('Secure');
  return parts.join('; ');
}

function peerAddress(req) {
  const addr = req.socket.remoteAddress || '';
  return addr.startsWith('::ffff:') ? addr.slice(7) : addr;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT_BYTES) { tooBig = true; return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) { const e = new Error('body too large'); e.code = 'BODY_TOO_LARGE'; reject(e); return; }
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function parseFields(req, rawBody) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (rawBody === '') return { fields: {}, isJson: false };
  if (type === 'application/json') {
    try { return { fields: JSON.parse(rawBody), isJson: true }; }
    catch { const e = new Error('invalid json'); e.code = 'BAD_BODY'; throw e; }
  }
  if (type === 'application/x-www-form-urlencoded') {
    const fields = {};
    for (const [k, v] of new URLSearchParams(rawBody)) fields[k] = v;
    return { fields, isJson: false };
  }
  const e = new Error('unsupported content type'); e.code = 'BAD_BODY'; throw e;
}

function createApp({ config, db, migrationsApplied, dataPlane }) {
  let shuttingDown = false;

  // Data-plane status, read fresh on every proxied request so a stopped
  // Xray is refused immediately instead of hanging a socket.
  function dataPlaneStatus() {
    if (!dataPlane || typeof dataPlane.getStatus !== 'function') return null;
    try { return dataPlane.getStatus(); } catch { return null; }
  }

  // --- WebSocket ingress: raw upgrade proxy to the loopback Xray WS
  // inbound. Node forwards the client's upgrade bytes verbatim (minus
  // hop-by-hop headers) and then pipes both sockets; it never parses
  // WebSocket frames or VLESS. No idle timeout is applied to upgrade
  // sockets: long-lived WS connections must not be killed by the 30s
  // control-plane request timeout.
  const UPGRADE_HOP_BY_HOP = new Set([
    'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'proxy-authorization',
  ]);

  function refuseUpgrade(socket, statusCode, text) {
    try {
      socket.write(`HTTP/1.1 ${statusCode} ${statusCode === 404 ? 'Not Found' : 'Service Unavailable'}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\nConnection: close\r\n\r\n${text}`);
    } catch { /* ignore */ }
    socket.destroy();
  }

  function handleUpgrade(req, socket, head) {
    let pathname;
    try { pathname = new URL(req.url || '/', 'http://localhost').pathname; }
    catch { refuseUpgrade(socket, 400, 'bad request'); return; }
    if (pathname !== '/ws') { refuseUpgrade(socket, 404, 'not found'); return; }
    if (req.method !== 'GET') { refuseUpgrade(socket, 400, 'bad request'); return; }
    const status = dataPlaneStatus();
    if (!status) { refuseUpgrade(socket, 404, 'not found'); return; }
    if (!Array.isArray(status.transports) || !status.transports.includes('ws')) {
      refuseUpgrade(socket, 404, 'not found');
      return;
    }
    if (!status.available) { refuseUpgrade(socket, 503, 'data plane unavailable'); return; }
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    const raw = req.rawHeaders || [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const name = String(raw[i]);
      const value = String(raw[i + 1]);
      if (UPGRADE_HOP_BY_HOP.has(name.toLowerCase())) continue;
      if (/[\r\n]/.test(name) || /[\r\n]/.test(value)) { refuseUpgrade(socket, 400, 'bad request'); return; }
      lines.push(`${name}: ${value}`);
    }
    const requestBytes = `${lines.join('\r\n')}\r\n\r\n`;
    const upstream = net.connect(status.wsPort, '127.0.0.1');
    upstream.setTimeout(0);
    socket.setTimeout(0);
    const destroyBoth = () => {
      try { upstream.destroy(); } catch { /* ignore */ }
      try { socket.destroy(); } catch { /* ignore */ }
    };
    upstream.once('error', () => {
      // Upstream loopback connect failed after the status check raced us:
      // refuse explicitly instead of hanging the client socket.
      if (!socket.destroyed) refuseUpgrade(socket, 503, 'data plane unavailable');
    });
    upstream.once('connect', () => {
      upstream.write(requestBytes);
      if (head && head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    socket.once('error', destroyBoth);
    upstream.once('error', destroyBoth);
    socket.once('close', destroyBoth);
    upstream.once('close', destroyBoth);
  }

  // --- XHTTP ingress: streaming HTTP proxy to the loopback Xray XHTTP
  // inbound. Method, path, query, headers, and both bodies are forwarded
  // with piping only — bodies are never buffered whole, never inspected,
  // and never logged. The only cap is a 30s wait for upstream response
  // headers; a slow body is not cut off by an application idle timeout.
  // Client abort destroys the upstream request; an upstream error before
  // headers becomes 502, never a faked success body.
  const HTTP_HOP_BY_HOP = new Set([
    'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer',
    'transfer-encoding', 'proxy-authorization', 'upgrade',
  ]);
  const XHTTP_HEADER_TIMEOUT_MS = 30000;

  function handleXhttp(req, res) {
    const status = dataPlaneStatus();
    if (!status) { sendText(res, 404, 'not found'); return; }
    if (!Array.isArray(status.transports) || !status.transports.includes('xhttp')) {
      sendText(res, 404, 'not found');
      return;
    }
    if (!status.available) { sendText(res, 502, 'bad gateway'); return; }
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (HTTP_HOP_BY_HOP.has(name.toLowerCase())) continue;
      headers[name] = value;
    }
    const proxyReq = http.request({
      host: '127.0.0.1',
      port: status.xhttpPort,
      method: req.method,
      path: req.url,
      headers,
      agent: false,
    });
    let headerTimer = setTimeout(() => {
      proxyReq.destroy(new Error('upstream header timeout'));
    }, XHTTP_HEADER_TIMEOUT_MS);
    if (headerTimer.unref) headerTimer.unref();
    proxyReq.once('response', (proxyRes) => {
      clearTimeout(headerTimer);
      const resHeaders = {};
      for (const [name, value] of Object.entries(proxyRes.headers)) {
        if (HTTP_HOP_BY_HOP.has(name.toLowerCase())) continue;
        resHeaders[name] = value;
      }
      setSecureHeaders(res);
      res.writeHead(proxyRes.statusCode, resHeaders);
      proxyRes.pipe(res);
      proxyRes.once('error', () => { try { res.destroy(); } catch { /* ignore */ } });
      res.once('close', () => { if (!proxyRes.complete) { try { proxyRes.destroy(); } catch { /* ignore */ } } });
    });
    proxyReq.once('error', () => {
      clearTimeout(headerTimer);
      if (!res.headersSent) {
        try { sendText(res, 502, 'bad gateway'); } catch { /* socket gone */ }
      } else {
        try { res.destroy(); } catch { /* ignore */ }
      }
    });
    req.once('close', () => { if (!req.complete) { try { proxyReq.destroy(); } catch { /* ignore */ } } });
    req.once('error', () => { try { proxyReq.destroy(); } catch { /* ignore */ } });
    req.pipe(proxyReq);
  }

  function setSecureHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; style-src 'unsafe-inline'");
    if (config.isHttps) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Cache-Control', 'no-store');
  }

  function send(res, status, contentType, body, extraHeaders) {
    setSecureHeaders(res);
    if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
    res.writeHead(status, { 'content-type': contentType });
    res.end(body);
  }
  function sendText(res, status, body, extra) { send(res, status, 'text/plain; charset=utf-8', body, extra); }
  function sendJson(res, status, obj, extra) { send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj), extra); }
  function sendHtml(res, status, html, extra) { send(res, status, 'text/html; charset=utf-8', html, extra); }

  function page(title, bodyHtml) {
    return '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + `<title>${escapeHtml(title)}</title>`
      + '<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:2rem auto;padding:0 1rem}label{display:block;margin:.75rem 0 .25rem}input{width:100%;padding:.5rem}button{margin-top:1rem;padding:.5rem 1rem}.error{color:#b00020}</style>'
      + `</head><body><h1>${escapeHtml(title)}</h1>${bodyHtml}</body></html>`;
  }

  function formPage(title, action, csrfToken, fieldsHtml, error, submitLabel) {
    const err = error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : '';
    return page(title, `${err}<form method="post" action="${escapeHtml(action)}">`
      + `<input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">`
      + fieldsHtml
      + `<button type="submit">${escapeHtml(submitLabel)}</button></form>`);
  }

  async function adminExists() {
    const r = await db.execute('SELECT id FROM administrator WHERE id = 1');
    return r.rows.length > 0;
  }

  async function getSession(req) {
    const token = parseCookies(req)[sessionCookieName(config)];
    if (!token) return null;
    const r = await db.execute(
      'SELECT id, token_hash, csrf_token_hash, expires_at, idle_expires_at, revoked_at FROM admin_sessions WHERE token_hash = ?',
      [hashToken(token)]);
    const row = r.rows[0];
    if (!row) return null;
    const now = Date.now();
    if (row.revoked_at !== null || now > Number(row.expires_at) || now > Number(row.idle_expires_at)) return null;
    // No idle extension here: extending before CSRF verification would let
    // a request without a valid CSRF token keep a session alive. Later
    // authenticated routes extend idle time only after auth + CSRF pass.
    return { id: row.id, csrfTokenHash: row.csrf_token_hash };
  }

  async function handleHealthz(_req, res) { sendText(res, 200, 'ok'); }

  async function handleReadyz(_req, res) {
    try {
      if (!migrationsApplied) throw new Error('migrations not applied');
      await db.ping();
      sendJson(res, 200, { status: 'ready' });
    } catch {
      // shortcut: one SELECT 1 per readiness probe. Upgrade if probe volume
      // grows: cache the last successful ping briefly instead of pinging.
      sendJson(res, 503, { status: 'not-ready' });
    }
  }

  async function handleGetSetup(_req, res) {
    if (!config.setupToken || await adminExists()) { sendText(res, 404, 'not found'); return; }
    const csrfToken = issuePreAuthToken(config.encryptionKey, 'setup');
    sendHtml(res, 200, formPage('راه‌اندازی مدیر', '/setup', csrfToken,
      '<label for="setupToken">توکن راه‌اندازی</label><input id="setupToken" name="setupToken" type="password" autocomplete="off" required>'
      + '<label for="password">گذرواژه (دست‌کم ۱۲ نویسه)</label><input id="password" name="password" type="password" autocomplete="new-password" required>'
      + '<label for="confirmPassword">تکرار گذرواژه</label><input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" required>',
      null, 'ایجاد مدیر'));
  }

  async function handlePostSetup(req, res) {
    const generic = 'راه‌اندازی انجام نشد. توکن راه‌اندازی و شرایط گذرواژه را بررسی کنید.';
    let fields = {};
    let isJson = false;
    try { ({ fields, isJson } = parseFields(req, await readBody(req))); }
    catch (e) { sendText(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, 'bad request'); return; }
    const fail = (status, message) => {
      if (isJson) sendJson(res, status, { ok: false, error: 'setup failed' });
      else {
        const csrfToken = issuePreAuthToken(config.encryptionKey, 'setup');
        sendHtml(res, status, formPage('راه‌اندازی مدیر', '/setup', csrfToken,
          '<label for="setupToken">توکن راه‌اندازی</label><input id="setupToken" name="setupToken" type="password" autocomplete="off" required>'
          + '<label for="password">گذرواژه (دست‌کم ۱۲ نویسه)</label><input id="password" name="password" type="password" autocomplete="new-password" required>'
          + '<label for="confirmPassword">تکرار گذرواژه</label><input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" required>',
          message, 'ایجاد مدیر'));
      }
    };
    if (!verifyPreAuthToken(config.encryptionKey, 'setup', fields.csrf_token)) { fail(403, generic); return; }
    if (!config.setupToken || await adminExists()) { sendText(res, 404, 'not found'); return; }
    const scope = 'setup';
    const keyHash = keyHashFor(config.encryptionKey, scope, peerAddress(req));
    const check = await checkRateLimit(db, scope, keyHash);
    if (!check.allowed) { fail(429, generic); return; }
    const password = typeof fields.password === 'string' ? fields.password : '';
    const confirm = typeof fields.confirmPassword === 'string' ? fields.confirmPassword : '';
    if (!secretsEqual(typeof fields.setupToken === 'string' ? fields.setupToken : '', config.setupToken)) {
      await recordFailure(db, scope, keyHash);
      fail(401, generic);
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH || password !== confirm) { fail(400, generic); return; }
    const now = Date.now();
    const passwordHash = await hashPassword(password);
    await db.transaction(async (tx) => {
      await tx.execute('INSERT INTO administrator (id, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?)', [passwordHash, now, now]);
    });
    await recordSuccess(db, scope, keyHash);
    log('info', 'admin created via setup');
    if (isJson) sendJson(res, 200, { ok: true });
    else sendHtml(res, 200, page('راه‌اندازی کامل شد', '<p>مدیر ایجاد شد. توکن راه‌اندازی را از متغیرهای محیطی حذف کنید.</p>'));
  }

  async function handleGetLogin(_req, res) {
    if (!(await adminExists())) { sendText(res, 404, 'not found'); return; }
    const csrfToken = issuePreAuthToken(config.encryptionKey, 'login');
    sendHtml(res, 200, formPage('ورود مدیر', '/login', csrfToken,
      '<label for="password">گذرواژه</label><input id="password" name="password" type="password" autocomplete="current-password" required>',
      null, 'ورود'));
  }

  async function handlePostLogin(req, res) {
    const generic = 'ورود انجام نشد. گذرواژه را بررسی کنید.';
    let fields = {};
    let isJson = false;
    try { ({ fields, isJson } = parseFields(req, await readBody(req))); }
    catch (e) { sendText(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, 'bad request'); return; }
    const fail = (status) => {
      if (isJson) sendJson(res, status, { ok: false, error: 'login failed' });
      else {
        const csrfToken = issuePreAuthToken(config.encryptionKey, 'login');
        sendHtml(res, status, formPage('ورود مدیر', '/login', csrfToken,
          '<label for="password">گذرواژه</label><input id="password" name="password" type="password" autocomplete="current-password" required>',
          generic, 'ورود'));
      }
    };
    if (!verifyPreAuthToken(config.encryptionKey, 'login', fields.csrf_token)) { fail(403); return; }
    if (!(await adminExists())) { sendText(res, 404, 'not found'); return; }
    const ipKey = keyHashFor(config.encryptionKey, 'login', peerAddress(req));
    const idKey = keyHashFor(config.encryptionKey, 'login-identity', 'administrator');
    const ipCheck = await checkRateLimit(db, 'login', ipKey);
    const idCheck = await checkRateLimit(db, 'login-identity', idKey);
    if (!ipCheck.allowed || !idCheck.allowed) { fail(429); return; }
    const adminRow = await db.execute('SELECT password_hash FROM administrator WHERE id = 1');
    const stored = adminRow.rows[0] ? adminRow.rows[0].password_hash : null;
    let ok = false;
    try {
      ok = await verifyPassword(typeof fields.password === 'string' ? fields.password : '', stored);
    } catch (e) {
      if (e.code === 'VERIFY_BUSY') { sendText(res, 503, 'busy'); return; }
      throw e;
    }
    if (!ok) {
      await recordFailure(db, 'login', ipKey);
      await recordFailure(db, 'login-identity', idKey);
      fail(401);
      return;
    }
    await recordSuccess(db, 'login', ipKey);
    await recordSuccess(db, 'login-identity', idKey);
    const sessionToken = randomToken(32);
    const csrf = issueSessionCsrfToken();
    const now = Date.now();
    await db.execute(
      'INSERT INTO admin_sessions (token_hash, csrf_token_hash, created_at, expires_at, last_seen_at, idle_expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)',
      [hashToken(sessionToken), csrf.tokenHash, now, now + SESSION_ABSOLUTE_MS, now, now + SESSION_IDLE_MS]);
    log('info', 'admin signed in');
    const cookie = sessionCookieHeader(config, sessionToken, SESSION_ABSOLUTE_MS / 1000);
    if (isJson) sendJson(res, 200, { ok: true, csrfToken: csrf.token }, { 'set-cookie': cookie });
    else {
      sendHtml(res, 200, page('وارد شدید',
        '<p>نشست مدیر ایجاد شد.</p>'
        + `<form method="post" action="/logout"><input type="hidden" name="csrf_token" value="${escapeHtml(csrf.token)}"><button type="submit">خروج</button></form>`),
      { 'set-cookie': cookie });
    }
  }

  async function handlePostLogout(req, res) {
    let fields = {};
    let isJson = false;
    try { ({ fields, isJson } = parseFields(req, await readBody(req))); }
    catch (e) { sendText(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, 'bad request'); return; }
    const session = await getSession(req);
    const presented = req.headers['x-csrf-token'] || fields.csrf_token;
    if (!session || !verifySessionCsrfToken(presented, session.csrfTokenHash)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }
    await db.execute('UPDATE admin_sessions SET revoked_at = ? WHERE id = ?', [Date.now(), session.id]);
    log('info', 'admin signed out');
    const clear = clearSessionCookieHeader(config);
    if (isJson) sendJson(res, 200, { ok: true }, { 'set-cookie': clear });
    else sendHtml(res, 200, page('خارج شدید', '<p>نشست بسته شد.</p>'), { 'set-cookie': clear });
  }

  async function handleGetRecovery(_req, res) {
    if (!config.recoveryToken || !(await adminExists())) { sendText(res, 404, 'not found'); return; }
    const csrfToken = issuePreAuthToken(config.encryptionKey, 'recovery');
    sendHtml(res, 200, formPage('بازیابی گذرواژه مدیر', '/setup-recovery', csrfToken,
      '<label for="recoveryToken">توکن بازیابی</label><input id="recoveryToken" name="recoveryToken" type="password" autocomplete="off" required>'
      + '<label for="password">گذرواژه جدید (دست‌کم ۱۲ نویسه)</label><input id="password" name="password" type="password" autocomplete="new-password" required>'
      + '<label for="confirmPassword">تکرار گذرواژه جدید</label><input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" required>',
      null, 'تنظیم گذرواژه جدید'));
  }

  async function handlePostRecovery(req, res) {
    const generic = 'بازیابی انجام نشد. توکن بازیابی و شرایط گذرواژه را بررسی کنید.';
    let fields = {};
    let isJson = false;
    try { ({ fields, isJson } = parseFields(req, await readBody(req))); }
    catch (e) { sendText(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, 'bad request'); return; }
    const fail = (status) => {
      if (isJson) sendJson(res, status, { ok: false, error: 'recovery failed' });
      else {
        const csrfToken = issuePreAuthToken(config.encryptionKey, 'recovery');
        sendHtml(res, status, formPage('بازیابی گذرواژه مدیر', '/setup-recovery', csrfToken,
          '<label for="recoveryToken">توکن بازیابی</label><input id="recoveryToken" name="recoveryToken" type="password" autocomplete="off" required>'
          + '<label for="password">گذرواژه جدید (دست‌کم ۱۲ نویسه)</label><input id="password" name="password" type="password" autocomplete="new-password" required>'
          + '<label for="confirmPassword">تکرار گذرواژه جدید</label><input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" required>',
          generic, 'تنظیم گذرواژه جدید'));
      }
    };
    if (!verifyPreAuthToken(config.encryptionKey, 'recovery', fields.csrf_token)) { fail(403); return; }
    if (!config.recoveryToken || !(await adminExists())) { sendText(res, 404, 'not found'); return; }
    const scope = 'recovery';
    const keyHash = keyHashFor(config.encryptionKey, scope, peerAddress(req));
    const check = await checkRateLimit(db, scope, keyHash);
    if (!check.allowed) { fail(429); return; }
    const password = typeof fields.password === 'string' ? fields.password : '';
    const confirm = typeof fields.confirmPassword === 'string' ? fields.confirmPassword : '';
    if (!secretsEqual(typeof fields.recoveryToken === 'string' ? fields.recoveryToken : '', config.recoveryToken)) {
      await recordFailure(db, scope, keyHash);
      fail(401);
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH || password !== confirm) { fail(400); return; }
    const now = Date.now();
    const passwordHash = await hashPassword(password);
    await db.transaction(async (tx) => {
      await tx.execute('UPDATE administrator SET password_hash = ?, updated_at = ? WHERE id = 1', [passwordHash, now]);
      await tx.execute('UPDATE admin_sessions SET revoked_at = ? WHERE revoked_at IS NULL', [now]);
    });
    await recordSuccess(db, scope, keyHash);
    log('info', 'admin password recovered; all sessions revoked');
    if (isJson) sendJson(res, 200, { ok: true });
    else sendHtml(res, 200, page('بازیابی کامل شد', '<p>گذرواژه جدید تنظیم و همهٔ نشست‌ها بسته شدند. توکن بازیابی را از متغیرهای محیطی حذف کنید.</p>'));
  }

  const routes = {
    '/healthz': { GET: handleHealthz },
    '/readyz': { GET: handleReadyz },
    '/setup': { GET: handleGetSetup, POST: handlePostSetup },
    '/login': { GET: handleGetLogin, POST: handlePostLogin },
    '/logout': { POST: handlePostLogout },
    '/setup-recovery': { GET: handleGetRecovery, POST: handlePostRecovery },
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (shuttingDown) { sendText(res, 503, 'shutting down'); return; }
      let pathname;
      try { pathname = new URL(req.url || '/', 'http://localhost').pathname; }
      catch { sendText(res, 400, 'bad request'); return; }
      // XHTTP is proxied, never buffered: it bypasses the route table and
      // the control-plane body reader entirely.
      if (pathname === '/xhttp' || pathname.startsWith('/xhttp/')) {
        handleXhttp(req, res);
        return;
      }
      const route = routes[pathname];
      if (!route) { sendText(res, 404, 'not found'); return; }
      const handler = route[req.method];
      if (!handler) {
        send(res, 405, 'text/plain; charset=utf-8', 'method not allowed', { allow: Object.keys(route).join(', ') });
        return;
      }
      await handler(req, res);
    } catch (err) {
      if (!res.headersSent) {
        log('error', 'request failed', { error: err.message });
        sendText(res, 500, 'internal error');
      } else {
        try { res.end(); } catch { /* socket already gone */ }
      }
    }
  });

  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  // Upgrade (WebSocket) requests go through the data-plane proxy when a
  // data plane is attached; without one they are refused, never upgraded.
  server.on('upgrade', handleUpgrade);

  function close() {
    shuttingDown = true;
    const stopPlane = (async () => {
      if (dataPlane && typeof dataPlane.stop === 'function') {
        try {
          await Promise.race([
            dataPlane.stop(),
            new Promise((resolve) => setTimeout(resolve, 8000)),
          ]);
        } catch { /* shutdown must not hang on the data plane */ }
      }
    })();
    return stopPlane.then(() => new Promise((resolve) => {
      server.close(() => { db.close(); resolve(); });
      // Bounded wait: destroy lingering sockets after 5s so shutdown cannot hang.
      setTimeout(() => {
        try { server.closeAllConnections(); } catch { /* already closed */ }
        db.close();
        resolve();
      }, 5000).unref();
    }));
  }

  return {
    server, close, config,
    getXrayStatus: () => resolveXrayStatus(dataPlane ? dataPlane.getStatus : undefined),
  };
}

module.exports = {
  createApp, escapeHtml, parseCookies, sessionCookieName, sessionCookieHeader,
  BODY_LIMIT_BYTES, SESSION_IDLE_MS, SESSION_ABSOLUTE_MS, MIN_PASSWORD_LENGTH,
};
