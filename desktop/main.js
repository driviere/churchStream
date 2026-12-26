'use strict';
// The ChurchStream desktop app (Electron): the control window, the projector window, and the
// server, which runs beside them in its own process (desktop/engine.js) so that a problem in a
// window can't stop the stream. Bundled by scripts/build-exe.js.
//
// CHURCHSTREAM_NO_BROWSER=1 runs without windows (the automatic tests).
const { app, BrowserWindow, Menu, dialog, screen, session, shell, utilityProcess } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { dataDirFor } = require('../lib/datadir');
const { pickScreen } = require('../lib/projector');
const { closeQuestion } = require('./close');
const { findDisplay, describeMonitor } = require('./screens');
const info = require('./electron.json');

const MAC = process.platform === 'darwin';
const HEADLESS = !!process.env.CHURCHSTREAM_NO_BROWSER;
// Where ffmpeg/ and ChurchStream.ini are: beside the program; on a Mac, inside the app.
const root = MAC ? process.resourcesPath : path.dirname(process.execPath);
if (MAC && !process.env.CHURCHSTREAM_DATA) process.env.CHURCHSTREAM_DATA = path.join(app.getPath('home'), 'ChurchStream-data');
const dataDir = dataDirFor(root, true);
const runDir = path.join(dataDir, 'run');
const secret = crypto.randomBytes(24).toString('base64url');

let engine = null;
let port = 0;
let control = null;
let projector = null; // { win, mode }
let quitting = false;
let asking = false;
let failedStarts = 0;
const recent = []; // the server's last lines, shown if it stops
const answers = new Map();

fs.mkdirSync(runDir, { recursive: true });
app.setName('ChurchStream');
app.setPath('userData', path.join(runDir, 'window')); // the windows' own settings, and the one-copy lock
app.setAppUserModelId('org.churchstream.ChurchStream');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// The control window draws the stream's picture of the slides: keep it going when covered.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const origin = () => `http://127.0.0.1:${port}`;
const ours = (url) => url === 'about:blank' || url === origin() || url.startsWith(origin() + '/');

// --- the server ------------------------------------------------------------------------------
let log = null;
function startEngine(args = process.argv.slice(app.isPackaged ? 1 : 2)) {
  const env = {
    ...process.env,
    CHURCHSTREAM_DESKTOP: '1',
    CHURCHSTREAM_APP_SECRET: secret,
    CHURCHSTREAM_BUILTIN: path.join(process.resourcesPath, 'builtin'),
    CHURCHSTREAM_ROOT: root,
    CHURCHSTREAM_SHELL: String(info.shell),
  };
  delete env.CHURCHSTREAM_PACK;
  const child = utilityProcess.fork(path.join(__dirname, 'engine.js'), args, { env, stdio: 'pipe', serviceName: 'ChurchStream engine' });
  engine = child;
  const out = (stream, to) => stream && stream.on('data', (d) => {
    const text = String(d);
    if (log) log.write(text);
    recent.push(...text.split('\n').filter((l) => l.trim()));
    recent.splice(0, recent.length - 8);
    to.write(text, () => {});
  });
  out(child.stdout, process.stdout);
  out(child.stderr, process.stderr);
  child.on('message', (m) => onMessage(child, m));
  child.on('exit', (code) => onEngineExit(child, code));
}

function onMessage(child, m) {
  if (child !== engine || !m) return;
  if (m.type === 'ready') {
    port = m.port;
    failedStarts = 0;
    if (!HEADLESS) showControl();
  } else if (m.type === 'restart') {
    closeProjector();
    engine = null;
    child.once('exit', () => startEngine(['--port', String(m.port)]));
  } else if (m.type === 'projector-open') {
    if (!quitting) openProjector(m);
  } else if (m.type === 'projector-close') {
    closeProjector();
  } else if (m.type === 'live' && answers.has(m.id)) {
    answers.get(m.id)(m);
    answers.delete(m.id);
  }
}

async function onEngineExit(child, code) {
  if (child !== engine || quitting) return;
  engine = null;
  closeProjector();
  if (HEADLESS) { app.exit(code || 0); return; }
  if (!code) { app.quit(); return; } // stopped on purpose (a signal)
  // A damaged update is given up after two failed starts (lib/packs.js): try again quietly.
  if (++failedStarts <= 2) { startEngine(port ? ['--port', String(port)] : undefined); return; }
  const { response } = await dialog.showMessageBox({
    type: 'error', title: 'ChurchStream', message: 'ChurchStream stopped working.', detail: recent.join('\n'),
    buttons: ['Start again', 'Close'], defaultId: 0, cancelId: 1, noLink: true,
  });
  if (response === 0) { failedStarts = 0; startEngine(port ? ['--port', String(port)] : undefined); } else app.exit(1);
}

