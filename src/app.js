'use strict';
// HTTP surface, Phases 1-5. Node never parses VLESS, never terminates
// VLESS, and never inspects proxied payloads: /ws upgrades and /xhttp
// requests are byte-stream-proxied to the loopback Xray inbounds, with
// piping/backpressure only. Admin UI is server-rendered Persian RTL
// HTML with inline CSS only (no frameworks, fonts, or remote assets).
// Subscription/portal routes are token-protected, read-only, and
// no-store; the admin UI is session + CSRF protected on every POST.
const http = require('node:http');
const net = require('node:net');
const { URLSearchParams } = require('node:url');
const {
  hashPassword, verifyPassword, randomToken, hashToken, secretsEqual,
} = require('./auth');
const { issuePreAuthToken, verifyPreAuthToken, derivedSessionCsrfToken, verifySessionCsrfToken } = require('./csrf');
const { keyHashFor, checkRateLimit, recordFailure, recordSuccess } = require('./rate-limit');
const { getXrayStatus: resolveXrayStatus } = require('./xray-status');
const { insertAudit, AUDIT_ACTIONS } = require('./audit');
const {
  ValidationError, NotFoundError, stateFor, STATE_LABELS_FA, stateReasonFa,
  createSubscriber, getSubscriberById, listSubscribers, subscriberStateCounts, updateSubscriber,
  setSubscriberEnabled, rotateSubscriberUuid, rotateSubscriberToken,
  resetSubscriberUsage, setSubscriberArchived, getSubscriberByToken,
  decryptSubscriberUuid,
} = require('./subscribers');
const {
  listEndpoints, getEndpointById, createEndpoint, updateEndpoint,
  setEndpointEnabled, deleteEndpoint,
} = require('./endpoints');
const { profileEndpoints, generateProfiles } = require('./subscriptions');
const { createBackupFile, parseBackup, restoreBackup } = require('./backup');
const { log } = require('./logger');

const BODY_LIMIT_BYTES = 64 * 1024;
// Restore uploads are admin-only, authenticated + CSRF-protected, and
// carry an encrypted backup whose size grows with the audit history: an
// export larger than this cap could never be restored. 8 MiB bounds the
// upload while leaving room for thousands of records at the planned load.
// shortcut: fixed 8 MiB restore cap, no streaming restore. Upgrade to a
// streaming/chunked restore if backup sizes approach the cap in practice.
const RESTORE_LIMIT_BYTES = 8 * 1024 * 1024;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 12;
const PAGE_SIZE = 20;
const PORTAL_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

let qrcodeModule = null;
let qrcodeTried = false;
function getQrcode() {
  if (qrcodeTried) return qrcodeModule;
  qrcodeTried = true;
  try { qrcodeModule = require('qrcode'); } catch { qrcodeModule = null; }
  return qrcodeModule;
}
async function qrSvg(text) {
  const QRCode = getQrcode();
  if (!QRCode) return null;
  return QRCode.toString(text, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
}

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

function readBodyWithLimit(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { tooBig = true; return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) { const e = new Error('body too large'); e.code = 'BODY_TOO_LARGE'; reject(e); return; }
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function readBody(req) {
  return readBodyWithLimit(req, BODY_LIMIT_BYTES).then((buf) => buf.toString('utf8'));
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

// Minimal strict multipart parser (single file field + text fields only),
// for the backup-restore upload. Rejects missing boundary, multiple
// files, and malformed parts; the size cap is enforced by the caller.
function parseMultipart(bodyBuffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/.exec(contentType || '');
  if (!m) { const e = new Error('missing multipart boundary'); e.code = 'BAD_BODY'; throw e; }
  const boundary = `--${(m[1] || m[2]).trim()}`;
  const text = bodyBuffer.toString('utf8');
  const fields = {};
  let file = null;
  let cursor = text.indexOf(boundary);
  while (cursor !== -1) {
    const after = cursor + boundary.length;
    if (text.startsWith('--', after)) break; // closing delimiter
    const headerEnd = text.indexOf('\r\n\r\n', after);
    if (headerEnd === -1) break;
    const headers = text.slice(after, headerEnd);
    const disp = /Content-Disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/i.exec(headers);
    if (!disp) { cursor = text.indexOf(boundary, headerEnd + 4); continue; }
    const next = text.indexOf(boundary, headerEnd + 4);
    if (next === -1) break;
    let content = text.slice(headerEnd + 4, next);
    if (content.endsWith('\r\n')) content = content.slice(0, -2);
    if (disp[2] !== undefined) {
      if (file) { const e = new Error('multiple files'); e.code = 'BAD_BODY'; throw e; }
      file = { fieldName: disp[1], filename: disp[2], data: Buffer.from(content, 'utf8') };
    } else {
      fields[disp[1]] = content;
    }
    cursor = next;
  }
  return { fields, file };
}

function formatBytes(n) {
  if (n === null || n === undefined) return 'نامشخص';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Number(n);
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
  return `${v >= 100 ? Math.round(v) : (Math.round(v * 10) / 10)} ${units[u]}`;
}

function formatDateFa(ms) {
  if (ms === null || ms === undefined) return 'نامشخص';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
    }).format(new Date(ms));
  } catch { return new Date(ms).toISOString(); }
}

function formatDateTimeLocal(ms) {
  if (ms === null || ms === undefined) return '';
  return new Date(ms).toISOString().slice(0, 16);
}

// Persian message for a service ValidationError; unknown messages fall
// back to a generic Persian error so English internals never leak into
// the UI. The dictionary keys are the exact service messages.
const FA_ERRORS = {
  'name is required': 'نام الزامی است.',
  'name must be 1-100 characters': 'نام باید بین ۱ تا ۱۰۰ نویسه باشد.',
  'name contains control characters': 'نام نویسهٔ کنترلی دارد.',
  'notes must be text': 'یادداشت باید متن باشد.',
  'notes must be at most 1000 characters': 'یادداشت حداکثر ۱۰۰۰ نویسه است.',
  'notes contain control characters': 'یادداشت نویسهٔ کنترلی دارد.',
  'quota must be a non-negative integer or empty': 'سهمیه باید عدد صحیح نامنفی یا خالی باشد.',
  'expiry must be a timestamp or empty': 'تاریخ انقضا معتبر نیست.',
  'enabled must be a boolean': 'وضعیت فعال/غیرفعال معتبر نیست.',
  'invalid subscriber id': 'شناسهٔ مشترک معتبر نیست.',
  'subscriber not found': 'مشترک یافت نشد.',
  'nothing to update': 'چیزی برای به‌روزرسانی نیست.',
  'name must be 1-60 characters': 'نام باید بین ۱ تا ۶۰ نویسه باشد.',
  'host is required': 'میزبان الزامی است.',
  'host is invalid': 'میزبان معتبر نیست.',
  'host must be a hostname or IP without scheme, path, or credentials': 'میزبان باید نام میزبان یا IP باشد؛ بدون scheme، مسیر یا اطلاعات احراز هویت.',
  'host must be a public address, not localhost or a private address': 'میزبان باید آدرس عمومی باشد؛ localhost و آدرس‌های خصوصی پذیرفته نمی‌شوند.',
  'host must be a hostname or IP without a port': 'میزبان نباید درگاه داشته باشد.',
  'host must be a public hostname, not localhost': 'میزبان باید نام میزبان عمومی باشد؛ localhost پذیرفته نمی‌شود.',
  'host is not a valid hostname': 'نام میزبان معتبر نیست.',
  'sni is required when the endpoint host is an IP address': 'هنگامی که میزبان IP است، SNI الزامی است.',
  'sni is invalid': 'SNI معتبر نیست.',
  'sni must be a hostname, not an IP address': 'SNI باید نام میزبان باشد، نه IP.',
  'sni is not a valid hostname': 'SNI نام میزبان معتبری نیست.',
  'host header is invalid': 'Host header معتبر نیست.',
  'host header must be public': 'Host header باید عمومی باشد.',
  'host header is not a valid hostname': 'Host header نام میزبان معتبری نیست.',
  'port must be 443': 'درگاه باید 443 باشد.',
  'tls must be a boolean': 'TLS باید درست/نادرست باشد.',
  'an endpoint with this name already exists': 'نقطهٔ پایانی با این نام از قبل وجود دارد.',
  'an endpoint with this host and port already exists': 'نقطهٔ پایانی با این میزبان و درگاه از قبل وجود دارد.',
  'invalid endpoint id': 'شناسهٔ نقطهٔ پایانی معتبر نیست.',
  'endpoint not found': 'نقطهٔ پایانی یافت نشد.',
};

function faError(err) {
  if (err instanceof ValidationError || err instanceof NotFoundError) {
    return FA_ERRORS[err.message] || 'ورودی نامعتبر است.';
  }
  return 'خطای داخلی رخ داد.';
}

