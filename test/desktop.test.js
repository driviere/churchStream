'use strict';
// The desktop app: the question before closing, the projector's screen, the app window's
// password, and updates from an older program.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { closeQuestion } = require('../desktop/close');
const { findDisplay, describeMonitor } = require('../desktop/screens');
const { chooseApp } = require('../lib/packs');
const { Updater } = require('../lib/updater');

const idle = { streaming: [], recording: false };

test('closing: nothing live closes without a question', () => {
  assert.equal(closeQuestion(idle, false), null);
});

test('closing: the question names what would stop', () => {
  const q = (live, projector) => closeQuestion(live, projector).detail;
  assert.equal(q(idle, true), 'The projector is on. Closing stops it.');
  assert.equal(q({ streaming: ['YouTube'], recording: false }, true), 'You are live on YouTube and the projector is on. Closing stops both.');
  assert.equal(q({ streaming: ['YouTube', 'Facebook'], recording: true }, true),
    'You are live on YouTube and Facebook, a recording is running and the projector is on. Closing stops all of them. The recording is saved first.');
  assert.match(q({ streaming: [], recording: true }, false), /^A recording is running\. .*saved first/);
});

test('closing: a server that does not answer still gets a question', () => {
  assert.match(closeQuestion(null, false).detail, /not responding/);
});

test('projector screen: found again although the two lists scale positions differently', () => {
  const monitors = [{ x: 0, y: 0, primary: true }, { x: 3840, y: 0, primary: false }, { x: 1920, y: 0, primary: false }];
  const displays = [{ x: 0, y: 0, primary: true }, { x: 1280, y: 0, primary: false }, { x: 2560, y: 0, primary: false }];
  assert.equal(findDisplay(displays, describeMonitor(monitors, monitors[1])).x, 2560);
  assert.equal(findDisplay(displays, describeMonitor(monitors, monitors[2])).x, 1280);
  assert.equal(findDisplay(displays.slice(0, 1), describeMonitor(monitors, monitors[1])), null); // unplugged
  assert.equal(describeMonitor(monitors, null), null);
});

test('updates: a program from before the desktop app is offered the full download', () => {
  const info = { version: '9.0.0', minRuntime: 24, minShell: 1, pack: { size: 1 }, fullUrl: 'x' };
  const needs = (runtime, shell) => new Updater({ version: '1.7.1', dataDir: os.tmpdir(), runtime, shell, platform: null }).describe(info).needs;
  assert.equal(needs('22.22.0', 0), 'full');
  assert.equal(needs('24.0.0', 0), 'full');
  assert.equal(needs('24.0.0', 1), 'pack');
});

test('updates: a downloaded pack that needs a newer desktop app is not started', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-shell-'));
  fs.mkdirSync(path.join(dir, '2.0.0'));
  fs.writeFileSync(path.join(dir, '2.0.0', 'churchstream.cjs'), '');
  fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ version: '2.0.0', dir: '2.0.0', minShell: 2 }));
  const pick = (shell) => chooseApp({ appsDir: dir, runDir: path.join(dir, 'run'), builtinVersion: '1.0.0', shell }).kind;
  assert.equal(pick(1), 'builtin');
  assert.equal(pick(2), 'pack');
});

test('server: the app window needs no password; everyone else does', { timeout: 30000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-app-'));
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ controlPassword: 'pw' }));
  const port = 19000 + Math.floor(Math.random() * 900);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--port', String(port)],
    { env: { ...process.env, CHURCHSTREAM_DATA: data, CHURCHSTREAM_APP_SECRET: 'the-secret', CHURCHSTREAM_NO_MEDIA: '1' }, stdio: 'ignore' });
  const status = (headers = {}) => new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: '/api/state', headers }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve(0));
  });
  try {
    for (let i = 0; i < 100 && !(await status()); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await status(), 401);
    assert.equal(await status({ 'X-ChurchStream-App': 'the-secreT' }), 401);
    assert.equal(await status({ 'X-ChurchStream-App': 'the-secret' }), 200);
  } finally { srv.kill(); }
});
