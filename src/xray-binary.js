'use strict';
// Official Xray binary acquisition: download the pinned release ZIP plus its
// .dgst file over HTTPS, verify SHA-256 byte-for-byte against the .dgst,
// extract ONLY the xray executable (stdlib ZIP reader, no dependency, no
// shell-out), and install it with 0700 permissions. Any failure leaves no
// partial executable behind and reports unavailable honestly — the control
// plane must never pretend Xray runs.
//
// Pin evidence (re-checked 2026-12-07, 18:10 UTC): v26.11.9 is the Latest
// stable tag on https://github.com/XTLS/Xray-core/releases/tag/v26.11.9
// (9 Nov 2026, commit 676eaf6). The .dgst fetched from the same tag lists
// SHA2-256=b651f7e1... (see XRAY_SHA256 below); sha256sum of the downloaded
// Xray-linux-64.zip matched it exactly. The .dgst format is four lines of
// "ALG= hex" with no filename. The linux-arm64 asset name was NOT visible
// in the crawled tag page, so only linux-64 (x64) is supported here; the
// arm64 filename is never guessed. If the tag is withdrawn or superseded,
// this pin must be re-checked and XRAY_SHA256 replaced from the new .dgst.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');

const XRAY_VERSION = '26.11.9';
const XRAY_ASSET = 'Xray-linux-64.zip';
const XRAY_SHA256 = 'b651f7e1d9966ee2c1b1ee1bf8b52c72771824d3065dce96bbc8bcc19ed95f82';
const XRAY_DOWNLOAD_BASE = 'https://github.com/XTLS/Xray-core/releases/download/v26.11.9';
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 128 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60000;
const VERSION_TIMEOUT_MS = 10000;

function getDefaultBinDir() {
  return path.join(os.tmpdir(), 'edgeharbor-xray');
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

// Parse the .dgst format observed on 2026-12-07: lines "SHA2-256= <hex>"
// (plus MD5/SHA1/SHA2-512 lines). The SHA2-256 value is required.
function parseDgst(text) {
  if (typeof text !== 'string') throw new Error('dgst is not text');
  for (const line of text.split(/\r?\n/)) {
    const m = /^SHA2-256=\s*([0-9a-fA-F]{64})\s*$/.exec(line.trim());
    if (m) return m[1].toLowerCase();
  }
  throw new Error('dgst has no SHA2-256 line');
}

function downloadBuffer(urlText, { timeoutMs = DOWNLOAD_TIMEOUT_MS, maxBytes = MAX_DOWNLOAD_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    let redirects = 0;
    function fetchOne(current) {
      let url;
      try { url = new URL(current); } catch { reject(new Error('invalid download URL')); return; }
      // HTTPS only, except loopback http (used by tests with a local server).
      const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]';
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
        reject(new Error('download URL must be https'));
        return;
      }
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.get(url, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          redirects += 1;
          if (redirects > 5) { reject(new Error('too many download redirects')); return; }
          fetchOne(new URL(res.headers.location, url).toString());
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`download failed with status ${res.statusCode}`));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) { req.destroy(new Error('download exceeds size limit')); return; }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      });
      req.setTimeout(timeoutMs, () => req.destroy(new Error('download timed out')));
      req.on('error', reject);
    }
    fetchOne(urlText);
  });
}

