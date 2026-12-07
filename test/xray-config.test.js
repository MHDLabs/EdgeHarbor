'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  buildXrayConfig, buildXrayConfigJson, redactConfigText,
  WS_PATH, XHTTP_PATH, DEFAULT_WS_PORT, DEFAULT_XHTTP_PORT, DEFAULT_API_PORT,
} = require('../src/xray-config');

function client(overrides = {}) {
  return { id: crypto.randomUUID(), email: 'u-abc123@edgeharbor.invalid', ...overrides };
}

function input(overrides = {}) {
  return {
    transports: ['ws', 'xhttp'],
    clients: [client()],
    wsPort: 21001, xhttpPort: 21002, apiPort: 21003,
    ...overrides,
  };
}

test('generates loopback-only WS+XHTTP inbounds, api inbound, stats and policy', () => {
  const cfg = buildXrayConfig(input());
  assert.equal(cfg.log.loglevel, 'warning');
  assert.equal(cfg.inbounds.length, 3);
  for (const inbound of cfg.inbounds) {
    assert.equal(inbound.listen, '127.0.0.1');
    assert.doesNotMatch(JSON.stringify(cfg), /0\.0\.0\.0/);
  }
  const [ws, xhttp, api] = cfg.inbounds;
  assert.equal(ws.protocol, 'vless');
  assert.equal(ws.port, 21001);
  assert.equal(ws.streamSettings.method, 'websocket');
  assert.equal(ws.streamSettings.security, 'none');
  assert.deepEqual(ws.streamSettings.wsSettings, { path: WS_PATH });
  assert.equal(ws.settings.decryption, 'none');
  assert.equal(ws.settings.clients.length, 1);
  assert.equal(xhttp.streamSettings.method, 'xhttp');
  assert.deepEqual(xhttp.streamSettings.xhttpSettings, { path: XHTTP_PATH, mode: 'packet-up' });
  assert.equal(api.protocol, 'dokodemo-door');
  assert.equal(api.tag, 'api');
  assert.deepEqual(api.settings, { address: '127.0.0.1' });
  assert.deepEqual(cfg.stats, {});
  assert.equal(cfg.policy.levels[0].statsUserUplink, true);
  assert.equal(cfg.policy.levels[0].statsUserDownlink, true);
  assert.equal(cfg.policy.levels[0].statsUserOnline, undefined);
  assert.deepEqual(cfg.api, { tag: 'api', services: ['StatsService'] });
  assert.deepEqual(cfg.routing.rules, [{ type: 'field', inboundTag: ['api'], outboundTag: 'api' }]);
  assert.deepEqual(cfg.outbounds, [{ protocol: 'freedom', tag: 'direct', settings: {} }]);
  assert.equal(cfg.dns, undefined, 'no dns object: DNS behaviour is unclaimed');
  assert.doesNotMatch(JSON.stringify(cfg), /"network"/, 'legacy network naming is never emitted');
});

test('WS-only and XHTTP-only configs are independent; defaults apply', () => {
  const wsOnly = buildXrayConfig(input({ transports: ['ws'] }));
  assert.equal(wsOnly.inbounds.length, 2);
  assert.equal(wsOnly.inbounds[0].streamSettings.method, 'websocket');
  const xhttpOnly = buildXrayConfig(input({ transports: ['xhttp'] }));
  assert.equal(xhttpOnly.inbounds.length, 2);
  assert.equal(xhttpOnly.inbounds[0].streamSettings.method, 'xhttp');
  const defaults = buildXrayConfig({ transports: ['ws'], clients: [] });
  assert.equal(defaults.inbounds[0].port, DEFAULT_WS_PORT);
  assert.equal(defaults.inbounds[1].port, DEFAULT_API_PORT);
  assert.equal(DEFAULT_XHTTP_PORT, 18082);
});

test('freedom outbound blocks private targets by default; loopback allow is test-only', () => {
  const cfg = buildXrayConfig(input());
  assert.deepEqual(cfg.outbounds[0].settings, {});
  const testCfg = buildXrayConfig(input({ testOnlyAllowLoopback: true }));
  assert.deepEqual(testCfg.outbounds[0].settings, {
    finalRules: [{ action: 'allow', network: 'tcp', ip: ['127.0.0.0/8'] }],
  });
  assert.throws(() => buildXrayConfig(input({ testOnlyAllowLoopback: 'yes' })), /testOnlyAllowLoopback/);
});

test('output is deterministic for fixed input', () => {
  const fixed = input();
  const a = buildXrayConfigJson(fixed);
  const b = buildXrayConfigJson(fixed);
  assert.equal(a, b);
  assert.equal(JSON.parse(a).inbounds[0].settings.clients[0].email, 'u-abc123@edgeharbor.invalid');
});

test('invalid inputs are rejected: UUID, email, transports, ports, duplicates', () => {
  assert.throws(() => buildXrayConfig(input({ clients: [client({ id: 'not-a-uuid' })] })), /UUID/);
  assert.throws(() => buildXrayConfig(input({ clients: [client({ id: 'zzzzzzzz-2222-4333-8444-555555555555' })] })), /UUID/);
  assert.throws(() => buildXrayConfig(input({ clients: [client({ email: 'no-at-sign' })] })), /email/);
  assert.throws(() => buildXrayConfig(input({ clients: [client({ email: 'a>>>b@example.invalid' })] })), /email/);
  assert.throws(() => buildXrayConfig(input({ clients: [client({ email: 'a b@example.invalid' })] })), /email/);
  assert.throws(() => buildXrayConfig(input({ clients: [client(), client()] })), /duplicate/);
  const c1 = client();
  assert.throws(() => buildXrayConfig(input({ clients: [c1, { id: crypto.randomUUID(), email: c1.email }] })), /duplicate/);
  assert.throws(() => buildXrayConfig(input({ transports: [] })), /transports/);
  assert.throws(() => buildXrayConfig(input({ transports: ['grpc'] })), /transports/);
  assert.throws(() => buildXrayConfig(input({ transports: ['ws', 'ws'] })), /transports/);
  assert.throws(() => buildXrayConfig(input({ wsPort: 80 })), /wsPort/);
  assert.throws(() => buildXrayConfig(input({ apiPort: 70000 })), /apiPort/);
  assert.throws(() => buildXrayConfig(input({ wsPort: 21002 })), /differ/);
  assert.throws(() => buildXrayConfig(input({ logLevel: 'verbose' })), /logLevel/);
  assert.throws(() => buildXrayConfig(input({ clients: 'x' })), /clients/);
  assert.throws(() => buildXrayConfig(null), /input/);
});

test('client level is always 0 regardless of input', () => {
  const cfg = buildXrayConfig(input({ clients: [client({ level: 5 })] }));
  assert.equal(cfg.inbounds[0].settings.clients[0].level, 0);
});

test('redactConfigText removes UUIDs but keeps structure', () => {
  const id = crypto.randomUUID();
  const text = `config for ${id} and port 21001`;
  const redacted = redactConfigText(text);
  assert.doesNotMatch(redacted, new RegExp(id));
  assert.match(redacted, /\[redacted-uuid\]/);
  assert.match(redacted, /21001/);
});
