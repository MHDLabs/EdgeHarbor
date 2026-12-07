'use strict';
// Pure Xray config generation from VALIDATED input records only. No raw
// JSON passthrough, no user-controlled fragments, no secrets other than the
// UUIDs supplied as input. Generated configs must never be served over HTTP
// or logged unredacted (see redactConfigText).
//
// Empirically verified against Xray 26.11.9 (linux/amd64) on 2026-12-07:
// both `method` and `network` naming are accepted by `xray run -test` AND
// carry real traffic in both directions; this module emits only the current
// documented `method` naming (websocket/xhttp) and never mixes both keys.
// `statsUserOnline` is omitted (defaults false); Phase 3 does not need it.
// No `dns` object is emitted: DNS behaviour is unclaimed (see DECISIONS.md).
// The freedom outbound uses empty settings, so Xray's default safety policy
// blocks private/reserved targets for VLESS traffic (docs: freedom
// finalRules). That is deliberate: the tunnel must not reach private ranges.

const WS_PATH = '/ws';
const XHTTP_PATH = '/xhttp';
const XHTTP_MODE = 'packet-up';
const DEFAULT_WS_PORT = 18081;
const DEFAULT_XHTTP_PORT = 18082;
const DEFAULT_API_PORT = 18083;
const LOOPBACK = '127.0.0.1';
const LOG_LEVELS = new Set(['debug', 'info', 'warning', 'error', 'none']);
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
// Stats-id ("email") format: a plain identifier with exactly one '@', no
// whitespace/control characters and no '>' (which would corrupt the
// user>>>email>>>traffic>>>uplink|downlink stats names). Phase 3 maps each
// subscriber to one stable synthetic email of this shape.
const EMAIL_RE = /^[^\s<>"'\\\u0000-\u001f\u007f>]{1,64}@[^\s<>"'\\\u0000-\u001f\u007f>.]{1,63}(\.[^\s<>"'\\\u0000-\u001f\u007f>.]{1,63})+$/;

function fail(message) {
  throw new Error(`invalid xray config input: ${message}`);
}

function validatePort(value, name) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    fail(`${name} must be an integer in 1024..65535`);
  }
  return value;
}

function validateTransports(value) {
  if (!Array.isArray(value) || value.length === 0) fail('transports must be a non-empty array');
  const out = [];
  for (const t of value) {
    if (t !== 'ws' && t !== 'xhttp') fail('transports must contain only ws and xhttp');
    if (out.includes(t)) fail('transports must not repeat a transport');
    out.push(t);
  }
  return out;
}

function validateClients(value) {
  if (!Array.isArray(value)) fail('clients must be an array');
  const ids = new Set();
  const emails = new Set();
  const out = [];
  for (const c of value) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) fail('each client must be an object');
    if (typeof c.id !== 'string' || !UUID_RE.test(c.id)) fail('each client id must be a UUID');
    if (typeof c.email !== 'string' || !EMAIL_RE.test(c.email)) fail('each client email must be a valid stats id');
    if (ids.has(c.id.toLowerCase())) fail('duplicate client id');
    if (emails.has(c.email.toLowerCase())) fail('duplicate client email');
    ids.add(c.id.toLowerCase());
    emails.add(c.email.toLowerCase());
    out.push({ id: c.id, level: 0, email: c.email });
  }
  return out;
}

