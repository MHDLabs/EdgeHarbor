'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {
  parseDgst, sha256Hex, extractXrayExecutable, downloadBuffer, ensureBinary,
  validateExistingBinary, XRAY_VERSION, XRAY_SHA256,
} = require('../src/xray-binary');
const { pinnedBinary, freePort } = require('./xray-e2e-helpers');

// Minimal ZIP writer for tests (stored + deflate). CRC fields are zero:
// the reader under test does not verify CRC because the production path
// verifies the whole ZIP's SHA-256 before extraction.
function buildZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data, method } of entries) {
    const raw = method === 8 ? zlib.deflateRawSync(data) : data;
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(raw.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, raw);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(raw.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += local.length + nameBuf.length + raw.length;
  }
  const cdStart = offset;
  const cd = Buffer.concat(central);
  chunks.push(cd);
  offset += cd.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdStart, 16);
  chunks.push(eocd);
  return Buffer.concat(chunks);
}

test('parseDgst reads the observed .dgst format and rejects malformed input', () => {
  const dgst = 'MD5= 17349769d85d6d0c5043b25c30da9673\n'
    + 'SHA1= 4b9d50003e0ba1b67b375bfd0a51019c50a26f57\n'
    + `SHA2-256= ${XRAY_SHA256}\n`
    + 'SHA2-512= 9eb4e81887342a1a01de651bf31e8496817640c7e70c9f1b899a2c99432a305b0802415d80ab78f5628b380a5e2186dd04e3d16f168a1d1c05295af6623fac6d\n';
  assert.equal(parseDgst(dgst), XRAY_SHA256);
  assert.throws(() => parseDgst('MD5= abc\n'), /SHA2-256/);
  assert.throws(() => parseDgst('SHA2-256= xyz\n'), /SHA2-256/);
  assert.throws(() => parseDgst('SHA2-256= ' + 'a'.repeat(63) + '\n'), /SHA2-256/);
  assert.throws(() => parseDgst(null), /not text/);
});