// What is on right now, or null if the server doesn't answer quickly.
function askLive() {
  if (!engine) return Promise.resolve({ streaming: [], recording: false });
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { answers.delete(id); resolve(null); }, 2000);
    answers.set(id, (m) => { clearTimeout(timer); resolve(m); });
    engine.postMessage({ type: 'query-live', id });
  });
}

// --- closing ---------------------------------------------------------------------------------
const projectorOnScreen = () => !!(projector && !projector.win.isDestroyed() && projector.win.isVisible() && !projector.win.isMinimized());

async function confirm(parent, question, close) {
  const options = { type: 'question', title: 'ChurchStream', buttons: ['Keep running', close], defaultId: 0, cancelId: 0, noLink: true, ...question };
  const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return response === 1;
}

// The X on the control window, Alt+F4, Quit: ask first if something is going out.
async function requestQuit() {
  if (quitting || asking) return;
  asking = true;
  try {
    const question = closeQuestion(await askLive(), projectorOnScreen());
    if (!question || await confirm(control, question, 'Close')) quitNow();
  } finally {
    asking = false;
  }
}

function quitNow() {
  if (quitting) return;
  quitting = true;
  saveBounds();
  for (const w of BrowserWindow.getAllWindows()) w.hide();
  if (!engine) { app.exit(0); return; }
  // The server stops FFmpeg, which finishes the recording file, then ends by itself.
  const child = engine;
  const done = setTimeout(() => { child.kill(); app.exit(0); }, 8000);
  child.once('exit', () => { clearTimeout(done); app.exit(0); });
  child.postMessage({ type: 'shutdown' });
}

// --- windows ---------------------------------------------------------------------------------
const webPreferences = { backgroundThrottling: false, contextIsolation: true, sandbox: true, nodeIntegration: false };
const icon = () => (process.platform === 'linux' ? path.join(__dirname, 'icon.png') : undefined);
const boundsFile = () => path.join(runDir, 'window.json');

function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    // Only if it is still on a screen that is there.
    const visible = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 20 && b.y < a.y + a.height - 80);
    return visible ? b : null;
  } catch { return null; }
}
function saveBounds() {
  if (!control || control.isDestroyed()) return;
  try { fs.writeFileSync(boundsFile(), JSON.stringify({ ...control.getNormalBounds(), maximized: control.isMaximized() })); } catch { /* not needed */ }
}

function showControl() {
  if (control && !control.isDestroyed()) return;
  const b = savedBounds();
  control = new BrowserWindow({
    width: 1280, height: 800, ...(b ? { x: b.x, y: b.y, width: b.width, height: b.height } : {}),
    minWidth: 360, minHeight: 500, title: 'ChurchStream', backgroundColor: '#f4f6fa', show: false, icon: icon(), webPreferences,
  });
  if (!MAC) control.setMenuBarVisibility(false);
  control.once('ready-to-show', () => { if (!b || b.maximized) control.maximize(); control.show(); });
  control.on('close', (e) => { if (!quitting) { e.preventDefault(); saveBounds(); requestQuit(); } });
  control.on('session-end', quitNow); // Windows is shutting down: no time to ask
  control.loadURL(origin() + '/');
}

function closeProjector() {
  if (!projector) return;
  const { win } = projector;
  projector = null;
  if (!win.isDestroyed()) win.destroy();
}

function openProjector({ url, monitor, known, background, auto }) {
  if (HEADLESS) return;
  const primary = screen.getPrimaryDisplay().id;
  const displays = screen.getAllDisplays().map((d) => ({ ...d.bounds, primary: d.id === primary }));
  // The system's list of screens couldn't be read (Linux): use the app's own.
  if (!known) {
    const picked = pickScreen(displays.map((d, i) => ({ ...d, id: String(i) })), {});
    background = picked.background;
    monitor = describeMonitor(displays, picked.monitor);
  }
  const target = !background && findDisplay(displays, monitor);
  const mode = target ? 'full' : 'single';

  // Already open in the right place: leave it (only reload a different page).
  if (projector && !projector.win.isDestroyed() && projector.mode === mode) {
    const win = projector.win;
    const same = !target || (win.getBounds().x === target.x && win.getBounds().y === target.y);
    if (same) {
      if (win.webContents.getURL() !== url) win.loadURL(url);
      if (!auto) { if (win.isMinimized()) win.restore(); if (!target) win.maximize(); win.show(); win.focus(); }
      return;
    }
  }
  closeProjector();
  const win = new BrowserWindow({
    title: 'ChurchStream projector', backgroundColor: '#000', show: false, icon: icon(), webPreferences,
    ...(target ? { x: target.x, y: target.y, width: target.width, height: target.height, frame: false } : { width: 960, height: 540 }),
  });
  if (!MAC) win.removeMenu();
  projector = { win, mode };
  win.on('page-title-updated', (e) => e.preventDefault());
  win.once('ready-to-show', () => {
    if (target) { win.showInactive(); win.setBounds(target); win.setFullScreen(true); }
    else if (auto) { win.showInactive(); win.minimize(); } // never over the control panel
    else { win.maximize(); win.show(); }
  });
  // Closed by hand (the title bar, or Alt+F4): ask if it is showing on a screen.
  let sure = false;
  win.on('close', (e) => {
    if (sure || quitting) return;
    e.preventDefault();
    const gone = () => { sure = true; if (projector && projector.win === win) projector = null; win.destroy(); if (engine) engine.postMessage({ type: 'projector-closed' }); };
    if (win.isMinimized()) { gone(); return; }
    confirm(win, { message: 'Close the projector?', detail: 'The screens stop showing ChurchStream. The stream carries on.' }, 'Close').then((yes) => { if (yes) gone(); });
  });
  win.loadURL(url);
}