function createApp({
  config, db, migrationsApplied, dataPlane,
  onSubscriberChange = async () => ({ ok: true, skipped: 'no-rebuilder' }),
  ops = {},
}) {
  let shuttingDown = false;
  const getLastRebuild = typeof ops.getLastRebuild === 'function' ? ops.getLastRebuild : () => null;
  const getLastPoll = typeof ops.getLastPoll === 'function' ? ops.getLastPoll : () => null;
  const restartDataPlane = typeof ops.restartDataPlane === 'function' ? ops.restartDataPlane : null;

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
    const reason = statusCode === 404 ? 'Not Found' : statusCode === 400 ? 'Bad Request' : 'Service Unavailable';
    try {
      socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\nConnection: close\r\n\r\n${text}`);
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

  const SHARED_CSS = 'body{font-family:system-ui,sans-serif;max-width:32rem;margin:2rem auto;padding:0 1rem;line-height:1.6}'
    + 'body.wide{max-width:56rem}'
    + 'label{display:block;margin:.75rem 0 .25rem}input,select,textarea{width:100%;padding:.5rem;box-sizing:border-box}'
    + 'input[type="checkbox"]{width:auto;padding:0}'
    + 'button{margin-top:1rem;padding:.5rem 1rem;cursor:pointer}'
    + '.error{color:#b00020}.notice{background:#e8f5e9;border:1px solid #a5d6a7;padding:.75rem}.warn{background:#fff8e1;border:1px solid #ffe082;padding:.75rem}'
    + 'table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:.4rem .6rem;text-align:right;vertical-align:top}'
    + 'nav{display:flex;gap:1rem;flex-wrap:wrap;align-items:center;margin-bottom:1rem;border-bottom:1px solid #ccc;padding-bottom:.5rem}'
    + 'nav form{display:inline}nav button{margin-top:0}'
    + '.card{border:1px solid #ccc;padding:1rem;margin:1rem 0}.badge{display:inline-block;border:1px solid #999;padding:0 .4rem;border-radius:.25rem}'
    + '.table-wrap{overflow-x:auto}.inline-form{display:inline}.inline-form button{margin-top:0;margin-inline-start:.5rem}'
    + 'code{word-break:break-all}.qr svg{width:160px;height:auto;display:block}'
    + ':focus-visible{outline:2px solid #1565c0;outline-offset:2px}';

  function page(title, bodyHtml, opts = {}) {
    return '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + `<title>${escapeHtml(title)}</title>`
      + `<style>${SHARED_CSS}</style>`
      + `</head><body${opts.wide ? ' class="wide"' : ''}><h1>${escapeHtml(title)}</h1>${bodyHtml}</body></html>`;
  }

  function formHtml(action, csrfToken, fieldsHtml, error, submitLabel) {
    const err = error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : '';
    return `${err}<form method="post" action="${escapeHtml(action)}">`
      + `<input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">`
      + fieldsHtml
      + `<button type="submit">${escapeHtml(submitLabel)}</button></form>`;
  }

  function formPage(title, action, csrfToken, fieldsHtml, error, submitLabel) {
    return page(title, formHtml(action, csrfToken, fieldsHtml, error, submitLabel));
  }

  function adminPage(session, title, bodyHtml, reqUrl) {
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const nav = '<nav aria-label="ناوبری مدیر">'
      + '<a href="/admin">داشبورد</a><a href="/admin/subscribers">مشترک‌ها</a>'
      + '<a href="/admin/endpoints">نقاط پایانی</a><a href="/admin/status">وضعیت</a>'
      + '<a href="/admin/events">رویدادها</a><a href="/admin/backup">پشتیبان</a>'
      + '<a href="/admin/password">گذرواژه</a>'
      + `<form method="post" action="/logout"><input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}"><button type="submit">خروج</button></form>`
      + '</nav>';
    return page(title, nav + syncBanner() + noticeBanner(reqUrl) + bodyHtml, { wide: true });
  }

  function syncBanner() {
    const last = getLastRebuild();
    if (last && last.ok === false) {
      return `<p class="warn" role="alert">همگام‌سازی پیکربندی Xray ناموفق است (${escapeHtml(last.error || 'apply-failed')})؛ پیکربندی خوبِ قبلی حفظ شده و وضعیت «ناهمگام» است.</p>`;
    }
    return '';
  }

  const NOTICES = {
    created: 'مشترک ایجاد شد. توکن فقط در صفحهٔ بعد نمایش داده شد؛ آن را در جای امن نگه دارید.',
    updated: 'مشترک به‌روزرسانی شد.',
    disabled: 'مشترک غیرفعال شد.',
    enabled: 'مشترک فعال شد.',
    'uuid-rotated': 'UUID چرخش خورد. اتصال‌های قبلی پس از بازسازی پیکربندی قطع می‌شوند.',
    'token-rotated': 'توکن چرخش خورد؛ لینک‌های قبلی بی‌اعتبار شدند.',
    'usage-reset': 'آمار مصرف صفر شد.',
    archived: 'مشترک بایگانی شد.',
    restored: 'مشترک از بایگانی برگشت.',
    'endpoint-saved': 'نقطهٔ پایانی ذخیره شد.',
    'endpoint-deleted': 'نقطهٔ پایانی حذف شد.',
    'backup-restored': 'پشتیبان بازیابی شد.',
    'password-changed': 'گذرواژه تغییر کرد. دوباره وارد شوید.',
    'xray-restarted': 'بازراه‌اندازی Xray درخواست شد؛ نتیجه در صفحهٔ وضعیت قابل مشاهده است.',
    'sync-failed': 'تغییر در پایگاه‌داده ذخیره شد، اما همگام‌سازی Xray ناموفق بود؛ جزئیات در صفحهٔ وضعیت.',
  };

  function noticeBanner(reqUrl) {
    let params;
    try { params = new URL(reqUrl || '/', 'http://localhost').searchParams; } catch { return ''; }
    const notice = params.get('notice');
    if (!notice || !NOTICES[notice]) return '';
    const extra = params.get('sync') === 'degraded'
      ? ' تغییر در پایگاه‌داده ذخیره شد، اما همگام‌سازی Xray ناموفق بود.'
      : '';
    return `<p class="notice" role="status">${escapeHtml(NOTICES[notice])}${escapeHtml(extra)}</p>`;
  }

  function redirect(res, location) {
    setSecureHeaders(res);
    res.writeHead(303, { location });
    res.end();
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
    // a request without a valid CSRF token keep a session alive. Admin
    // routes extend idle time only after auth (+ CSRF for POSTs) passes.
    return { id: row.id, tokenHash: row.token_hash, csrfTokenHash: row.csrf_token_hash };
  }

  async function extendIdle(session) {
    const now = Date.now();
    try {
      await db.execute(
        'UPDATE admin_sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id = ?',
        [now, now + SESSION_IDLE_MS, session.id]);
    } catch { /* idle extension is best-effort; the request itself is already authorized */ }
  }

  function verifyAdminCsrf(req, fields, session) {
    const presented = req.headers['x-csrf-token'] || fields.csrf_token;
    return verifySessionCsrfToken(presented, session.csrfTokenHash);
  }

  // --- Phase 1 routes (setup/login/logout/recovery/health/readiness) ---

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
    const tokenHash = hashToken(sessionToken);
    // Derived session CSRF token: recomputable from the stored token
    // hash on any authenticated GET, so admin forms never need a
    // plaintext token stored anywhere.
    const csrf = derivedSessionCsrfToken(config.encryptionKey, tokenHash);
    const now = Date.now();
    await db.execute(
      'INSERT INTO admin_sessions (token_hash, csrf_token_hash, created_at, expires_at, last_seen_at, idle_expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)',
      [tokenHash, hashToken(csrf), now, now + SESSION_ABSOLUTE_MS, now, now + SESSION_IDLE_MS]);
    log('info', 'admin signed in');
    const cookie = sessionCookieHeader(config, sessionToken, SESSION_ABSOLUTE_MS / 1000);
    if (isJson) sendJson(res, 200, { ok: true, csrfToken: csrf }, { 'set-cookie': cookie });
    else {
      sendHtml(res, 200, page('وارد شدید',
        '<p>نشست مدیر ایجاد شد.</p>'
        + `<form method="post" action="/logout"><input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}"><button type="submit">خروج</button></form>`),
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
      await insertAudit(tx, {
        actor: 'admin', action: 'admin.password_changed', targetType: 'administrator', targetId: 1,
        summary: 'گذرواژه مدیر از راه بازیابی تنظیم شد؛ همهٔ نشست‌ها بسته شدند.',
      });
    });
    await recordSuccess(db, scope, keyHash);
    log('info', 'admin password recovered; all sessions revoked');
    if (isJson) sendJson(res, 200, { ok: true });
    else sendHtml(res, 200, page('بازیابی کامل شد', '<p>گذرواژه جدید تنظیم و همهٔ نشست‌ها بسته شدند. توکن بازیابی را از متغیرهای محیطی حذف کنید.</p>'));
  }

  // --- Subscription + portal (token-protected, read-only, no-store) ---

  async function checkTokenRateLimit(req, scope) {
    const keyHash = keyHashFor(config.encryptionKey, scope, peerAddress(req));
    const check = await checkRateLimit(db, scope, keyHash);
    return { keyHash, blocked: !check.allowed };
  }

  async function loadProfilesForToken(token) {
    const subscriber = await getSubscriberByToken(db, token);
    if (!subscriber) return { subscriber: null };
    const uuid = await decryptSubscriberUuid(db, config.encryptionKey, subscriber.id);
    const endpoints = profileEndpoints(config.publicBaseUrl, await listEndpoints(db));
    return { subscriber, uuid, endpoints };
  }

  function subscriptionUrls(token) {
    const base = config.publicBaseUrl.replace(/\/$/, '');
    return {
      base64: `${base}/sub/${token}`,
      links: `${base}/sub/${token}/links`,
      clash: `${base}/sub/${token}/clash`,
      singbox: `${base}/sub/${token}/singbox`,
      portal: `${base}/portal/${token}`,
    };
  }

  async function handleSubscription(req, res, segments) {
    if (req.method !== 'GET') {
      send(res, 405, 'text/plain; charset=utf-8', 'method not allowed', { allow: 'GET' });
      return;
    }
    let token;
    try { token = decodeURIComponent(segments[1]); } catch { sendText(res, 404, 'not found'); return; }
    const format = segments[2] || 'base64';
    if (!['base64', 'links', 'clash', 'singbox'].includes(format)) { sendText(res, 404, 'not found'); return; }
    const { keyHash, blocked } = await checkTokenRateLimit(req, 'subscription');
    if (blocked) { sendText(res, 429, 'too many requests'); return; }
    let loaded;
    try {
      loaded = await loadProfilesForToken(token);
    } catch {
      sendText(res, 500, 'generation failed');
      return;
    }
    if (!loaded.subscriber) {
      await recordFailure(db, 'subscription', keyHash);
      sendText(res, 404, 'not found');
      return;
    }
    await recordSuccess(db, 'subscription', keyHash);
    const { subscriber, uuid, endpoints } = loaded;
    if (subscriber.state !== 'active') {
      sendText(res, 403, `اشتراک فعال نیست (${subscriber.state}).`);
      return;
    }
    let profiles;
    try {
      profiles = generateProfiles({
        uuid, displayName: subscriber.name, endpoints, transports: config.xrayTransports,
      });
    } catch {
      sendText(res, 503, 'subscription generation failed: no endpoints or transports available');
      return;
    }
    if (format === 'base64') sendText(res, 200, profiles.base64, { 'content-type': 'text/plain; charset=utf-8' });
    else if (format === 'links') sendText(res, 200, profiles.uris.join('\n'), { 'content-type': 'text/plain; charset=utf-8' });
    else if (format === 'clash') send(res, 200, 'text/yaml; charset=utf-8', profiles.mihomo);
    else send(res, 200, 'application/json; charset=utf-8', profiles.singbox);
  }

  const COPY_SCRIPT = '<script>'
    + 'document.querySelectorAll("[data-copy]").forEach(function(b){b.addEventListener("click",function(){'
    + 'var t=b.getAttribute("data-copy");'
    + 'function done(){var o=b.textContent;b.textContent="کپی شد";setTimeout(function(){b.textContent=o;},1500);}'
    + 'if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done).catch(function(){fallback();});}else{fallback();}'
    + 'function fallback(){var ta=document.createElement("textarea");ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done();}catch(e){}document.body.removeChild(ta);}'
    + '});});</script>';

  async function handlePortal(req, res, segments) {
    if (req.method !== 'GET') {
      send(res, 405, 'text/plain; charset=utf-8', 'method not allowed', { allow: 'GET' });
      return;
    }
    let token;
    try { token = decodeURIComponent(segments[1]); } catch { sendText(res, 404, 'not found'); return; }
    const { keyHash, blocked } = await checkTokenRateLimit(req, 'portal');
    if (blocked) { sendText(res, 429, 'too many requests'); return; }
    let loaded;
    try {
      loaded = await loadProfilesForToken(token);
    } catch {
      sendText(res, 500, 'generation failed');
      return;
    }
    if (!loaded.subscriber) {
      await recordFailure(db, 'portal', keyHash);
      sendText(res, 404, 'not found');
      return;
    }
    await recordSuccess(db, 'portal', keyHash);
    const { subscriber, uuid, endpoints } = loaded;
    const usage = subscriber.usage;
    const used = usage.uploadTotal + usage.downloadTotal;
    const remaining = subscriber.quotaBytes === null ? null : Math.max(0, subscriber.quotaBytes - used);
    let body = `<p>وضعیت: <span class="badge">${escapeHtml(STATE_LABELS_FA[subscriber.state])}</span> — ${escapeHtml(stateReasonFa(subscriber.state))}</p>`
      + `<p>انقضا: ${subscriber.expiresAt === null ? 'بدون انقضا' : escapeHtml(formatDateFa(subscriber.expiresAt))} (UTC)</p>`
      + '<div class="card"><h2>مصرف</h2>'
      + `<p>آپلود: ${escapeHtml(formatBytes(usage.uploadTotal))} — دانلود: ${escapeHtml(formatBytes(usage.downloadTotal))} — مجموع: ${escapeHtml(formatBytes(used))}</p>`
      + `<p>سهمیه: ${subscriber.quotaBytes === null ? 'نامحدود' : escapeHtml(formatBytes(subscriber.quotaBytes))} — باقی‌مانده: ${remaining === null ? 'نامحدود' : escapeHtml(formatBytes(remaining))}</p>`
      + '<p>آمار تقریبی است، با نمونه‌برداری ۱۰ ثانیه‌ای؛ ممکن است مصرف واقعی کمی بیشتر باشد و قطع اتصال‌های موجود فوری نباشد.</p></div>';
    if (subscriber.state === 'active') {
      let profiles;
      try {
        profiles = generateProfiles({
          uuid, displayName: subscriber.name, endpoints, transports: config.xrayTransports,
        });
      } catch {
        sendText(res, 503, 'subscription generation failed: no endpoints or transports available');
        return;
      }
      const urls = subscriptionUrls(token);
      body += '<div class="card"><h2>لینک‌های اشتراک</h2>'
        + `<p>Base64: <code>${escapeHtml(urls.base64)}</code> <button type="button" data-copy="${escapeHtml(urls.base64)}">کپی</button></p>`
        + `<p>Mihomo: <code>${escapeHtml(urls.clash)}</code> <button type="button" data-copy="${escapeHtml(urls.clash)}">کپی</button></p>`
        + `<p>sing-box: <code>${escapeHtml(urls.singbox)}</code> <button type="button" data-copy="${escapeHtml(urls.singbox)}">کپی</button></p>`
        + `<p>پورتال: <code>${escapeHtml(urls.portal)}</code> <button type="button" data-copy="${escapeHtml(urls.portal)}">کپی</button></p></div>`;
      body += '<div class="card"><h2>کدهای QR</h2><p>هر کد، یک لینک VLESS را دارد.</p>';
      let qrFailed = false;
      for (const uri of profiles.uris) {
        const svg = await qrSvg(uri);
        if (!svg) { qrFailed = true; continue; }
        body += `<div class="qr"><p><code>${escapeHtml(uri)}</code></p>${svg}<p><button type="button" data-copy="${escapeHtml(uri)}">کپی لینک</button></p></div>`;
      }
      if (qrFailed) body += '<p>تولید کد QR در دسترس نبود؛ لینک‌ها بالا قابل کپی هستند.</p>';
      body += '</div>';
    } else {
      body += '<p>اشتراک فعال نیست؛ لینک‌ها نمایش داده نمی‌شوند.</p>';
    }
    body += COPY_SCRIPT;
    sendHtml(res, 200, page(`پورتال مشترک — ${subscriber.name}`, body, { wide: true }),
      { 'content-security-policy': PORTAL_CSP });
  }

  // --- Admin UI ---

  async function requireAdmin(req, res, isPost) {
    const session = await getSession(req);
    if (!session) {
      if (isPost) sendText(res, 401, 'unauthorized');
      else redirect(res, '/login');
      return null;
    }
    if (!isPost) await extendIdle(session);
    return session;
  }

  async function readFormBody(req, res) {
    let fields = {};
    try {
      ({ fields } = parseFields(req, await readBody(req)));
    } catch (e) {
      sendText(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, 'bad request');
      return null;
    }
    return fields;
  }

  async function syncAfterChange() {
    try {
      return await onSubscriberChange();
    } catch (err) {
      log('error', 'subscriber change rebuild failed', { error: err.message });
      return { ok: false, error: 'rebuild-error' };
    }
  }

  function syncQuery(notice, sync) {
    return `?notice=${notice}${sync && sync.ok === false ? '&sync=degraded' : ''}`;
  }

  function parsePageParam(value) {
    const n = Number.parseInt(value, 10);
    return Number.isSafeInteger(n) && n >= 1 ? n : 1;
  }

  function parseQuotaForm(value, unit) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const num = Number(String(value).trim());
    if (!Number.isFinite(num) || num < 0) throw new ValidationError('quota must be a non-negative integer or empty');
    const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[unit] || 1;
    const bytes = Math.round(num * mult);
    if (!Number.isSafeInteger(bytes)) throw new ValidationError('quota must be a non-negative integer or empty');
    return bytes;
  }

  function parseExpiryForm(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const v = String(value).trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) throw new ValidationError('expiry must be a timestamp or empty');
    const ms = Date.parse(v.length === 16 ? `${v}:00Z` : `${v}Z`);
    if (!Number.isFinite(ms)) throw new ValidationError('expiry must be a timestamp or empty');
    return ms;
  }

  async function handleAdminDashboard(req, res, session) {
    const counts = await subscriberStateCounts(db);
    const total = counts.total;
    const enabledEndpoints = (await listEndpoints(db)).filter((e) => e.enabled).length;
    const totals = await db.execute('SELECT COALESCE(SUM(upload_total_bytes), 0) AS up, COALESCE(SUM(download_total_bytes), 0) AS down FROM subscriber_usage');
    const accounting = await db.execute('SELECT consecutive_failures, last_error, last_success_at, last_attempt_at FROM accounting_state WHERE id = 1');
    const acc = accounting.rows[0] || {};
    const xray = resolveXrayStatus(dataPlane ? dataPlane.getStatus : undefined);
    const lastGood = await db.execute('SELECT applied_at FROM xray_state WHERE id = 1');
    const lastPoll = getLastPoll();
    let dbReady = 'نامشخص';
    try { await db.ping(); dbReady = 'آماده'; } catch { dbReady = 'نامشخص'; }
    const recent = await db.execute('SELECT id, actor, action, target_type, target_id, outcome, summary, created_at FROM audit_events ORDER BY id DESC LIMIT 10');
    const pkg = require('../package.json');
    const body = '<div class="card"><h2>مشترک‌ها</h2>'
      + `<p>کل: ${total} — فعال: ${counts.active} — غیرفعال: ${counts.disabled} — منقضی‌شده: ${counts.expired} — سهمیه تمام‌شده: ${counts.quotaExceeded} — بایگانی‌شده: ${counts.archived} — نقاط پایانی فعال: ${enabledEndpoints}</p></div>`
      + '<div class="card"><h2>مصرف انباشته</h2>'
      + `<p>آپلود: ${escapeHtml(formatBytes(Number(totals.rows[0].up)))} — دانلود: ${escapeHtml(formatBytes(Number(totals.rows[0].down)))}</p>`
      + '<p>آمار تقریبی است، با نمونه‌برداری ۱۰ ثانیه‌ای.</p></div>'
      + '<div class="card"><h2>وضعیت حسابداری</h2>'
      + `<p>${Number(acc.consecutive_failures || 0) > 0 ? `تخریب‌شده — ${acc.consecutive_failures} خطای پیاپی (آخرین خطا: ${escapeHtml(acc.last_error || 'نامشخص')})` : 'سالم'}</p>`
      + `<p>آخرین نمونه‌برداری موفق: ${acc.last_success_at ? escapeHtml(formatDateFa(Number(acc.last_success_at))) : 'نامشخص'}</p>`
      + `<p>آخرین تلاش نمونه‌برداری (حافظهٔ فرایند): ${lastPoll && lastPoll.at ? escapeHtml(formatDateFa(lastPoll.at)) : 'نامشخص'}</p></div>`
      + '<div class="card"><h2>صفحهٔ داده (Xray)</h2>'
      + `<p>وضعیت: ${escapeHtml(xray.state)} — در دسترس: ${xray.available ? 'بله' : 'خیر'}</p>`
      + `<p>دلیل: ${escapeHtml(xray.reason)}</p>`
      + `<p>نسخه: ${xray.version ? escapeHtml(xray.version) : 'نامشخص'} — PID: ${xray.pid === null || xray.pid === undefined ? 'نامشخص' : escapeHtml(String(xray.pid))}</p>`
      + `<p>آخرین پیکربندی خوب: ${lastGood.rows[0] ? escapeHtml(formatDateFa(Number(lastGood.rows[0].applied_at))) : 'نامشخص'}</p></div>`
      + '<div class="card"><h2>پیکربندی برنامه</h2>'
      + `<p>نسخهٔ برنامه: ${escapeHtml(pkg.version)} — پایگاه‌داده: ${escapeHtml(dbReady)}</p>`
      + `<p>مبدأ عمومی: ${escapeHtml(config.publicBaseUrl)}</p>`
      + `<p>ترانسپورت‌ها: ${escapeHtml(config.xrayTransports.join('، '))} — Xray فعال: ${config.xrayEnabled ? 'بله' : 'خیر'} — فاصلهٔ نمونه‌برداری: ${escapeHtml(String(config.statsPollIntervalMs))} میلی‌ثانیه</p></div>`
      + '<div class="card"><h2>رویدادهای اخیر</h2>'
      + (recent.rows.length === 0 ? '<p>رویدادی نیست.</p>' : '<ul>' + recent.rows.map((r) => `<li>${escapeHtml(formatDateFa(Number(r.created_at)))} — ${escapeHtml(r.action)} — ${escapeHtml(r.summary)}</li>`).join('') + '</ul>')
      + '<p><a href="/admin/events">همهٔ رویدادها</a></p></div>';
    sendHtml(res, 200, adminPage(session, 'داشبورد مدیر', body, req.url));
  }

  function subscriberFormHtml(csrfToken, action, values, errors, submitLabel) {
    const err = errors.length ? `<div class="error" role="alert"><ul>${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul></div>` : '';
    const quotaUnits = ['B', 'KB', 'MB', 'GB', 'TB'];
    return `${err}<form method="post" action="${escapeHtml(action)}">`
      + `<input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">`
      + '<label for="f-name">نام *</label>'
      + `<input id="f-name" name="name" type="text" maxlength="100" required value="${escapeHtml(values.name || '')}">`
      + '<label for="f-notes">یادداشت</label>'
      + `<textarea id="f-notes" name="notes" maxlength="1000">${escapeHtml(values.notes || '')}</textarea>`
      + '<label for="f-quota">سهمیه (خالی = نامحدود، صفر = مسدود)</label>'
      + `<input id="f-quota" name="quotaValue" type="number" min="0" step="any" value="${escapeHtml(values.quotaValue || '')}">`
      + `<label for="f-unit">واحد سهمیه</label><select id="f-unit" name="quotaUnit">${quotaUnits.map((u) => `<option value="${u}"${values.quotaUnit === u ? ' selected' : ''}>${u}</option>`).join('')}</select>`
      + '<label for="f-expiry">انقضا (UTC، خالی = بدون انقضا)</label>'
      + `<input id="f-expiry" name="expiry" type="datetime-local" value="${escapeHtml(values.expiry || '')}">`
      + `<label><input type="checkbox" name="enabled" value="yes"${values.enabled === false ? '' : ' checked'}> فعال</label>`
      + `<button type="submit">${escapeHtml(submitLabel)}</button></form>`;
  }

  function subscriberFormValues(subscriber, fields) {
    if (fields) {
      return {
        name: fields.name || '', notes: fields.notes || '',
        quotaValue: fields.quotaValue || '', quotaUnit: fields.quotaUnit || 'GB',
        expiry: fields.expiry || '', enabled: fields.enabled === 'yes',
      };
    }
    if (!subscriber) return { name: '', notes: '', quotaValue: '', quotaUnit: 'GB', expiry: '', enabled: true };
    let quotaValue = '';
    let quotaUnit = 'GB';
    if (subscriber.quotaBytes !== null) {
      const units = [['TB', 1024 ** 4], ['GB', 1024 ** 3], ['MB', 1024 ** 2], ['KB', 1024], ['B', 1]];
      for (const [u, m] of units) {
        if (subscriber.quotaBytes % m === 0) { quotaValue = String(subscriber.quotaBytes / m); quotaUnit = u; break; }
      }
    }
    return {
      name: subscriber.name, notes: subscriber.notes, quotaValue, quotaUnit,
      expiry: formatDateTimeLocal(subscriber.expiresAt), enabled: subscriber.enabled,
    };
  }

  function oneTimeTokenPage(session, title, subscriberName, token, intro, sync) {
    const urls = subscriptionUrls(token);
    const syncWarn = sync && sync.ok === false
      ? '<p class="warn" role="alert">تغییر در پایگاه‌داده ذخیره شد، اما همگام‌سازی Xray ناموفق بود؛ جزئیات در صفحهٔ وضعیت.</p>' : '';
    const body = syncWarn + `<p class="warn" role="alert">${escapeHtml(intro)} توکن و لینک‌ها فقط همین یک‌بار نمایش داده می‌شوند؛ آن‌ها را در جای امن نگه دارید. پس از این صفحه، توکن قابل بازیابی نیست و برای صدور دوباره باید توکن را بچرخانید.</p>`
      + `<p>مشترک: ${escapeHtml(subscriberName)}</p>`
      + `<p>توکن اشتراک: <code>${escapeHtml(token)}</code> <button type="button" data-copy="${escapeHtml(token)}">کپی</button></p>`
      + `<p>لینک اشتراک (Base64): <code>${escapeHtml(urls.base64)}</code> <button type="button" data-copy="${escapeHtml(urls.base64)}">کپی</button></p>`
      + `<p>پورتال مشترک: <code>${escapeHtml(urls.portal)}</code> <button type="button" data-copy="${escapeHtml(urls.portal)}">کپی</button></p>`
      + '<p><a href="/admin/subscribers">بازگشت به فهرست مشترک‌ها</a></p>'
      + COPY_SCRIPT;
    return page(title, body, { wide: true });
  }

  async function handleAdminSubscriberList(req, res, session, query) {
    const q = query.get('q') || '';
    const state = query.get('state') || 'all';
    const pageNum = parsePageParam(query.get('page'));
    const offset = (pageNum - 1) * PAGE_SIZE;
    const { rows, total } = await listSubscribers(db, {
      search: q, state: ['all', 'active', 'disabled', 'expired', 'quota-exceeded', 'archived'].includes(state) ? state : 'all',
      limit: PAGE_SIZE, offset,
    });
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const stateOptions = [['all', 'همه'], ['active', 'فعال'], ['disabled', 'غیرفعال'], ['expired', 'منقضی‌شده'], ['quota-exceeded', 'سهمیه تمام‌شده'], ['archived', 'بایگانی‌شده']];
    const qs = (extra) => {
      const p = new URLSearchParams();
      if (q) p.set('q', q);
      if (state !== 'all') p.set('state', state);
      for (const [k, v] of Object.entries(extra)) p.set(k, v);
      const s = p.toString();
      return s ? `?${s}` : '';
    };
    let body = '<p><a href="/admin/subscribers/new">ایجاد مشترک جدید</a></p>'
      + '<form method="get" action="/admin/subscribers">'
      + `<label for="q">جستجو بر اساس نام</label><input id="q" name="q" type="search" value="${escapeHtml(q)}">`
      + `<label for="state">وضعیت</label><select id="state" name="state">${stateOptions.map(([v, l]) => `<option value="${v}"${state === v ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`
      + '<button type="submit">جستجو</button></form>'
      + `<p>${total} مشترک</p>`;
    if (rows.length === 0) {
      body += '<p>مشترکی یافت نشد.</p>';
    } else {
      body += '<div class="table-wrap"><table><thead><tr><th>نام</th><th>وضعیت</th><th>آپلود</th><th>دانلود</th><th>سهمیه</th><th>انقضا</th><th>ایجاد</th><th></th></tr></thead><tbody>'
        + rows.map((s) => `<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(STATE_LABELS_FA[s.state])}</td>`
          + `<td>${escapeHtml(formatBytes(s.usage.uploadTotal))}</td><td>${escapeHtml(formatBytes(s.usage.downloadTotal))}</td>`
          + `<td>${s.quotaBytes === null ? 'نامحدود' : escapeHtml(formatBytes(s.quotaBytes))}</td>`
          + `<td>${s.expiresAt === null ? 'بدون انقضا' : escapeHtml(formatDateFa(s.expiresAt))}</td>`
          + `<td>${escapeHtml(formatDateFa(s.createdAt))}</td>`
          + `<td><a href="/admin/subscribers/${s.id}">جزئیات</a></td></tr>`).join('')
        + '</tbody></table></div>';
    }
    body += `<p>صفحهٔ ${pageNum} از ${pages}</p><p>`
      + (pageNum > 1 ? `<a href="/admin/subscribers${qs({ page: String(pageNum - 1) })}">قبلی</a> ` : '')
      + (pageNum < pages ? `<a href="/admin/subscribers${qs({ page: String(pageNum + 1) })}">بعدی</a>` : '')
      + '</p>';
    sendHtml(res, 200, adminPage(session, 'مشترک‌ها', body, req.url));
  }

  async function handleAdminSubscriberNew(req, res, session) {
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    sendHtml(res, 200, adminPage(session, 'ایجاد مشترک',
      subscriberFormHtml(csrfToken, '/admin/subscribers', subscriberFormValues(null, null), [], 'ایجاد مشترک'), req.url));
  }

  async function handleAdminSubscriberCreate(req, res, session) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const errors = [];
    let quotaBytes = null;
    let expiresAt = null;
    try { quotaBytes = parseQuotaForm(fields.quotaValue, fields.quotaUnit); }
    catch (e) { errors.push(faError(e)); }
    try { expiresAt = parseExpiryForm(fields.expiry); }
    catch (e) { errors.push(faError(e)); }
    if (errors.length) {
      await extendIdle(session);
      sendHtml(res, 400, adminPage(session, 'ایجاد مشترک',
        subscriberFormHtml(csrfToken, '/admin/subscribers', subscriberFormValues(null, fields), errors, 'ایجاد مشترک'), req.url));
      return;
    }
    let created;
    try {
      created = await createSubscriber(db, config.encryptionKey, {
        name: fields.name, notes: fields.notes, quotaBytes, expiresAt, enabled: fields.enabled === 'yes',
      });
    } catch (e) {
      await extendIdle(session);
      sendHtml(res, 400, adminPage(session, 'ایجاد مشترک',
        subscriberFormHtml(csrfToken, '/admin/subscribers', subscriberFormValues(null, fields), [faError(e)], 'ایجاد مشترک'), req.url));
      return;
    }
    await extendIdle(session);
    const sync = await syncAfterChange();
    if (sync.ok === false) log('error', 'rebuild after subscriber create failed', { error: sync.error || 'unknown' });
    sendHtml(res, 200, oneTimeTokenPage(session, 'مشترک ایجاد شد', created.subscriber.name, created.token,
      'مشترک ایجاد شد.', sync),
    { 'content-security-policy': PORTAL_CSP });
  }

  async function handleAdminSubscriberDetail(req, res, session, id) {
    const subscriber = await getSubscriberById(db, id);
    if (!subscriber) { sendText(res, 404, 'not found'); return; }
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const endpoints = await listEndpoints(db);
    const enabledEndpoints = endpoints.filter((e) => e.enabled);
    const usage = subscriber.usage;
    const used = usage.uploadTotal + usage.downloadTotal;
    const remaining = subscriber.quotaBytes === null ? null : Math.max(0, subscriber.quotaBytes - used);
    const audit = await db.execute(
      'SELECT id, actor, action, outcome, summary, created_at FROM audit_events WHERE target_type = ? AND target_id = ? ORDER BY id DESC LIMIT 20',
      ['subscriber', id],
    );
    const actionForm = (actionPath, label, confirmText, extra = '') => `<form class="inline-form" method="post" action="/admin/subscribers/${id}${actionPath}">`
      + `<input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">${extra}`
      + `<label><input type="checkbox" name="confirm" value="yes" required> ${escapeHtml(confirmText)}</label>`
      + `<button type="submit">${escapeHtml(label)}</button></form>`;
    const body = `<p>وضعیت: <span class="badge">${escapeHtml(STATE_LABELS_FA[subscriber.state])}</span> — ${escapeHtml(stateReasonFa(subscriber.state))}</p>`
      + `<p>یادداشت: ${escapeHtml(subscriber.notes || '—')}</p>`
      + `<p>آپلود: ${escapeHtml(formatBytes(usage.uploadTotal))} — دانلود: ${escapeHtml(formatBytes(usage.downloadTotal))} — مجموع: ${escapeHtml(formatBytes(used))}</p>`
      + `<p>سهمیه: ${subscriber.quotaBytes === null ? 'نامحدود' : escapeHtml(formatBytes(subscriber.quotaBytes))} — باقی‌مانده: ${remaining === null ? 'نامحدود' : escapeHtml(formatBytes(remaining))}</p>`
      + `<p>انقضا: ${subscriber.expiresAt === null ? 'بدون انقضا' : escapeHtml(formatDateFa(subscriber.expiresAt))} (UTC)</p>`
      + `<p>ایجاد: ${escapeHtml(formatDateFa(subscriber.createdAt))} — آخرین به‌روزرسانی: ${escapeHtml(formatDateFa(subscriber.updatedAt))}</p>`
      + `<p>آخرین نمونه‌برداری: ${usage.lastSampleAt ? escapeHtml(formatDateFa(usage.lastSampleAt)) : 'نامشخص'} — وضعیت حسابداری: ${escapeHtml(usage.accountingState === 'healthy' ? 'سالم' : 'تخریب‌شده')}</p>`
      + `<p>نقاط پایانی فعال در پروفایل‌ها: ${enabledEndpoints.length} نقطهٔ پایانی دستی + مبدأ اصلی (${escapeHtml(config.publicBaseUrl)})</p>`
      + '<p>لینک‌های اشتراک و پورتال فقط هنگام ایجاد یا چرخش توکن نمایش داده می‌شوند؛ توکن در پایگاه‌داده ذخیره نمی‌شود.</p>'
      + `<p><a href="/admin/subscribers/${id}/edit">ویرایش</a></p>`
      + '<div class="card"><h2>اقدام‌ها</h2>'
      + (subscriber.enabled
        ? actionForm('/disable', 'غیرفعال کردن', 'تأیید می‌کنم که این مشترک غیرفعال شود.')
        : actionForm('/enable', 'فعال کردن', 'تأیید می‌کنم که این مشترک فعال شود.'))
      + actionForm('/rotate-uuid', 'چرخش UUID', 'تأیید می‌کنم که UUID عوض شود و اتصال‌های قبلی قطع شوند.')
      + actionForm('/rotate-token', 'چرخش توکن اشتراک', 'تأیید می‌کنم که توکن عوض شود و لینک‌های قبلی بی‌اعتبار شوند.')
      + actionForm('/reset-usage', 'صفر کردن مصرف', 'تأیید می‌کنم که آمار مصرف صفر شود.')
      + (subscriber.archivedAt === null
        ? actionForm('/archive', 'بایگانی', 'تأیید می‌کنم که این مشترک بایگانی شود.')
        : actionForm('/restore', 'بازگردانی از بایگانی', 'تأیید می‌کنم که این مشترک از بایگانی برگردد.'))
      + '</div>'
      + '<div class="card"><h2>رویدادهای این مشترک</h2>'
      + (audit.rows.length === 0 ? '<p>رویدادی نیست.</p>' : '<ul>' + audit.rows.map((r) => `<li>${escapeHtml(formatDateFa(Number(r.created_at)))} — ${escapeHtml(r.action)} — ${escapeHtml(r.summary)}</li>`).join('') + '</ul>')
      + '</div>';
    sendHtml(res, 200, adminPage(session, `مشترک — ${subscriber.name}`, body, req.url));
  }

  async function handleAdminSubscriberEditForm(req, res, session, id) {
    const subscriber = await getSubscriberById(db, id);
    if (!subscriber) { sendText(res, 404, 'not found'); return; }
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    sendHtml(res, 200, adminPage(session, 'ویرایش مشترک',
      subscriberFormHtml(csrfToken, `/admin/subscribers/${id}/edit`, subscriberFormValues(subscriber, null), [], 'ذخیره'), req.url));
  }

  async function handleAdminSubscriberEdit(req, res, session, id) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const errors = [];
    let quotaBytes = null;
    let expiresAt = null;
    try { quotaBytes = parseQuotaForm(fields.quotaValue, fields.quotaUnit); }
    catch (e) { errors.push(faError(e)); }
    try { expiresAt = parseExpiryForm(fields.expiry); }
    catch (e) { errors.push(faError(e)); }
    if (errors.length) {
      await extendIdle(session);
      sendHtml(res, 400, adminPage(session, 'ویرایش مشترک',
        subscriberFormHtml(csrfToken, `/admin/subscribers/${id}/edit`, subscriberFormValues(null, fields), errors, 'ذخیره'), req.url));
      return;
    }
    try {
      await updateSubscriber(db, id, {
        name: fields.name, notes: fields.notes, quotaBytes, expiresAt, enabled: fields.enabled === 'yes',
      });
    } catch (e) {
      await extendIdle(session);
      sendHtml(res, 400, adminPage(session, 'ویرایش مشترک',
        subscriberFormHtml(csrfToken, `/admin/subscribers/${id}/edit`, subscriberFormValues(null, fields), [faError(e)], 'ذخیره'), req.url));
      return;
    }
    await extendIdle(session);
    const sync = await syncAfterChange();
    redirect(res, `/admin/subscribers/${id}${syncQuery('updated', sync)}`);
  }

  async function handleAdminSubscriberAction(req, res, session, id, action) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    if (fields.confirm !== 'yes') { sendText(res, 400, 'confirmation required'); return; }
    await extendIdle(session);
    try {
      if (action === 'disable') await setSubscriberEnabled(db, id, false);
      else if (action === 'enable') await setSubscriberEnabled(db, id, true);
      else if (action === 'rotate-uuid') await rotateSubscriberUuid(db, config.encryptionKey, id);
      else if (action === 'reset-usage') await resetSubscriberUsage(db, id);
      else if (action === 'archive') await setSubscriberArchived(db, id, true);
      else if (action === 'restore') await setSubscriberArchived(db, id, false);
      else if (action === 'rotate-token') {
        const rotated = await rotateSubscriberToken(db, id);
        const sync = await syncAfterChange();
        if (sync.ok === false) log('error', 'rebuild after token rotation failed', { error: sync.error || 'unknown' });
        sendHtml(res, 200, oneTimeTokenPage(session, 'توکن جدید', rotated.subscriber.name, rotated.token, 'توکن جدید صادر شد.', sync),
          { 'content-security-policy': PORTAL_CSP });
        return;
      } else { sendText(res, 404, 'not found'); return; }
    } catch (e) {
      if (e instanceof NotFoundError) { sendText(res, 404, 'not found'); return; }
      throw e;
    }
    const sync = await syncAfterChange();
    const notice = {
      disable: 'disabled', enable: 'enabled', 'rotate-uuid': 'uuid-rotated',
      'reset-usage': 'usage-reset', archive: 'archived', restore: 'restored',
    }[action];
    redirect(res, `/admin/subscribers/${id}${syncQuery(notice, sync)}`);
  }

  function endpointFormHtml(csrfToken, action, values, errors, submitLabel) {
    const err = errors.length ? `<div class="error" role="alert"><ul>${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul></div>` : '';
    return `${err}<form method="post" action="${escapeHtml(action)}">`
      + `<input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">`
      + '<label for="e-name">نام *</label>'
      + `<input id="e-name" name="name" type="text" maxlength="60" required value="${escapeHtml(values.name || '')}">`
      + '<label for="e-host">میزبان (نام میزبان یا IP عمومی، بدون scheme/مسیر) *</label>'
      + `<input id="e-host" name="host" type="text" required value="${escapeHtml(values.host || '')}">`
      + '<p>درگاه در نسخهٔ ۱ ثابت و برابر 443 است.</p>'
      + `<label><input type="checkbox" name="tls" value="yes"${values.tls === false ? '' : ' checked'}> TLS</label>`
      + '<label for="e-sni">SNI (خالی = همان میزبان؛ برای میزبان IP الزامی است)</label>'
      + `<input id="e-sni" name="sni" type="text" value="${escapeHtml(values.sni || '')}">`
      + '<label for="e-hostheader">Host header (خالی = همان میزبان)</label>'
      + `<input id="e-hostheader" name="hostHeader" type="text" value="${escapeHtml(values.hostHeader || '')}">`
      + `<label><input type="checkbox" name="enabled" value="yes"${values.enabled === false ? '' : ' checked'}> فعال</label>`
      + `<button type="submit">${escapeHtml(submitLabel)}</button></form>`;
  }

  async function handleAdminEndpointList(req, res, session) {
    const endpoints = await listEndpoints(db);
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    let body = `<p>مبدأ اصلی از PUBLIC_BASE_URL می‌آید و در اینجا قابل ویرایش نیست: <code>${escapeHtml(config.publicBaseUrl)}</code></p>`
      + '<p><a href="/admin/endpoints/new">افزودن نقطهٔ پایانی</a></p>';
    if (endpoints.length === 0) {
      body += '<p>نقطهٔ پایانی دستی وجود ندارد.</p>';
    } else {
      body += '<div class="table-wrap"><table><thead><tr><th>نام</th><th>میزبان</th><th>درگاه</th><th>TLS</th><th>SNI</th><th>فعال</th><th></th></tr></thead><tbody>'
        + endpoints.map((e) => `<tr><td>${escapeHtml(e.name)}</td><td>${escapeHtml(e.host)}</td><td>${e.port}</td>`
          + `<td>${e.tls ? 'بله' : 'خیر'}</td><td>${escapeHtml(e.sni || '—')}</td><td>${e.enabled ? 'بله' : 'خیر'}</td>`
          + `<td><a href="/admin/endpoints/${e.id}/edit">ویرایش</a> `
          + `<form class="inline-form" method="post" action="/admin/endpoints/${e.id}/toggle"><input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}"><button type="submit">${e.enabled ? 'غیرفعال' : 'فعال'}</button></form> `
          + `<form class="inline-form" method="post" action="/admin/endpoints/${e.id}/delete"><input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}"><label><input type="checkbox" name="confirm" value="yes" required> تأیید حذف</label><button type="submit">حذف</button></form></td></tr>`).join('')
        + '</tbody></table></div>'
        + '<p>نقاط پایانی فعال در همهٔ خروجی‌های اشتراک (WS و XHTTP) به‌همراه مبدأ اصلی قرار می‌گیرند. هیچ‌گونه بررسی/پینگ/اسکن انجام نمی‌شود.</p>';
    }
    sendHtml(res, 200, adminPage(session, 'نقاط پایانی', body, req.url));
  }

  async function handleAdminEndpointNew(req, res, session) {
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    sendHtml(res, 200, adminPage(session, 'افزودن نقطهٔ پایانی',
      endpointFormHtml(csrfToken, '/admin/endpoints', { tls: true, enabled: true }, [], 'افزودن'), req.url));
  }

  async function handleAdminEndpointCreate(req, res, session) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const values = {
      name: fields.name || '', host: fields.host || '', sni: fields.sni || '', hostHeader: fields.hostHeader || '',
      tls: fields.tls === 'yes', enabled: fields.enabled === 'yes',
    };
    try {
      await createEndpoint(db, {
        name: fields.name, host: fields.host, tls: fields.tls === 'yes',
        sni: fields.sni || undefined, hostHeader: fields.hostHeader || undefined, enabled: fields.enabled === 'yes',
      });
    } catch (e) {
      await extendIdle(session);
      sendHtml(res, 400, adminPage(session, 'افزودن نقطهٔ پایانی',
        endpointFormHtml(csrfToken, '/admin/endpoints', values, [faError(e)], 'افزودن'), req.url));
      return;
    }
    await extendIdle(session);
    redirect(res, `/admin/endpoints${syncQuery('endpoint-saved', { ok: true })}`);
  }

  async function handleAdminEndpointEditForm(req, res, session, id) {
    const endpoint = await getEndpointById(db, id);
    if (!endpoint) { sendText(res, 404, 'not found'); return; }
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    sendHtml(res, 200, adminPage(session, 'ویرایش نقطهٔ پایانی',
      endpointFormHtml(csrfToken, `/admin/endpoints/${id}/edit`, endpoint, [], 'ذخیره'), req.url));
  }

  async function handleAdminEndpointEdit(req, res, session, id) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const values = {
      name: fields.name || '', host: fields.host || '', sni: fields.sni || '', hostHeader: fields.hostHeader || '',
      tls: fields.tls === 'yes', enabled: fields.enabled === 'yes',
    };
    try {
      await updateEndpoint(db, id, {
        name: fields.name, host: fields.host, tls: fields.tls === 'yes',
        sni: fields.sni || undefined, hostHeader: fields.hostHeader || undefined, enabled: fields.enabled === 'yes',
      });
    } catch (e) {
      await extendIdle(session);
      sendHtml(res, 400, adminPage(session, 'ویرایش نقطهٔ پایانی',
        endpointFormHtml(csrfToken, `/admin/endpoints/${id}/edit`, values, [faError(e)], 'ذخیره'), req.url));
      return;
    }
    await extendIdle(session);
    redirect(res, `/admin/endpoints${syncQuery('endpoint-saved', { ok: true })}`);
  }

  async function handleAdminEndpointToggle(req, res, session, id) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    const endpoint = await getEndpointById(db, id);
    if (!endpoint) { sendText(res, 404, 'not found'); return; }
    await setEndpointEnabled(db, id, !endpoint.enabled);
    await extendIdle(session);
    redirect(res, `/admin/endpoints${syncQuery('endpoint-saved', { ok: true })}`);
  }

  async function handleAdminEndpointDelete(req, res, session, id) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    if (fields.confirm !== 'yes') { sendText(res, 400, 'confirmation required'); return; }
    try {
      await deleteEndpoint(db, id);
    } catch (e) {
      if (e instanceof NotFoundError) { sendText(res, 404, 'not found'); return; }
      throw e;
    }
    await extendIdle(session);
    redirect(res, `/admin/endpoints${syncQuery('endpoint-deleted', { ok: true })}`);
  }

  async function handleAdminStatus(req, res, session) {
    const xray = resolveXrayStatus(dataPlane ? dataPlane.getStatus : undefined);
    const lastGood = await db.execute('SELECT config_json, xray_version, applied_at FROM xray_state WHERE id = 1');
    const lastRebuild = getLastRebuild();
    const history = await db.execute(
      "SELECT id, action, outcome, summary, created_at FROM audit_events WHERE action LIKE 'xray.%' ORDER BY id DESC LIMIT 10",
    );
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const body = '<div class="card"><h2>فرایند Xray</h2>'
      + `<p>وضعیت: ${escapeHtml(xray.state)} — در دسترس: ${xray.available ? 'بله' : 'خیر'}</p>`
      + `<p>دلیل: ${escapeHtml(xray.reason)}</p>`
      + `<p>نسخه: ${xray.version ? escapeHtml(xray.version) : 'نامشخص'} — PID: ${xray.pid === null || xray.pid === undefined ? 'نامشخص' : escapeHtml(String(xray.pid))} — راه‌اندازی‌های مجدد: ${escapeHtml(String(xray.restarts))}</p>`
      + `<p>ترانسپورت‌های فعال در پیکربندی: ${escapeHtml(config.xrayTransports.join('، '))}</p></div>`
      + '<div class="card"><h2>آخرین پیکربندی خوب</h2>'
      + `<p>اعمال‌شده در: ${lastGood.rows[0] ? escapeHtml(formatDateFa(Number(lastGood.rows[0].applied_at))) : 'نامشخص'}</p>`
      + `<p>نسخهٔ Xrayِ آن پیکربندی: ${lastGood.rows[0] ? escapeHtml(lastGood.rows[0].xray_version) : 'نامشخص'}</p>`
      + '<p>محتوای پیکربندی هرگز در اینجا نمایش داده نمی‌شود؛ چون UUID مشترک‌ها را دارد.</p></div>'
      + '<div class="card"><h2>آخرین بازسازی پیکربندی</h2>'
      + `<p>${lastRebuild ? `${lastRebuild.ok ? 'موفق' : 'ناموفق'} — ${escapeHtml(formatDateFa(lastRebuild.at))}${lastRebuild.skipped ? ` — رد شد: ${escapeHtml(lastRebuild.skipped)}` : ''}${lastRebuild.error ? ` — خطا: ${escapeHtml(lastRebuild.error)}` : ''}${lastRebuild.appliedClients !== undefined ? ` — مشترک‌های فعال: ${escapeHtml(String(lastRebuild.appliedClients))}` : ''}` : 'هنوز بازسازی‌ای انجام نشده است.'}</p></div>`
      + '<div class="card"><h2>سابقهٔ اعمال پیکربندی</h2>'
      + (history.rows.length === 0 ? '<p>رویدادی نیست.</p>' : '<ul>' + history.rows.map((r) => `<li>${escapeHtml(formatDateFa(Number(r.created_at)))} — ${escapeHtml(r.action)} (${escapeHtml(r.outcome)}) — ${escapeHtml(r.summary)}</li>`).join('') + '</ul>')
      + '</div>'
      + `<form method="post" action="/admin/status/restart"><input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">`
      + '<label><input type="checkbox" name="confirm" value="yes" required> تأیید می‌کنم که Xray با مجموعهٔ فعال فعلی بازراه‌اندازی شود.</label>'
      + '<button type="submit">بازراه‌اندازی Xray</button></form>'
      + '<p>بازراه‌اندازی فقط از مسیر امنِ مدیر انجام می‌شود؛ پیکربندی پیش از اعمال اعتبارسنجی می‌شود و در صورت خطا، پیکربندی خوبِ قبلی حفظ می‌شود.</p>';
    sendHtml(res, 200, adminPage(session, 'وضعیت برنامه و صفحهٔ داده', body, req.url));
  }

  async function handleAdminStatusRestart(req, res, session) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    if (fields.confirm !== 'yes') { sendText(res, 400, 'confirmation required'); return; }
    await extendIdle(session);
    let result = { ok: false, error: 'no-data-plane' };
    if (restartDataPlane) {
      try { result = await restartDataPlane(); } catch (err) { result = { ok: false, error: 'restart-error' }; log('error', 'xray restart failed', { error: err.message }); }
    }
    redirect(res, `/admin/status${syncQuery(result && result.ok === false ? 'sync-failed' : 'xray-restarted', result)}`);
  }

  async function handleAdminEvents(req, res, session, query) {
    const action = query.get('action') || 'all';
    const target = query.get('target') || '';
    const pageNum = parsePageParam(query.get('page'));
    const offset = (pageNum - 1) * 50;
    const where = [];
    const args = [];
    if (AUDIT_ACTIONS.includes(action)) { where.push('action = ?'); args.push(action); }
    const targetId = Number.parseInt(target, 10);
    if (Number.isSafeInteger(targetId) && targetId >= 1) { where.push('target_type = ? AND target_id = ?'); args.push('subscriber', targetId); }
    const sql = `SELECT id, actor, action, target_type, target_id, outcome, summary, created_at FROM audit_events${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 50 OFFSET ?`;
    const rows = await db.execute(sql, [...args, offset]);
    const countSql = `SELECT COUNT(*) AS c FROM audit_events${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
    const total = Number((await db.execute(countSql, args)).rows[0].c);
    const pages = Math.max(1, Math.ceil(total / 50));
    const qs = (extra) => {
      const p = new URLSearchParams();
      if (action !== 'all') p.set('action', action);
      if (target) p.set('target', target);
      for (const [k, v] of Object.entries(extra)) p.set(k, v);
      const s = p.toString();
      return s ? `?${s}` : '';
    };
    let body = '<form method="get" action="/admin/events">'
      + `<label for="action">دستهٔ رویداد</label><select id="action" name="action"><option value="all">همه</option>${AUDIT_ACTIONS.map((a) => `<option value="${escapeHtml(a)}"${action === a ? ' selected' : ''}>${escapeHtml(a)}</option>`).join('')}</select>`
      + `<label for="target">شناسهٔ مشترک</label><input id="target" name="target" type="number" min="1" value="${escapeHtml(target)}">`
      + '<button type="submit">پالایش</button></form>'
      + `<p>${total} رویداد</p>`;
    if (rows.rows.length === 0) body += '<p>رویدادی نیست.</p>';
    else {
      body += '<div class="table-wrap"><table><thead><tr><th>زمان</th><th>کنشگر</th><th>رویداد</th><th>هدف</th><th>نتیجه</th><th>خلاصه</th></tr></thead><tbody>'
        + rows.rows.map((r) => `<tr><td>${escapeHtml(formatDateFa(Number(r.created_at)))}</td><td>${escapeHtml(r.actor)}</td><td>${escapeHtml(r.action)}</td>`
          + `<td>${escapeHtml(r.target_type)}${r.target_id === null ? '' : ` #${escapeHtml(String(r.target_id))}`}</td><td>${escapeHtml(r.outcome)}</td><td>${escapeHtml(r.summary)}</td></tr>`).join('')
        + '</tbody></table></div>';
    }
    body += `<p>صفحهٔ ${pageNum} از ${pages}</p><p>`
      + (pageNum > 1 ? `<a href="/admin/events${qs({ page: String(pageNum - 1) })}">قبلی</a> ` : '')
      + (pageNum < pages ? `<a href="/admin/events${qs({ page: String(pageNum + 1) })}">بعدی</a>` : '')
      + '</p><p>خلاصه‌ها بدون هیچ رمز، UUID یا توکنی ذخیره می‌شوند.</p>';
    sendHtml(res, 200, adminPage(session, 'رویدادها', body, req.url));
  }

  async function handleAdminBackupPage(req, res, session, error) {
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    const err = error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : '';
    const body = err
      + '<div class="card"><h2>ایجاد پشتیبان</h2><p>پشتیبان، خروجی رمزنگاری‌شدهٔ رکوردهای بادوام (مشترک‌ها، مصرف، نقاط پایانی، رویدادها) است. کلید از APP_ENCRYPTION_KEY مشتق می‌شود و هرگز داخل فایل پشتیبان نیست. پیش از بازیابی، حتماً یک پشتیبان تازه بگیرید.</p>'
      + `<form method="post" action="/admin/backup/export"><input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">`
      + '<label><input type="checkbox" name="confirm" value="yes" required> تأیید می‌کنم که فایل پشتیبان رمزنگاری‌شده دانلود شود.</label>'
      + '<button type="submit">دانلود پشتیبان</button></form></div>'
      + '<div class="card"><h2>بازیابی پشتیبان</h2><p>بازیابی، داده‌های مشترک/نقطهٔ پایانی/مصرف/رویداد را با محتوای پشتیبان جایگزین می‌کند. حساب مدیر هرگز از پشتیبان بازیابی نمی‌شود. فایل پیش از هر تغییری اعتبارسنجی می‌شود؛ فایل خراب یا با کلید ناسازگار، پایگاه‌داده را دست‌نخورده می‌گذارد.</p>'
      + `<form method="post" action="/admin/backup/restore" enctype="multipart/form-data"><input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">`
      + '<label for="backupFile">فایل پشتیبان</label><input id="backupFile" name="backupFile" type="file" required>'
      + '<label><input type="checkbox" name="confirm" value="yes" required> تأیید می‌کنم که داده‌های فعلی با محتوای پشتیبان جایگزین شوند.</label>'
      + '<button type="submit">بازیابی</button></form></div>';
    sendHtml(res, 200, adminPage(session, 'پشتیبان و بازیابی', body, req.url));
  }

  async function handleAdminBackupExport(req, res, session) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    if (fields.confirm !== 'yes') { sendText(res, 400, 'confirmation required'); return; }
    await extendIdle(session);
    const content = await createBackupFile(db, config.encryptionKey);
    try {
      await insertAudit(db, {
        actor: 'admin', action: 'backup.created', targetType: 'backup', targetId: null,
        summary: 'فایل پشتیبان رمزنگاری‌شده ایجاد شد.',
      });
    } catch (err) { log('error', 'backup audit failed', { error: err.message }); }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    send(res, 200, 'application/octet-stream', content, {
      'content-disposition': `attachment; filename="edgeharbor-backup-${stamp}.ehbk"`,
    });
  }

  async function handleAdminBackupRestore(req, res, session) {
    let raw;
    try {
      raw = await readBodyWithLimit(req, RESTORE_LIMIT_BYTES);
    } catch (e) {
      sendText(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, 'bad request');
      return;
    }
    let parsed;
    try {
      parsed = parseMultipart(raw, req.headers['content-type'] || '');
    } catch {
      await handleAdminBackupPage(req, res, session, 'فایل پشتیبان خوانده نشد. قالب فرم معتبر نیست.');
      return;
    }
    const fields = parsed.fields;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    if (fields.confirm !== 'yes' || !parsed.file || parsed.file.fieldName !== 'backupFile') {
      await handleAdminBackupPage(req, res, session, 'فایل پشتیبان و تأیید، هر دو الزامی‌اند.');
      return;
    }
    let data;
    try {
      data = parseBackup(parsed.file.data.toString('utf8'), config.encryptionKey);
    } catch (e) {
      await handleAdminBackupPage(req, res, session, 'پشتیبان معتبر نیست (کلید ناسازگار یا فایل دست‌کاری‌شده). پایگاه‌داده دست‌نخورده ماند.');
      return;
    }
    try {
      await restoreBackup(db, data);
    } catch (e) {
      log('error', 'backup restore failed', { error: e.message });
      await handleAdminBackupPage(req, res, session, 'بازیابی انجام نشد؛ پایگاه‌داده دست‌نخورده ماند.');
      return;
    }
    await extendIdle(session);
    const sync = await syncAfterChange();
    redirect(res, `/admin/subscribers${syncQuery('backup-restored', sync)}`);
  }

  async function handleAdminPasswordForm(req, res, session, error) {
    const csrfToken = derivedSessionCsrfToken(config.encryptionKey, session.tokenHash);
    sendHtml(res, 200, adminPage(session, 'تغییر گذرواژه مدیر',
      formHtml('/admin/password', csrfToken,
        '<label for="currentPassword">گذرواژهٔ فعلی</label><input id="currentPassword" name="currentPassword" type="password" autocomplete="current-password" required>'
        + '<label for="newPassword">گذرواژهٔ جدید (دست‌کم ۱۲ نویسه)</label><input id="newPassword" name="newPassword" type="password" autocomplete="new-password" required>'
        + '<label for="confirmPassword">تکرار گذرواژهٔ جدید</label><input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" required>',
        error, 'تغییر گذرواژه'), req.url));
  }

  async function handleAdminPasswordChange(req, res, session) {
    const fields = await readFormBody(req, res);
    if (!fields) return;
    if (!verifyAdminCsrf(req, fields, session)) { sendText(res, 403, 'forbidden'); return; }
    const fail = (message) => handleAdminPasswordForm(req, res, session, message);
    const adminRow = await db.execute('SELECT password_hash FROM administrator WHERE id = 1');
    const stored = adminRow.rows[0] ? adminRow.rows[0].password_hash : null;
    let ok = false;
    try {
      ok = await verifyPassword(typeof fields.currentPassword === 'string' ? fields.currentPassword : '', stored);
    } catch (e) {
      if (e.code === 'VERIFY_BUSY') { sendText(res, 503, 'busy'); return; }
      throw e;
    }
    if (!ok) { await fail('گذرواژهٔ فعلی درست نیست.'); return; }
    const next = typeof fields.newPassword === 'string' ? fields.newPassword : '';
    if (next.length < MIN_PASSWORD_LENGTH || next !== fields.confirmPassword) {
      await fail('گذرواژهٔ جدید دست‌کم ۱۲ نویسه است و باید با تکرار آن یکی باشد.');
      return;
    }
    const now = Date.now();
    const passwordHash = await hashPassword(next);
    await db.transaction(async (tx) => {
      await tx.execute('UPDATE administrator SET password_hash = ?, updated_at = ? WHERE id = 1', [passwordHash, now]);
      await tx.execute('UPDATE admin_sessions SET revoked_at = ? WHERE revoked_at IS NULL', [now]);
      await insertAudit(tx, {
        actor: 'admin', action: 'admin.password_changed', targetType: 'administrator', targetId: 1,
        summary: 'گذرواژهٔ مدیر تغییر کرد؛ همهٔ نشست‌ها بسته شدند.',
      });
    });
    log('info', 'admin password changed; all sessions revoked');
    const clear = clearSessionCookieHeader(config);
    setSecureHeaders(res);
    res.writeHead(303, { location: '/login?notice=password-changed', 'set-cookie': clear });
    res.end();
  }

  async function handleAdmin(req, res, segments, query) {
    const isPost = req.method === 'POST';
    const session = await requireAdmin(req, res, isPost);
    if (!session) return;
    const rest = segments.slice(1);
    if (rest.length === 0) {
      if (req.method !== 'GET') { sendText(res, 405, 'method not allowed'); return; }
      await handleAdminDashboard(req, res, session);
      return;
    }
    if (rest[0] === 'subscribers') {
      if (rest.length === 1) {
        if (req.method === 'GET') { await handleAdminSubscriberList(req, res, session, query); return; }
        if (req.method === 'POST') { await handleAdminSubscriberCreate(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest[1] === 'new') {
        if (req.method === 'GET') { await handleAdminSubscriberNew(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      const id = Number.parseInt(rest[1], 10);
      if (!Number.isSafeInteger(id) || id < 1) { sendText(res, 404, 'not found'); return; }
      if (rest.length === 2) {
        if (req.method === 'GET') { await handleAdminSubscriberDetail(req, res, session, id); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest.length === 3 && rest[2] === 'edit') {
        if (req.method === 'GET') { await handleAdminSubscriberEditForm(req, res, session, id); return; }
        if (req.method === 'POST') { await handleAdminSubscriberEdit(req, res, session, id); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest.length === 3 && ['disable', 'enable', 'rotate-uuid', 'rotate-token', 'reset-usage', 'archive', 'restore'].includes(rest[2])) {
        if (req.method === 'POST') { await handleAdminSubscriberAction(req, res, session, id, rest[2]); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      sendText(res, 404, 'not found');
      return;
    }
    if (rest[0] === 'endpoints') {
      if (rest.length === 1) {
        if (req.method === 'GET') { await handleAdminEndpointList(req, res, session); return; }
        if (req.method === 'POST') { await handleAdminEndpointCreate(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest[1] === 'new') {
        if (req.method === 'GET') { await handleAdminEndpointNew(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      const id = Number.parseInt(rest[1], 10);
      if (!Number.isSafeInteger(id) || id < 1) { sendText(res, 404, 'not found'); return; }
      if (rest.length === 3 && rest[2] === 'edit') {
        if (req.method === 'GET') { await handleAdminEndpointEditForm(req, res, session, id); return; }
        if (req.method === 'POST') { await handleAdminEndpointEdit(req, res, session, id); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest.length === 3 && rest[2] === 'toggle') {
        if (req.method === 'POST') { await handleAdminEndpointToggle(req, res, session, id); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest.length === 3 && rest[2] === 'delete') {
        if (req.method === 'POST') { await handleAdminEndpointDelete(req, res, session, id); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      sendText(res, 404, 'not found');
      return;
    }
    if (rest[0] === 'status') {
      if (rest.length === 1) {
        if (req.method === 'GET') { await handleAdminStatus(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest.length === 2 && rest[1] === 'restart') {
        if (req.method === 'POST') { await handleAdminStatusRestart(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      sendText(res, 404, 'not found');
      return;
    }
    if (rest[0] === 'events') {
      if (rest.length === 1 && req.method === 'GET') { await handleAdminEvents(req, res, session, query); return; }
      sendText(res, req.method === 'GET' ? 404 : 405, req.method === 'GET' ? 'not found' : 'method not allowed'); return;
    }
    if (rest[0] === 'backup') {
      if (rest.length === 1) {
        if (req.method === 'GET') { await handleAdminBackupPage(req, res, session, null); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest.length === 2 && rest[1] === 'export') {
        if (req.method === 'POST') { await handleAdminBackupExport(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      if (rest.length === 2 && rest[1] === 'restore') {
        if (req.method === 'POST') { await handleAdminBackupRestore(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      sendText(res, 404, 'not found');
      return;
    }
    if (rest[0] === 'password') {
      if (rest.length === 1) {
        if (req.method === 'GET') { await handleAdminPasswordForm(req, res, session, null); return; }
        if (req.method === 'POST') { await handleAdminPasswordChange(req, res, session); return; }
        sendText(res, 405, 'method not allowed'); return;
      }
      sendText(res, 404, 'not found');
      return;
    }
    sendText(res, 404, 'not found');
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
      let query;
      try {
        const u = new URL(req.url || '/', 'http://localhost');
        pathname = u.pathname;
        query = u.searchParams;
      } catch { sendText(res, 400, 'bad request'); return; }
      // XHTTP is proxied, never buffered: it bypasses the route table and
      // the control-plane body reader entirely.
      if (pathname === '/xhttp' || pathname.startsWith('/xhttp/')) {
        handleXhttp(req, res);
        return;
      }
      const segments = pathname.split('/').filter((s) => s !== '');
      if (segments[0] === 'sub' && segments.length >= 2 && segments.length <= 3) {
        await handleSubscription(req, res, segments);
        return;
      }
      if (segments[0] === 'portal' && segments.length === 2) {
        await handlePortal(req, res, segments);
        return;
      }
      if (segments[0] === 'admin') {
        await handleAdmin(req, res, segments, query);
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
  parseMultipart,
};
