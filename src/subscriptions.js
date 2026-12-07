'use strict';
// Subscription profile generation (pure). Security/tls parameters reflect
// what the CLIENT sees at PUBLIC_BASE_URL (TLS terminated at the ingress),
// never the loopback Xray inbounds. Only verified fields are emitted:
// - VLESS URI params per the de-facto share-link table (research-xray
//   §2): encryption, security, sni, type, host, path, mode (xhttp only).
//   No flow on ws/xhttp, no REALITY/Vision/gRPC params, no allowInsecure.
// - Mihomo YAML per clash docs (research §3a): ws-opts / xhttp-opts,
//   XHTTP only for Mihomo >= 1.19.22 (stated in the compatibility
//   matrix, not in the output). YAML is hand-rolled with JSON string
//   quoting, which is valid double-quoted YAML scalar escaping.
// - sing-box JSON per official docs (research §3b): WebSocket ONLY.
//   XHTTP is unsupported by stock sing-box, so XHTTP endpoints are
//   omitted from sing-box output entirely — never emitted as an xhttp
//   transport, never faked as WS when WS is not an enabled transport.
const net = require('node:net');

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const WS_PATH = '/ws';
const XHTTP_PATH = '/xhttp';
const XHTTP_MODE = 'packet-up';

function primaryEndpointFromBaseUrl(publicBaseUrl) {
  const u = new URL(publicBaseUrl);
  const tls = u.protocol === 'https:';
  const host = u.hostname;
  const port = u.port ? Number(u.port) : (tls ? 443 : 80);
  return {
    label: 'primary',
    host,
    port,
    tls,
    sni: tls && !net.isIP(host) ? host : null,
    hostHeader: host,
  };
}

// Profile endpoints: the PUBLIC_BASE_URL primary first, then enabled
// manual endpoints in admin order. Disabled manual endpoints are omitted.
function profileEndpoints(publicBaseUrl, endpointRows) {
  const out = [primaryEndpointFromBaseUrl(publicBaseUrl)];
  for (const row of endpointRows || []) {
    if (!row.enabled) continue;
    out.push({
      label: row.name,
      host: row.host,
      port: row.port,
      tls: row.tls,
      sni: row.tls ? (row.sni || (net.isIP(row.host) ? null : row.host)) : null,
      hostHeader: row.hostHeader || row.host,
    });
  }
  return out;
}

function hostPart(host) {
  return net.isIP(host) === 6 ? `[${host}]` : host;
}

function buildVlessUri({ uuid, endpoint, transport, displayName }) {
  if (!UUID_RE.test(uuid)) throw new Error('invalid uuid for profile');
  if (transport !== 'ws' && transport !== 'xhttp') throw new Error('invalid transport for profile');
  const params = new URLSearchParams();
  params.set('encryption', 'none');
  params.set('security', endpoint.tls ? 'tls' : 'none');
  if (endpoint.tls && endpoint.sni) params.set('sni', endpoint.sni);
  params.set('type', transport);
  params.set('host', endpoint.hostHeader);
  params.set('path', transport === 'ws' ? WS_PATH : XHTTP_PATH);
  if (transport === 'xhttp') params.set('mode', XHTTP_MODE);
  return `vless://${uuid}@${hostPart(endpoint.host)}:${endpoint.port}?${params.toString()}#${encodeURIComponent(displayName)}`;
}

function yamlQuote(value) {
  return JSON.stringify(String(value));
}

function mihomoProxy({ name, endpoint, transport, uuid }) {
  const lines = [
    `  - name: ${yamlQuote(name)}`,
    '    type: vless',
    `    server: ${yamlQuote(endpoint.host)}`,
    `    port: ${endpoint.port}`,
    `    uuid: ${yamlQuote(uuid)}`,
    '    encryption: ""',
    '    udp: true',
    `    tls: ${endpoint.tls ? 'true' : 'false'}`,
  ];
  if (endpoint.tls && endpoint.sni) lines.push(`    servername: ${yamlQuote(endpoint.sni)}`);
  if (transport === 'ws') {
    lines.push(
      '    network: ws',
      '    ws-opts:',
      `      path: ${yamlQuote(WS_PATH)}`,
      '      headers:',
      `        Host: ${yamlQuote(endpoint.hostHeader)}`,
    );
  } else {
    lines.push(
      '    network: xhttp',
      '    xhttp-opts:',
      `      path: ${yamlQuote(XHTTP_PATH)}`,
      `      host: ${yamlQuote(endpoint.hostHeader)}`,
      `      mode: ${yamlQuote(XHTTP_MODE)}`,
    );
  }
  return lines.join('\n');
}

function singboxOutbound({ name, endpoint, uuid }) {
  const outbound = {
    type: 'vless',
    tag: name,
    server: endpoint.host,
    server_port: endpoint.port,
    uuid,
    tls: { enabled: endpoint.tls },
    transport: {
      type: 'ws',
      path: WS_PATH,
      headers: { Host: endpoint.hostHeader },
    },
  };
  if (endpoint.tls && endpoint.sni) outbound.tls.server_name = endpoint.sni;
  return outbound;
}

// Generate every profile. Throws when there is nothing honest to emit
// (no endpoints / no transports) so callers return an explicit error
// instead of a dummy node.
function generateProfiles({ uuid, displayName, endpoints, transports }) {
  if (!UUID_RE.test(uuid)) throw new Error('invalid uuid for profile');
  if (!Array.isArray(endpoints) || endpoints.length === 0) throw new Error('no endpoints available');
  if (!Array.isArray(transports) || transports.length === 0) throw new Error('no transports enabled');
  const name = typeof displayName === 'string' && displayName.trim() ? displayName.trim() : 'EdgeHarbor';
  const uris = [];
  const mihomoParts = [];
  const singboxOutbounds = [];
  for (const endpoint of endpoints) {
    const label = endpoint.label && endpoint.label !== 'primary' ? ` (${endpoint.label})` : '';
    const entryName = `${name}${label}`;
    for (const transport of transports) {
      const uri = buildVlessUri({ uuid, endpoint, transport, displayName: entryName });
      uris.push(uri);
      mihomoParts.push(mihomoProxy({ name: entryName, endpoint, transport, uuid }));
      if (transport === 'ws') singboxOutbounds.push(singboxOutbound({ name: entryName, endpoint, uuid }));
    }
  }
  const base64 = Buffer.from(uris.join('\n'), 'utf8').toString('base64');
  const mihomo = `proxies:\n${mihomoParts.join('\n')}\n`;
  const singbox = JSON.stringify({ outbounds: singboxOutbounds }, null, 2);
  return { uris, base64, mihomo, singbox };
}

module.exports = {
  primaryEndpointFromBaseUrl,
  profileEndpoints,
  buildVlessUri,
  generateProfiles,
  WS_PATH,
  XHTTP_PATH,
  XHTTP_MODE,
};