// Input shape (see docs/ARCHITECTURE.md §5 and the Phase 3 handoff):
// { transports: ['ws','xhttp'], clients: [{id, email}], wsPort, xhttpPort,
//   apiPort, logLevel }. Ports/logLevel have defaults; transports/clients
// are required. Returns the config object; buildXrayConfigJson returns the
// deterministic JSON string (fixed key order, no trailing newline).
//
// `testOnlyAllowLoopback` is a TEST-ONLY seam (default false, never set
// from environment, config files, or user input): when true, the freedom
// outbound permits only loopback destinations so local E2E tests can use
// a 127.0.0.2 target. Xray's default freedom safety policy blocks
// private/reserved targets for VLESS traffic, so local end-to-end tests
// against a loopback target need an explicit allow rule for 127.0.0.0/8.
// Production configs MUST keep empty freedom
// shortcut: test-only loopback allow exists solely for local E2E tests;
// remove it (upgrade) if any production path ever needs private targets,
// which must instead be an explicit, reviewed config change.
// settings (the default block stays). Only test code passes this flag,
// via the manager's allowLoopbackForTests option.
function buildXrayConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('input must be an object');
  const transports = validateTransports(input.transports);
  const clients = validateClients(input.clients);
  const wsPort = input.wsPort === undefined ? DEFAULT_WS_PORT : validatePort(input.wsPort, 'wsPort');
  const xhttpPort = input.xhttpPort === undefined ? DEFAULT_XHTTP_PORT : validatePort(input.xhttpPort, 'xhttpPort');
  const apiPort = input.apiPort === undefined ? DEFAULT_API_PORT : validatePort(input.apiPort, 'apiPort');
  const ports = new Set([wsPort, xhttpPort, apiPort]);
  if (transports.includes('ws') && transports.includes('xhttp') && wsPort === xhttpPort) {
    fail('wsPort and xhttpPort must differ');
  }
  if (ports.size !== 3) fail('wsPort, xhttpPort and apiPort must all differ');
  const logLevel = input.logLevel === undefined ? 'warning' : input.logLevel;
  if (typeof logLevel !== 'string' || !LOG_LEVELS.has(logLevel)) fail('logLevel is invalid');
  const testOnlyAllowLoopback = input.testOnlyAllowLoopback === undefined
    ? false : input.testOnlyAllowLoopback;
  if (typeof testOnlyAllowLoopback !== 'boolean') fail('testOnlyAllowLoopback must be a boolean');

  const inbounds = [];
  if (transports.includes('ws')) {
    inbounds.push({
      port: wsPort,
      listen: LOOPBACK,
      protocol: 'vless',
      settings: { clients, decryption: 'none' },
      streamSettings: {
        method: 'websocket',
        security: 'none',
        wsSettings: { path: WS_PATH },
      },
    });
  }
  if (transports.includes('xhttp')) {
    inbounds.push({
      port: xhttpPort,
      listen: LOOPBACK,
      protocol: 'vless',
      settings: { clients, decryption: 'none' },
      streamSettings: {
        method: 'xhttp',
        security: 'none',
        xhttpSettings: { path: XHTTP_PATH, mode: XHTTP_MODE },
      },
    });
  }
  // Stats API: dokodemo-door on loopback only; routing sends api-tagged
  // traffic to the implicit api outbound (see ARCHITECTURE.md §5).
  inbounds.push({
    port: apiPort,
    listen: LOOPBACK,
    protocol: 'dokodemo-door',
    settings: { address: LOOPBACK },
    tag: 'api',
  });

  return {
    log: { loglevel: logLevel },
    inbounds,
    outbounds: [{
      protocol: 'freedom',
      tag: 'direct',
      settings: testOnlyAllowLoopback
        ? { finalRules: [{ action: 'allow', network: 'tcp', ip: ['127.0.0.0/8'] }] }
        : {},
    }],
    stats: {},
    policy: { levels: { 0: { statsUserUplink: true, statsUserDownlink: true } } },
    api: { tag: 'api', services: ['StatsService'] },
    routing: { rules: [{ type: 'field', inboundTag: ['api'], outboundTag: 'api' }] },
  };
}

function buildXrayConfigJson(input) {
  return JSON.stringify(buildXrayConfig(input));
}

// Redact UUID-shaped values from config text before it reaches any log.
const UUID_TEXT_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
function redactConfigText(text) {
  return String(text).replace(UUID_TEXT_RE, '[redacted-uuid]');
}

module.exports = {
  buildXrayConfig,
  buildXrayConfigJson,
  redactConfigText,
  WS_PATH,
  XHTTP_PATH,
  XHTTP_MODE,
  DEFAULT_WS_PORT,
  DEFAULT_XHTTP_PORT,
  DEFAULT_API_PORT,
  LOOPBACK,
};