test('sha256Hex matches a known vector', () => {
  assert.equal(sha256Hex(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('extractXrayExecutable extracts only the xray entry (deflate and stored)', () => {
  const exe = Buffer.from('#!/bin/sh\necho fake-xray');
  const zip = buildZip([
    { name: 'README.md', data: Buffer.from('docs'), method: 0 },
    { name: 'xray', data: exe, method: 8 },
    { name: 'geoip.dat', data: Buffer.from('geo'), method: 0 },
  ]);
  assert.deepEqual(extractXrayExecutable(zip), exe);
  const stored = buildZip([{ name: 'xray', data: exe, method: 0 }]);
  assert.deepEqual(extractXrayExecutable(stored), exe);
});

test('extractXrayExecutable rejects traversal, duplicates, missing and bad entries', () => {
  const exe = Buffer.from('x');
  assert.throws(() => extractXrayExecutable(buildZip([
    { name: '../evil', data: exe, method: 0 }, { name: 'xray', data: exe, method: 0 },
  ])), /unsafe/);
  assert.throws(() => extractXrayExecutable(buildZip([
    { name: 'xray', data: exe, method: 0 }, { name: 'xray', data: exe, method: 0 },
  ])), /duplicate/);
  assert.throws(() => extractXrayExecutable(buildZip([{ name: 'other', data: exe, method: 0 }])), /no xray entry/);
  assert.throws(() => extractXrayExecutable(buildZip([{ name: 'xray', data: exe, method: 99 }])), /unsupported/);
  assert.throws(() => extractXrayExecutable(Buffer.from('not a zip at all..............')), /end-of-central-directory/);
  const zip = buildZip([{ name: 'xray', data: exe, method: 0 }]);
  assert.throws(() => extractXrayExecutable(zip.subarray(0, zip.length - 10)), /truncated|malformed|end-of-central/);
});

test('downloadBuffer follows redirects on loopback and refuses plain http elsewhere', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redir') { res.writeHead(302, { location: '/file' }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end('payload-bytes');
  });
  const port = await freePort();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  try {
    const body = await downloadBuffer(`http://127.0.0.1:${port}/redir`);
    assert.equal(body.toString(), 'payload-bytes');
    await assert.rejects(() => downloadBuffer('http://example.invalid/file'), /https/);
  } finally {
    server.close();
  }
});

const BIN = pinnedBinary();
const skipNoBin = BIN ? false : 'pinned Xray binary absent from /tmp (local fixture only)';

function fixtureServer(zipBytes, { tamper = false, status = 200 } = {}) {
  let requests = 0;
  const digest = sha256Hex(zipBytes);
  const server = http.createServer((req, res) => {
    requests += 1;
    if (status !== 200) { res.writeHead(status); res.end(); return; }
    if (req.url === '/Xray-linux-64.zip') {
      const body = tamper ? Buffer.from(zipBytes) : zipBytes;
      if (tamper) body[100] ^= 0xff;
      res.writeHead(200, { 'content-type': 'application/zip' });
      res.end(body);
      return;
    }
    if (req.url === '/Xray-linux-64.zip.dgst') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`SHA2-256= ${digest}\n`);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return { server, get requests() { return requests; } };
}

test('ensureBinary downloads, verifies, extracts and caches via a fixture server', { skip: skipNoBin }, async () => {
  const zipBytes = fs.readFileSync('/tmp/edgeharbor-xray-pin/Xray-linux-64.zip');
  const fx = fixtureServer(zipBytes);
  const port = await freePort();
  await new Promise((r) => fx.server.listen(port, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-bin-test-'));
  const binDir = path.join(dir, 'bin');
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const first = await ensureBinary({ binDir, baseUrl });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.version, XRAY_VERSION);
    assert.equal(first.source, 'downloaded');
    assert.equal(fs.statSync(first.path).mode & 0o777, 0o700);
    const before = fx.requests;
    const second = await ensureBinary({ binDir, baseUrl });
    assert.equal(second.ok, true);
    assert.equal(second.source, 'cached');
    assert.equal(second.path, first.path);
    assert.equal(fx.requests, before, 'cached binary must not re-download');
    const checked = await validateExistingBinary(first.path);
    assert.equal(checked.ok, true);
  } finally {
    fx.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureBinary refuses a checksum mismatch and leaves no executable', { skip: skipNoBin }, async () => {
  const zipBytes = fs.readFileSync('/tmp/edgeharbor-xray-pin/Xray-linux-64.zip');
  const { server } = fixtureServer(zipBytes, { tamper: true });
  const port = await freePort();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-bin-test-'));
  try {
    const result = await ensureBinary({ binDir: path.join(dir, 'bin'), baseUrl: `http://127.0.0.1:${port}` });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'checksum-mismatch');
    assert.equal(fs.existsSync(path.join(dir, 'bin', 'xray')), false);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureBinary reports download failure explicitly and leaves no executable', async () => {
  const { server } = fixtureServer(Buffer.alloc(0), { status: 404 });
  const port = await freePort();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-bin-test-'));
  try {
    const result = await ensureBinary({ binDir: path.join(dir, 'bin'), baseUrl: `http://127.0.0.1:${port}` });
    assert.equal(result.ok, false);
    assert.equal(fs.existsSync(path.join(dir, 'bin', 'xray')), false);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureBinary honours disabled and provisioned-path validation', { skip: skipNoBin }, async () => {
  assert.deepEqual(await ensureBinary({ enabled: false }), { ok: false, reason: 'disabled' });
  const ok = await ensureBinary({ binPath: BIN });
  assert.equal(ok.ok, true);
  assert.equal(ok.source, 'provisioned');
  assert.equal(ok.version, XRAY_VERSION);
  const missing = await ensureBinary({ binPath: '/tmp/edgeharbor-no-such-binary-xyz' });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'provisioned-binary-invalid');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeharbor-bin-test-'));
  const textFile = path.join(dir, 'not-xray');
  fs.writeFileSync(textFile, 'hello');
  try {
    const bad = await ensureBinary({ binPath: textFile });
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, 'provisioned-binary-invalid');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
