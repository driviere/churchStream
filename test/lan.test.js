'use strict';
// Phones and tablets: the address in the QR codes, and opening the Windows firewall.
const test = require('node:test');
const assert = require('node:assert/strict');
const lan = require('../lib/lan');
const firewall = require('../lib/firewall');

const v4 = (address, more = {}) => [{ address, family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: 'a4:bb:6d:01:02:03', ...more }];
const first = (ifs, route) => lan.rankAddresses(ifs, route)[0].ip;

test('the church Wi-Fi comes before a VirtualBox adapter that Windows calls "Ethernet 2"', () => {
  assert.equal(first({ 'Ethernet 2': v4('192.168.56.1', { mac: '0a:00:27:00:00:0b' }), 'Wi-Fi': v4('192.168.1.25') }), '192.168.1.25');
});

test('the connection in use comes before another ordinary-looking one', () => {
  assert.equal(first({ 'Ethernet 3': v4('192.168.99.1'), 'Wi-Fi': v4('172.16.4.20') }, '172.16.4.20'), '172.16.4.20');
});

test('a VPN never wins, even when the internet goes through it', () => {
  assert.equal(first({ NordLynx: v4('10.5.0.2'), 'Wi-Fi': v4('192.168.1.25') }, '10.5.0.2'), '192.168.1.25');
  assert.equal(first({ 'Ethernet 4': v4('10.8.0.6', { netmask: '255.255.255.255' }), 'Wi-Fi': v4('192.168.1.25') }, '10.8.0.6'), '192.168.1.25');
});

test('only this computer counts as this computer', () => {
  assert.ok(lan.isThisComputer('127.0.0.1') && lan.isThisComputer('::ffff:127.0.0.1') && lan.isThisComputer('::1'));
  assert.ok(!lan.isThisComputer('203.0.113.9') && !lan.isThisComputer(undefined));
});

test('firewall: quotes in the folder name are safe; only the local network is let in', () => {
  const s = firewall.ruleScript("C:\\Users\\O'Neil\\ChurchStream.exe");
  assert.ok(s.includes("$exe = 'C:\\Users\\O''Neil\\ChurchStream.exe'"));
  assert.match(s, /-RemoteAddress LocalSubnet/);
});

test('firewall: saying no to Windows gives a clear message, not success', async () => {
  const exit = (code) => (cmd, args, opts, cb) => cb(code ? Object.assign(new Error('x'), { code }) : null);
  assert.deepEqual(await firewall.allow('x.exe', exit(0)), { ok: true });
  await assert.rejects(firewall.allow('x.exe', exit(1223)), /permission/);
  await assert.rejects(firewall.allow('x.exe', exit(1)), /could not be changed/);
});