// Minimal strict ZIP reader (stored + deflate entries only). Extracts the
// single entry named exactly "xray" and nothing else; rejects traversal
// names, duplicate xray entries, unsupported methods, and oversized entries.
function extractXrayExecutable(zipBuffer) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) throw new Error('zip too small');
  // Find End Of Central Directory by scanning the tail (max comment 65535).
  let eocd = -1;
  const scanStart = Math.max(0, zipBuffer.length - (65557));
  for (let i = zipBuffer.length - 22; i >= scanStart; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip end-of-central-directory not found');
  const totalEntries = zipBuffer.readUInt16LE(eocd + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocd + 16);
  if (totalEntries === 0) throw new Error('zip has no entries');
  let offset = cdOffset;
  let found = null;
  for (let n = 0; n < totalEntries; n += 1) {
    if (offset + 46 > zipBuffer.length || zipBuffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('zip central directory is malformed');
    }
    const method = zipBuffer.readUInt16LE(offset + 10);
    const compressedSize = zipBuffer.readUInt32LE(offset + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(offset + 24);
    const nameLen = zipBuffer.readUInt16LE(offset + 28);
    const extraLen = zipBuffer.readUInt16LE(offset + 30);
    const commentLen = zipBuffer.readUInt16LE(offset + 32);
    const localOffset = zipBuffer.readUInt32LE(offset + 42);
    const name = zipBuffer.toString('utf8', offset + 46, offset + 46 + nameLen);
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) {
      throw new Error('zip entry name is unsafe');
    }
    if (name === 'xray') {
      if (found) throw new Error('zip has duplicate xray entries');
      found = { method, compressedSize, uncompressedSize, localOffset };
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  if (!found) throw new Error('zip has no xray entry');
  if (found.compressedSize > MAX_DOWNLOAD_BYTES) throw new Error('xray entry is too large');
  if (found.uncompressedSize > MAX_EXTRACTED_BYTES) throw new Error('xray entry is too large');
  const local = found.localOffset;
  if (local + 30 > zipBuffer.length || zipBuffer.readUInt32LE(local) !== 0x04034b50) {
    throw new Error('zip local header is malformed');
  }
  const localNameLen = zipBuffer.readUInt16LE(local + 26);
  const localExtraLen = zipBuffer.readUInt16LE(local + 28);
  const dataStart = local + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + found.compressedSize;
  if (dataEnd > zipBuffer.length) throw new Error('zip entry is truncated');
  const raw = zipBuffer.subarray(dataStart, dataEnd);
  let out;
  if (found.method === 0) out = Buffer.from(raw);
  else if (found.method === 8) out = zlib.inflateRawSync(raw);
  else throw new Error('xray entry uses an unsupported compression method');
  if (out.length !== found.uncompressedSize) throw new Error('xray entry size mismatch');
  return out;
}

function runVersion(binPath) {
  return new Promise((resolve) => {
    execFile(binPath, ['version'], { timeout: VERSION_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
      if (err) { resolve({ ok: false, reason: 'version-check-failed' }); return; }
      const text = String(stdout || '');
      if (text.includes(`Xray ${XRAY_VERSION}`)) resolve({ ok: true, version: XRAY_VERSION, raw: text.trim().split('\n')[0] });
      else resolve({ ok: false, reason: 'version-mismatch' });
    });
  });
}

async function validateExistingBinary(binPath) {
  let st;
  try { st = await fs.promises.stat(binPath); } catch { return { ok: false, reason: 'binary-missing' }; }
  if (!st.isFile()) return { ok: false, reason: 'binary-not-a-file' };
  try { await fs.promises.access(binPath, fs.constants.X_OK); }
  catch { return { ok: false, reason: 'binary-not-executable' }; }
  const checked = await runVersion(binPath);
  if (!checked.ok) return { ok: false, reason: checked.reason };
  return { ok: true, path: binPath, version: checked.version };
}

// Acquire a verified Xray binary. Never throws for expected failures: it
// returns {ok:false, reason} so the caller can report unavailable honestly.
// `baseUrl` is an internal test seam (local fixture server); production
// callers must leave it unset so downloads come only from GitHub releases.
// shortcut: the pinned version/asset/hash are constants verified 2026-12-07,
// not a live lookup. Upgrade to re-checking the releases page at startup if
// the pin is ever withdrawn or a newer stable release must be adopted.
async function ensureBinary({ enabled = true, binPath, binDir, baseUrl = XRAY_DOWNLOAD_BASE, timeoutMs } = {}) {
  if (enabled === false) return { ok: false, reason: 'disabled' };
  if (process.arch !== 'x64') {
    return { ok: false, reason: 'unsupported-arch', detail: `arch ${process.arch} has no verified asset` };
  }
  if (binPath) {
    const checked = await validateExistingBinary(binPath);
    if (!checked.ok) return { ok: false, reason: 'provisioned-binary-invalid', detail: checked.reason };
    return { ok: true, path: binPath, version: checked.version, source: 'provisioned' };
  }
  const dir = binDir || getDefaultBinDir();
  try {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  } catch {
    return { ok: false, reason: 'bin-dir-unwritable' };
  }
  const target = path.join(dir, 'xray');
  const existing = await validateExistingBinary(target);
  if (existing.ok) return { ok: true, path: target, version: existing.version, source: 'cached' };

  const tmpBin = path.join(dir, `.xray-${process.pid}.bin`);
  try {
    const zipUrl = `${baseUrl}/${XRAY_ASSET}`;
    const zipBytes = await downloadBuffer(zipUrl, { timeoutMs });
    const dgstText = (await downloadBuffer(`${zipUrl}.dgst`, { timeoutMs, maxBytes: 4096 })).toString('utf8');
    const expected = parseDgst(dgstText);
    // The .dgst value is authoritative; the hard-coded XRAY_SHA256 is only
    // a cross-check so a stale pin is caught instead of silently trusted.
    if (expected !== XRAY_SHA256 && baseUrl === XRAY_DOWNLOAD_BASE) {
      return { ok: false, reason: 'pin-mismatch', detail: 'dgst hash differs from the pinned hash; re-check the release' };
    }
    if (!crypto.timingSafeEqual(Buffer.from(sha256Hex(zipBytes), 'hex'), Buffer.from(expected, 'hex'))) {
      return { ok: false, reason: 'checksum-mismatch' };
    }
    const exeBytes = extractXrayExecutable(zipBytes);
    await fs.promises.writeFile(tmpBin, exeBytes, { mode: 0o600 });
    await fs.promises.chmod(tmpBin, 0o700);
    const checked = await runVersion(tmpBin);
    if (!checked.ok) return { ok: false, reason: 'version-check-failed' };
    await fs.promises.rename(tmpBin, target);
    return { ok: true, path: target, version: checked.version, source: 'downloaded' };
  } catch (err) {
    return { ok: false, reason: 'download-failed', detail: err.message };
  } finally {
    for (const f of [tmpBin]) {
      try { await fs.promises.unlink(f); } catch { /* already gone */ }
    }
  }
}

module.exports = {
  XRAY_VERSION,
  XRAY_ASSET,
  XRAY_SHA256,
  XRAY_DOWNLOAD_BASE,
  getDefaultBinDir,
  parseDgst,
  sha256Hex,
  extractXrayExecutable,
  downloadBuffer,
  validateExistingBinary,
  ensureBinary,
};