// Every window: only ChurchStream's own pages; other links open in the normal web browser.
app.on('web-contents-created', (_e, contents) => {
  const outside = (url) => { if (/^https?:/i.test(url)) shell.openExternal(url); };
  contents.setWindowOpenHandler(({ url }) => {
    if (!ours(url)) { outside(url); return { action: 'deny' }; }
    return { action: 'allow', overrideBrowserWindowOptions: { width: 1000, height: 800, autoHideMenuBar: true, icon: icon(), webPreferences } };
  });
  contents.on('will-navigate', (e, url) => { if (!ours(url)) { e.preventDefault(); outside(url); } });
  // Right-click in a text box: cut, copy, paste.
  contents.on('context-menu', (_ev, p) => {
    if (!p.isEditable && !p.selectionText) return;
    Menu.buildFromTemplate([{ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { role: 'selectAll' }]).popup();
  });
});

// --- start -----------------------------------------------------------------------------------
// Coming to a Mac app from an older ChurchStream (data next to the program): copy it once.
function macFirstRun() {
  const bundle = path.resolve(process.resourcesPath, '..', '..');
  // Files downloaded from the internet are marked by macOS; clear that so FFmpeg may run.
  try { execFileSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', bundle], { stdio: 'ignore' }); } catch { /* read-only copy */ }
  const old = path.join(path.dirname(bundle), 'ChurchStream-data');
  if (fs.existsSync(path.join(old, 'config.json')) && !fs.existsSync(path.join(dataDir, 'config.json'))) {
    try { fs.cpSync(old, dataDir, { recursive: true, force: false }); } catch (err) { console.error(err.message); }
  }
}

if (!HEADLESS && !app.requestSingleInstanceLock()) {
  app.exit(0); // already open: that one comes to the front
} else {
  app.on('second-instance', () => {
    if (!control || control.isDestroyed() || quitting) return;
    if (control.isMinimized()) control.restore();
    control.show();
    control.focus();
  });
  app.on('activate', () => { if (control && !control.isDestroyed()) control.show(); });
  app.on('window-all-closed', () => { /* the server decides when the app ends */ });
  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (HEADLESS) quitNow(); else requestQuit();
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, quitNow);

  app.whenReady().then(() => {
    if (MAC) macFirstRun();
    log = fs.createWriteStream(path.join(runDir, 'churchstream.log'));
    // Only the Mac needs a menu (Quit, copy and paste).
    Menu.setApplicationMenu(Menu.buildFromTemplate(MAC ? [{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }] : [{ role: 'editMenu' }, { role: 'viewMenu' }]));
    // Embedded YouTube players refuse an unknown browser: look like the Chrome this is.
    app.userAgentFallback = app.userAgentFallback.replace(/ (ChurchStream|churchstream|Electron)\/\S+/g, '');
    const ses = session.defaultSession;
    ses.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1/*'] }, (details, done) => {
      const headers = details.requestHeaders;
      if (port && ours(details.url)) headers['X-ChurchStream-App'] = secret;
      done({ requestHeaders: headers });
    });
    const allowed = ['fullscreen', 'clipboard-sanitized-write'];
    ses.setPermissionRequestHandler((_wc, permission, done) => done(allowed.includes(permission)));
    let changed = null;
    const screens = () => { clearTimeout(changed); changed = setTimeout(() => { if (engine) engine.postMessage({ type: 'displays-changed' }); }, 1500); };
    screen.on('display-added', screens);
    screen.on('display-removed', screens);
    if (app.dock && HEADLESS) app.dock.hide();
    startEngine();
  });
}
