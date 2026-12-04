'use strict';
// Small download helpers built on Node's global fetch.
const tls = require('tls');

// Trust the certificates the computer trusts, as browsers do, as well as Node's own list.
// Antivirus "web protection" (Avast, AVG, Kaspersky, ESET, Bitdefender…) and church or school
// content filters check secure connections with their own certificate, which they add to the
// computer's list. Browsers then work, but Node, which only knows its own list, can't connect.
// Called once at startup; does nothing on a Node without these functions.
let systemTrusted = false;
function trustSystemCertificates() {
  if (systemTrusted) return true;
  try {
    if (typeof tls.getCACertificates !== 'function' || typeof tls.setDefaultCACertificates !== 'function') return false;
    const system = tls.getCACertificates('system');
    if (!system.length) return false;
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('bundled'), ...system, ...tls.getCACertificates('extra')])]);
    systemTrusted = true;
  } catch { /* keep Node's own list */ }
  return systemTrusted;
}

// A second address for files on raw.githubusercontent.com, through the jsDelivr CDN. Some networks
// block GitHub's file server while github.com itself loads.
function mirrorsFor(url) {
  const m = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(url);
  return m ? [url, `https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}/${m[4]}`] : [url];
}

const CERT_CODES = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|DEPTH_ZERO|ERR_TLS/i;

// Why a download failed, in words a volunteer can act on.
function explain(err, url) {
  const host = (() => { try { return new URL(url).host; } catch { return url; } })();
  if (err && err.name === 'AbortError') return `Download timed out (${host}). Check the internet connection.`;
  const c = (err && err.cause) || err || {};
  const code = String(c.code || (c.cause && c.cause.code) || '');
  const msg = String(c.message || '');
  if (CERT_CODES.test(code) || /certificate/i.test(msg)) {
    return `Couldn't check the secure connection to ${host} (${code || 'certificate'}). An antivirus "web protection" feature or a content filter is probably checking secure connections: allow ChurchStream in it, or turn that feature off while you download.`;
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Couldn't find ${host} (${code}). The network may block it, or the internet is not connected.`;
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET/.test(code)) {
    return `The connection to ${host} was blocked or dropped (${code}). A firewall, antivirus or proxy may be blocking ChurchStream: allow ChurchStream.exe in it.`;
  }
  return `Could not connect to ${host}${code ? ` (${code})` : ''}. Check the internet connection, and that no firewall or antivirus is blocking ChurchStream.`;
}

async function fetchOnce(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'ChurchStream' } });
    if (!res.ok) { const e = new Error(`Download failed (${res.status}) for ${url}`); e.status = res.status; throw e; }
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(t);
  }
}

// Hosts that couldn't be reached lately: the next files go straight to the mirror, so a blocked host
// that drops connections costs one timeout, not one per hymn.
const unreachable = new Map(); // host → time it failed
const UNREACHABLE_MS = 10 * 60 * 1000;
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };

// Download a file, trying its mirror when the first address can't be reached.
async function download(url, { timeoutMs = 60000 } = {}) {
  const all = mirrorsFor(url);
  const fresh = all.filter((u) => !(Date.now() - (unreachable.get(hostOf(u)) || 0) < UNREACHABLE_MS));
  let first = null;
  for (const u of fresh.length ? fresh : all) {
    try {
      const buf = await fetchOnce(u, timeoutMs);
      unreachable.delete(hostOf(u));
      return buf;
    } catch (err) {
      if (!first) first = { err, url: u };
      if (!err.status && all.length > 1) unreachable.set(hostOf(u), Date.now()); // couldn't connect: not a missing file
      console.warn(`  Download failed: ${u}: ${(err.cause && (err.cause.code || err.cause.message)) || err.message}`);
    }
  }
  if (first.err.status) throw first.err;
  throw new Error(explain(first.err, first.url));
}

// Run async jobs with limited parallelism.
async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return results;
}

module.exports = { download, pool, trustSystemCertificates, mirrorsFor, explain, _unreachable: unreachable };
