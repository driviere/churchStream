'use strict';
// Which of this computer's addresses phones and tablets on the church network can use.
const os = require('os');
const dgram = require('dgram');

const VIRTUAL = /vethernet|virtual|vmware|vbox|hyper-v|docker|wsl|tailscale|zerotier|hamachi|vpn|nordlynx|wireguard|\bwg\d|tun|tap|loopback|bluetooth/i;
// Network cards made up by VirtualBox and VMware. Windows often calls them just "Ethernet 2".
const VIRTUAL_MAC = /^(0a:00:27|00:50:56|00:0c:29|00:05:69)/i;

// Best first: the connection this computer itself uses (routeIp), and real Wi-Fi/Ethernet
// before virtual adapters, VPNs and "no network" 169.254.x addresses.
function rankAddresses(interfaces, routeIp = null) {
  const out = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      let score = 0;
      if (/^169\.254\./.test(a.address)) score -= 100;
      if (VIRTUAL.test(name) || VIRTUAL_MAC.test(a.mac || '')) score -= 50;
      if (a.netmask === '255.255.255.255') score -= 50; // a VPN: nobody else is on this "network"
      if (a.address === routeIp) score += 20;
      if (/wi-?fi|wlan|wireless|ethernet|^en|^eth|^wl/i.test(name)) score += 10;
      if (/^(192\.168|10)\./.test(a.address)) score += 5;
      out.push({ ip: a.address, name, score });
    }
  }
  return out.sort((x, y) => y.score - x.score).map(({ score, ...r }) => r);
}

// The address of the connection that leads out of this computer, or null (no router). Only
// asks the system which way it would go: connecting a UDP socket sends nothing.
function routeAddress() {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    let done = false;
    const end = (ip) => { if (done) return; done = true; clearTimeout(timer); try { s.close(); } catch { /* closed */ } resolve(ip); };
    const timer = setTimeout(() => end(null), 1000);
    s.on('error', () => end(null));
    try { s.connect(53, '1.1.1.1', () => { try { end(s.address().address); } catch { end(null); } }); } catch { end(null); }
  });
}

let routeIp = null;
const refresh = async () => { routeIp = await routeAddress(); };
const addresses = () => rankAddresses(os.networkInterfaces(), routeIp);

// Does this request come from this computer itself (not from a phone)?
function isThisComputer(remote) {
  const ip = String(remote || '').replace(/^::ffff:/, '');
  return /^127\./.test(ip) || ip === '::1' || addresses().some((a) => a.ip === ip);
}

module.exports = { rankAddresses, routeAddress, refresh, addresses, isThisComputer };
