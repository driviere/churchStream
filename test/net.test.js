'use strict';
// Downloads: a mirror for GitHub files, plain-language reasons, and the computer's certificates.
const test = require('node:test');
const assert = require('node:assert');
const net = require('../lib/importers/net');

test('raw GitHub files get a jsDelivr mirror; other addresses have none', () => {
  assert.deepStrictEqual(net.mirrorsFor('https://raw.githubusercontent.com/joshpetit/sda-hymnal/master/data/hymns.db'), [
    'https://raw.githubusercontent.com/joshpetit/sda-hymnal/master/data/hymns.db',
    'https://cdn.jsdelivr.net/gh/joshpetit/sda-hymnal@master/data/hymns.db',
  ]);
  assert.deepStrictEqual(net.mirrorsFor('https://codeload.github.com/a/b/zip/refs/heads/master'), ['https://codeload.github.com/a/b/zip/refs/heads/master']);
});

test('failures are explained with the host and the reason', () => {
  const fail = (code) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code }) });
  const url = 'https://raw.githubusercontent.com/x/y/master/z';
  assert.match(net.explain(fail('SELF_SIGNED_CERT_IN_CHAIN'), url), /raw\.githubusercontent\.com.*antivirus/);
  assert.match(net.explain(fail('UNABLE_TO_GET_ISSUER_CERT_LOCALLY'), url), /secure connection/);
  assert.match(net.explain(fail('ENOTFOUND'), url), /Couldn't find raw\.githubusercontent\.com/);
  assert.match(net.explain(fail('ECONNRESET'), url), /blocked or dropped.*firewall/);
  assert.match(net.explain(Object.assign(new Error('aborted'), { name: 'AbortError' }), url), /timed out/);
  assert.match(net.explain(fail(''), url), /Could not connect to raw\.githubusercontent\.com/);
});

test('download tries the mirror when the first address fails, and explains when both fail', async () => {
  const real = global.fetch;
  const asked = [];
  try {
    global.fetch = async (u) => {
      asked.push(u);
      if (u.startsWith('https://raw.')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
      return new Response('ok');
    };
    const warn = console.warn; console.warn = () => {};
    try {
      assert.strictEqual((await net.download('https://raw.githubusercontent.com/a/b/main/f.txt')).toString(), 'ok');
      assert.deepStrictEqual(asked, ['https://raw.githubusercontent.com/a/b/main/f.txt', 'https://cdn.jsdelivr.net/gh/a/b@main/f.txt']);
      // The next file goes straight to the mirror: one blocked host doesn't cost a timeout per file.
      asked.length = 0;
      await net.download('https://raw.githubusercontent.com/a/b/main/g.txt');
      assert.deepStrictEqual(asked, ['https://cdn.jsdelivr.net/gh/a/b@main/g.txt']);
      net._unreachable.clear();
      global.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
      await assert.rejects(net.download('https://raw.githubusercontent.com/a/b/main/f.txt'), /Couldn't find raw\.githubusercontent\.com/);
      net._unreachable.clear();
    } finally { console.warn = warn; }
  } finally {
    global.fetch = real;
  }
});

test('trusting the computer’s certificates keeps Node’s own list', () => {
  const tls = require('tls');
  if (typeof tls.setDefaultCACertificates !== 'function') return; // older Node: nothing to do
  const { X509Certificate } = require('crypto');
  const fp = (pem) => new X509Certificate(pem).fingerprint256; // Node re-encodes PEM text, so compare certificates
  const bundled = tls.getCACertificates('bundled').map(fp);
  const system = tls.getCACertificates('system').map(fp);
  assert.strictEqual(net.trustSystemCertificates(), system.length > 0);
  const now = new Set(tls.getCACertificates('default').map(fp));
  assert.ok(bundled.every((c) => now.has(c)), 'Node’s own certificates are still trusted');
  assert.ok(system.every((c) => now.has(c)), 'the computer’s certificates are trusted too');
});
