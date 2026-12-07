'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  primaryEndpointFromBaseUrl, profileEndpoints, buildVlessUri, generateProfiles,
} = require('../src/subscriptions');

const UUID = '11111111-2222-3333-4444-555555555555';

test('primary endpoint: https defaults to 443 + TLS + SNI; http keeps its port and no TLS', () => {
  assert.deepEqual(primaryEndpointFromBaseUrl('https://example.com'), {
    label: 'primary', host: 'example.com', port: 443, tls: true, sni: 'example.com', hostHeader: 'example.com',
  });
  const dev = primaryEndpointFromBaseUrl('http://127.0.0.1:3000');
  assert.equal(dev.port, 3000);
  assert.equal(dev.tls, false);
  assert.equal(dev.sni, null);
  assert.equal(primaryEndpointFromBaseUrl('https://example.com:8443').port, 8443);
});

test('VLESS URI: exact field shapes, percent-encoded path, fragment, host vs sni kept distinct', () => {
  const ep = {
    label: 'primary', host: 'example.com', port: 443, tls: true, sni: 'sni.example.com', hostHeader: 'host.example.com',
  };
  const ws = buildVlessUri({ uuid: UUID, endpoint: ep, transport: 'ws', displayName: 'Ali Test' });
  assert.equal(ws, 'vless://11111111-2222-3333-4444-555555555555@example.com:443?encryption=none&security=tls&sni=sni.example.com&type=ws&host=host.example.com&path=%2Fws#Ali%20Test');
  assert.doesNotMatch(ws, /flow=/);
  const xh = buildVlessUri({ uuid: UUID, endpoint: ep, transport: 'xhttp', displayName: 'Ali' });
  assert.match(xh, /type=xhttp/);
  assert.match(xh, /mode=packet-up/);
  assert.match(xh, /path=%2Fxhttp/);
  const plain = buildVlessUri({
    uuid: UUID, endpoint: { label: 'primary', host: '127.0.0.1', port: 3000, tls: false, sni: null, hostHeader: '127.0.0.1' }, transport: 'ws', displayName: 'Dev',
  });
  assert.match(plain, /security=none/);
  assert.doesNotMatch(plain, /sni=/);
  assert.throws(() => buildVlessUri({ uuid: 'not-a-uuid', endpoint: ep, transport: 'ws', displayName: 'x' }), /invalid uuid/);
});

test('generateProfiles: base64 round-trips, Mihomo YAML shapes + escaping, sing-box is WS-only', () => {
  const endpoints = [
    { label: 'primary', host: 'example.com', port: 443, tls: true, sni: 'example.com', hostHeader: 'example.com' },
    { label: 'second', host: 'second.example.com', port: 443, tls: true, sni: 'second.example.com', hostHeader: 'second.example.com' },
  ];
  const out = generateProfiles({ uuid: UUID, displayName: 'Ali "Q"', endpoints, transports: ['ws', 'xhttp'] });
  assert.equal(out.uris.length, 4);
  const decoded = Buffer.from(out.base64, 'base64').toString('utf8');
  assert.equal(decoded, out.uris.join('\n'));
  assert.doesNotMatch(out.base64, /\r/);
  // Mihomo: both networks, xhttp-opts with packet-up, name escaped as JSON string.
  assert.match(out.mihomo, /network: ws/);
  assert.match(out.mihomo, /network: xhttp/);
  assert.match(out.mihomo, /mode: "packet-up"/);
  assert.match(out.mihomo, /name: "Ali \\"Q\\""/);
  assert.match(out.mihomo, /ws-opts:\n      path: "\/ws"/);
  assert.match(out.mihomo, /xhttp-opts:\n      path: "\/xhttp"/);
  // sing-box: exactly the WS entries, parsed JSON, no xhttp anywhere.
  const singbox = JSON.parse(out.singbox);
  assert.equal(singbox.outbounds.length, 2);
  for (const o of singbox.outbounds) {
    assert.equal(o.type, 'vless');
    assert.equal(o.transport.type, 'ws');
    assert.equal(o.uuid, UUID);
    assert.equal(o.tls.enabled, true);
  }
  assert.doesNotMatch(out.singbox, /xhttp/);

  // XHTTP-only transports: sing-box output is empty (no faked WS entries).
  const xonly = generateProfiles({ uuid: UUID, displayName: 'Ali', endpoints, transports: ['xhttp'] });
  assert.equal(JSON.parse(xonly.singbox).outbounds.length, 0);
  assert.doesNotMatch(xonly.mihomo, /network: ws/);
  // WS-only transports: no xhttp in any output.
  const wonly = generateProfiles({ uuid: UUID, displayName: 'Ali', endpoints, transports: ['ws'] });
  assert.doesNotMatch(wonly.mihomo, /xhttp/);
  assert.equal(wonly.uris.length, 2);
});

test('generateProfiles refuses to emit a dummy node: no endpoints / no transports throw', () => {
  const ep = { label: 'primary', host: 'example.com', port: 443, tls: true, sni: 'example.com', hostHeader: 'example.com' };
  assert.throws(() => generateProfiles({ uuid: UUID, displayName: 'x', endpoints: [], transports: ['ws'] }), /no endpoints/);
  assert.throws(() => generateProfiles({ uuid: UUID, displayName: 'x', endpoints: [ep], transports: [] }), /no transports/);
});

test('profileEndpoints: primary first, disabled manual endpoints omitted, TLS/IP sni rules', () => {
  const rows = [
    { name: 'off', host: 'off.example.com', port: 443, tls: true, sni: 'off.example.com', hostHeader: 'off.example.com', enabled: false },
    { name: 'ip', host: '203.0.113.10', port: 443, tls: true, sni: 'sni.example.com', hostHeader: '203.0.113.10', enabled: true },
  ];
  const eps = profileEndpoints('https://example.com', rows);
  assert.equal(eps.length, 2);
  assert.equal(eps[0].label, 'primary');
  assert.equal(eps[1].host, '203.0.113.10');
  assert.equal(eps[1].sni, 'sni.example.com');
});
