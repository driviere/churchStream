#!/usr/bin/env node
'use strict';
// Build the portable Windows release:
//
//   dist/ChurchStream/ChurchStream.exe     ← the desktop app (Electron: Chromium and Node)
//   dist/ChurchStream/resources/app/       ← its windows (desktop/) and the server's loader
//   dist/ChurchStream/resources/builtin/   ← ChurchStream's own code, web pages and default data
//   dist/ChurchStream/ffmpeg/ffmpeg.exe    ← FFmpeg (GPL build, with its licence)
//   dist/ChurchStream/README.txt
//   dist/ChurchStream-win-x64.zip
//
//   dist/ChurchStream-app-<version>.zip    ← the app pack: ChurchStream's own code, web pages
//                                            and default data (~3 MB), what the updater downloads
//   dist/ffmpeg-<target>.zip (+ .json)     ← the FFmpeg on its own, with its id (the updater
//                                            downloads it only when the id changes)
//
// The server is started by a small loader (desktop/engine.js) that runs the built-in app pack,
// or a newer one the updater downloaded (lib/updater.js, lib/packs.js). Which Electron, and
// its checksums, are in desktop/electron.json.
//
// Works on Windows, Linux or macOS (the exe is always for Windows x64).
// Options: --no-ffmpeg   skip bundling FFmpeg
//          --ffmpeg-zip <file>  use a local FFmpeg zip instead of downloading
//          --pack-only   only the app pack (dist/ChurchStream-app-<version>.zip)
//          --target linux-x64  a Linux app, without FFmpeg (for testing)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { readZip } = require('../lib/unzip');
const { zipDirectory } = require('./zip');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const DIST = path.join(ROOT, 'dist');
const APP = path.join(DIST, 'ChurchStream');
const CACHE = path.join(BUILD, 'cache');
const ELECTRON = require('../desktop/electron.json');
// --version X builds as another version (tests of the updater only).
const VERSION = (process.argv.includes('--version') && process.argv[process.argv.indexOf('--version') + 1]) || require('../package.json').version;
// BtbN renames release builds as FFmpeg versions move on, so try the newest names first.
const FFMPEG_BASE = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/';
const FFMPEG_CANDIDATES = process.env.FFMPEG_URL ? [process.env.FFMPEG_URL] : [
  'ffmpeg-n8.1-latest-win64-gpl-8.1.zip', 'ffmpeg-n8.0-latest-win64-gpl-8.0.zip', 'ffmpeg-n7.1-latest-win64-gpl-7.1.zip', 'ffmpeg-master-latest-win64-gpl.zip',
].map((f) => FFMPEG_BASE + f);

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
// --target win-x64 (default) | mac-arm64 (Apple Silicon) | mac-x64 (Intel Macs)
const TARGET = opt('--target') || 'win-x64';
if (!['win-x64', 'mac-arm64', 'mac-x64', 'linux-x64'].includes(TARGET)) throw new Error('Unknown --target ' + TARGET);
const MAC = TARGET.startsWith('mac-');
const MAC_ARCH = TARGET === 'mac-arm64' ? 'arm64' : 'x64';
// Static macOS FFmpeg builds (GPL, with libx264), by Martin Riedl; evermeet.cx as an Intel fallback.
const MAC_FFMPEG = process.env.FFMPEG_URL ? [process.env.FFMPEG_URL] : MAC_ARCH === 'arm64'
  ? ['https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip']
  : ['https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffmpeg.zip', 'https://evermeet.cx/ffmpeg/getrelease/zip'];
const run = (cmd, a, o = {}) => execFileSync(cmd, a, { stdio: 'inherit', ...o });
const step = (m) => console.log(`\n▸ ${m}`);

async function fetchTo(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) { console.log(`  cached ${path.basename(file)}`); return file; }
  console.log(`  downloading ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.part', Buffer.from(await res.arrayBuffer()));
  fs.renameSync(file + '.part', file);
  return file;
}

function listFiles(dir, base) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = `${base}/${e.name}`;
    if (e.isDirectory()) out.push(...listFiles(path.join(dir, e.name), rel));
    else out.push(rel);
  }
  return out;
}

let ffmpegUrl = null;

async function main() {
  if (!flag('--pack-only')) { // (a pack on its own leaves an already built program alone)
    fs.rmSync(APP, { recursive: true, force: true });
    fs.mkdirSync(APP, { recursive: true });
  }
  fs.mkdirSync(CACHE, { recursive: true });

  step('Bundling the server');
  require('esbuild').buildSync({
    entryPoints: [path.join(ROOT, 'server.js')],
    bundle: true,
    platform: 'node',
    target: `node${ELECTRON.node}`,
    format: 'cjs',
    outfile: path.join(BUILD, 'churchstream.cjs'),
    external: ['node:sqlite'],
    define: { __CS_VERSION__: JSON.stringify(VERSION) },
    legalComments: 'none',
    logLevel: 'warning',
  });

  step('Bundling the desktop app');
  for (const f of ['main.js', 'engine.js']) {
    require('esbuild').buildSync({
      entryPoints: [path.join(ROOT, 'desktop', f)],
      bundle: true,
      platform: 'node',
      target: `node${ELECTRON.node}`,
      format: 'cjs',
      outfile: path.join(BUILD, 'desktop', f),
      external: ['electron'],
      legalComments: 'none',
      logLevel: 'warning',
    });
  }

  step('The app pack (ChurchStream\'s code, web UI and default data)');
  const keys = [...listFiles(path.join(ROOT, 'public'), 'public'), ...listFiles(path.join(ROOT, 'defaults'), 'defaults')];
  fs.writeFileSync(path.join(BUILD, 'assets-manifest.json'), JSON.stringify(keys));
  const pack = { format: 'churchstream-app', version: VERSION, minRuntime: ELECTRON.node, minShell: ELECTRON.shell };
  fs.writeFileSync(path.join(BUILD, 'pack.json'), JSON.stringify(pack, null, 2));
  console.log(`  ${keys.length} files`);
  const packZip = buildPack(keys);
  console.log(`  ${path.relative(ROOT, packZip)} (${(fs.statSync(packZip).size / 1048576).toFixed(1)} MB)`);
  if (flag('--pack-only')) return;

  if (MAC) return buildMac();

  step(`The desktop app (Electron ${ELECTRON.version}, ${TARGET})`);
  const zip = await electronZip(TARGET === 'win-x64' ? 'win32-x64' : 'linux-x64');
  for (const e of readZip(fs.readFileSync(zip))) {
    if (e.name.endsWith('/') || e.name === 'resources/default_app.asar' || /^locales\/(?!en)/.test(e.name)) continue;
    const out = path.join(APP, e.name);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, e.read());
  }
  fs.mkdirSync(path.join(APP, 'licenses'), { recursive: true });
  for (const f of ['LICENSE', 'LICENSES.chromium.html']) fs.renameSync(path.join(APP, f), path.join(APP, 'licenses', f));
  if (TARGET === 'linux-x64') return buildLinux();

  const exe = path.join(APP, 'ChurchStream.exe');
  fs.renameSync(path.join(APP, 'electron.exe'), exe);
  addApp(path.join(APP, 'resources'));
  if (process.platform === 'win32') {
    // ChurchStream's icon and name (Explorer, the taskbar and Task Manager show these).
    // rcedit is a Windows program, so this happens only when building on Windows.
    const rcedit = require('rcedit');
    await rcedit(exe, {
      icon: path.join(ROOT, 'assets', 'icon', 'churchstream.ico'),
      'file-version': VERSION.replace(/-.*/, '') + '.0',
      'product-version': VERSION.replace(/-.*/, '') + '.0',
      'version-string': { ProductName: 'ChurchStream', FileDescription: 'ChurchStream', CompanyName: 'ChurchStream', OriginalFilename: 'ChurchStream.exe', InternalName: 'ChurchStream', LegalCopyright: 'GPL-3.0 (see LICENSE)' },
    });
    console.log('  icon and version details set');
  } else {
    console.log('  (the exe keeps Electron\'s icon: its icon can only be set when building on Windows)');
  }

  if (!flag('--no-ffmpeg')) {
    step('Adding FFmpeg');
    let zipFile = opt('--ffmpeg-zip');
    for (const url of zipFile ? [] : FFMPEG_CANDIDATES) {
      try { zipFile = await fetchTo(url, path.join(CACHE, path.basename(url))); ffmpegUrl = url; break; } catch (err) { console.log(`  ${err.message}`); }
    }
    if (!zipFile) throw new Error('Could not download FFmpeg. Pass --ffmpeg-zip <file> or --no-ffmpeg.');
    const entries = readZip(fs.readFileSync(zipFile));
    const pick = (re) => entries.find((e) => re.test(e.name));
    const ff = pick(/(^|\/)bin\/ffmpeg\.exe$/) || pick(/(^|\/)ffmpeg\.exe$/);
    if (!ff) throw new Error('ffmpeg.exe not found in ' + zipFile);
    fs.mkdirSync(path.join(APP, 'ffmpeg'), { recursive: true });
    fs.writeFileSync(path.join(APP, 'ffmpeg', 'ffmpeg.exe'), ff.read());
    const lic = pick(/(^|\/)LICENSE(\.txt)?$/i);
    fs.writeFileSync(path.join(APP, 'ffmpeg', 'LICENSE.txt'), (lic ? lic.read().toString('utf8') : '') +
      `\n\nThis ffmpeg.exe is an unmodified build from https://github.com/BtbN/FFmpeg-Builds (GPL).\nSource code: https://ffmpeg.org/download.html and https://github.com/BtbN/FFmpeg-Builds (${path.basename(ffmpegUrl || zipFile)})\n`);
    // Which FFmpeg this is: the BtbN series (a new daily build of the same series isn't worth a download).
    const series = /-n(\d+\.\d+)-/.exec(path.basename(ffmpegUrl || zipFile));
    ffmpegPiece(path.join(APP, 'ffmpeg'), series ? `btbn-${series[1]}` : 'btbn-' + path.basename(ffmpegUrl || zipFile).replace(/\.zip$/, ''), ['ffmpeg.exe', 'LICENSE.txt']);
  }

  step('Writing README.txt');
  fs.writeFileSync(path.join(APP, 'README.txt'), README.replace(/\n/g, '\r\n'));

  step('Zipping');
  const zipOut = path.join(DIST, 'ChurchStream-win-x64.zip');
  zipDirectory(APP, zipOut, 'ChurchStream');
  const mb = (f) => (fs.statSync(f).size / 1048576).toFixed(1) + ' MB';
  console.log(`\n✓ ${path.relative(ROOT, exe)}`);
  console.log(`✓ ${path.relative(ROOT, zipOut)} (${mb(zipOut)})\n`);
}

// The app pack as its own zip: what the updater downloads (no program, no FFmpeg).
function buildPack(keys) {
  const dir = path.join(BUILD, 'pack');
  fs.rmSync(dir, { recursive: true, force: true });
  for (const k of keys) {
    fs.mkdirSync(path.dirname(path.join(dir, k)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, k), path.join(dir, k));
  }
  for (const f of ['churchstream.cjs', 'assets-manifest.json', 'pack.json']) fs.copyFileSync(path.join(BUILD, f), path.join(dir, f));
  fs.mkdirSync(DIST, { recursive: true });
  const out = path.join(DIST, `ChurchStream-app-${VERSION}.zip`);
  fs.rmSync(out, { force: true });
  zipDirectory(dir, out);
  return out;
}

// FFmpeg as its own download for the updater: dist/ffmpeg-<target>.zip, and its id (written
// next to the bundled FFmpeg too, so the updater knows what this computer has).
function ffmpegPiece(ffDir, id, files) {
  fs.writeFileSync(path.join(ffDir, 'ffmpeg.id'), id);
  const tmp = path.join(BUILD, 'ffmpeg-piece');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of [...files, 'ffmpeg.id']) fs.copyFileSync(path.join(ffDir, f), path.join(tmp, f));
  fs.mkdirSync(DIST, { recursive: true });
  const out = path.join(DIST, `ffmpeg-${TARGET}.zip`);
  fs.rmSync(out, { force: true });
  zipDirectory(tmp, out);
  fs.writeFileSync(path.join(DIST, `ffmpeg-${TARGET}.json`), JSON.stringify({ id, file: path.basename(out) }));
  console.log(`  FFmpeg ${id} → ${path.relative(ROOT, out)}`);
}

// The pinned Electron download for one platform, checked against its SHA-256.
async function electronZip(platform) {
  const name = `electron-v${ELECTRON.version}-${platform}.zip`;
  const file = await fetchTo(`https://github.com/electron/electron/releases/download/v${ELECTRON.version}/${name}`, path.join(CACHE, name));
  const sum = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (sum !== ELECTRON.sha256[platform]) { fs.rmSync(file); throw new Error(`${name} did not match its checksum`); }
  return file;
}

// ChurchStream inside an Electron "resources" folder: the desktop part and the built-in pack.
function addApp(resources) {
  const dir = path.join(resources, 'app');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['main.js', 'engine.js']) fs.copyFileSync(path.join(BUILD, 'desktop', f), path.join(dir, f));
  fs.copyFileSync(path.join(ROOT, 'assets', 'icon', 'png', 'icon_256.png'), path.join(dir, 'icon.png'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ChurchStream', productName: 'ChurchStream', version: VERSION, main: 'main.js' }, null, 2));
  fs.cpSync(path.join(BUILD, 'pack'), path.join(resources, 'builtin'), { recursive: true });
}

// Linux (for testing; churches use Windows or Mac): no FFmpeg.
function buildLinux() {
  if (process.platform !== 'linux') throw new Error('Build the Linux test program on Linux.');
  const bin = path.join(APP, 'ChurchStream');
  fs.renameSync(path.join(APP, 'electron'), bin);
  for (const f of ['ChurchStream', 'chrome_crashpad_handler', 'chrome-sandbox']) fs.chmodSync(path.join(APP, f), 0o755);
  addApp(path.join(APP, 'resources'));
  console.log(`\n✓ ${path.relative(ROOT, bin)}\n`);
}

// macOS: Electron.app renamed to ChurchStream.app with the app and FFmpeg inside, ad-hoc signed
// (Apple Silicon only runs signed code). Must run on a Mac (ditto, plutil and codesign).
async function buildMac() {
  if (process.platform !== 'darwin') throw new Error('Build the Mac version on a Mac (it needs codesign).');
  step(`Creating ChurchStream.app (Electron ${ELECTRON.version}, ${MAC_ARCH})`);
  const zip = await electronZip(`darwin-${MAC_ARCH}`);
  const tmp = path.join(BUILD, 'electron-mac');
  fs.rmSync(tmp, { recursive: true, force: true });
  run('ditto', ['-x', '-k', zip, tmp]); // keeps the links and permissions inside the app
  const appBundle = path.join(APP, 'ChurchStream.app');
  run('ditto', [path.join(tmp, 'Electron.app'), appBundle]);
  fs.mkdirSync(path.join(APP, 'licenses'), { recursive: true });
  for (const f of ['LICENSE', 'LICENSES.chromium.html']) fs.copyFileSync(path.join(tmp, f), path.join(APP, 'licenses', f));
  const contents = path.join(appBundle, 'Contents');
  const res = path.join(contents, 'Resources');
  fs.rmSync(path.join(res, 'default_app.asar'), { force: true });
  const setKey = (plist, key, value) => run('plutil', ['-replace', key, '-string', value, plist]);
  // The program and its helper programs carry ChurchStream's name (Activity Monitor, the Dock).
  fs.renameSync(path.join(contents, 'MacOS', 'Electron'), path.join(contents, 'MacOS', 'ChurchStream'));
  for (const kind of ['', ' (GPU)', ' (Plugin)', ' (Renderer)']) {
    const frameworks = path.join(contents, 'Frameworks');
    const helper = path.join(frameworks, `ChurchStream Helper${kind}.app`);
    fs.renameSync(path.join(frameworks, `Electron Helper${kind}.app`), helper);
    fs.renameSync(path.join(helper, 'Contents', 'MacOS', `Electron Helper${kind}`), path.join(helper, 'Contents', 'MacOS', `ChurchStream Helper${kind}`));
    const plist = path.join(helper, 'Contents', 'Info.plist');
    setKey(plist, 'CFBundleExecutable', `ChurchStream Helper${kind}`);
    setKey(plist, 'CFBundleName', `ChurchStream Helper${kind}`);
    setKey(plist, 'CFBundleDisplayName', `ChurchStream Helper${kind}`);
    setKey(plist, 'CFBundleIdentifier', 'org.churchstream.ChurchStream.helper' + kind.replace(/[ ()]+/g, '.').replace(/\.$/, ''));
  }
  addApp(res);
  const plist = path.join(contents, 'Info.plist');
  setKey(plist, 'CFBundleExecutable', 'ChurchStream');
  setKey(plist, 'CFBundleIdentifier', 'org.churchstream.ChurchStream');
  setKey(plist, 'CFBundleName', 'ChurchStream');
  setKey(plist, 'CFBundleDisplayName', 'ChurchStream');
  setKey(plist, 'CFBundleShortVersionString', VERSION);
  setKey(plist, 'CFBundleVersion', VERSION);
  // Without these, macOS silently blocks the camera and microphone for the app.
  setKey(plist, 'NSCameraUsageDescription', 'ChurchStream shows and streams your church camera.');
  setKey(plist, 'NSMicrophoneUsageDescription', 'ChurchStream sends the sound of the service to the live stream and recording.');
  setKey(plist, 'NSLocalNetworkUsageDescription', 'ChurchStream connects to network cameras and lets phones and tablets on the church Wi-Fi control it.');
  setKey(plist, 'NSAppleEventsUsageDescription', 'ChurchStream asks PowerPoint or Keynote to open presentations you add to the service.');
  // The icon: the church's design (assets/icon/png, made by scripts/make-icons.js).
  try {
    const set = path.join(BUILD, 'icon', 'ChurchStream.iconset');
    fs.rmSync(path.dirname(set), { recursive: true, force: true });
    fs.mkdirSync(set, { recursive: true });
    const png = (n) => path.join(ROOT, 'assets', 'icon', 'png', `icon_${n}.png`);
    for (const sz of [16, 32, 128, 256, 512]) {
      fs.copyFileSync(png(sz), path.join(set, `icon_${sz}x${sz}.png`));
      fs.copyFileSync(png(sz * 2), path.join(set, `icon_${sz}x${sz}@2x.png`));
    }
    execFileSync('iconutil', ['-c', 'icns', '-o', path.join(res, 'churchstream.icns'), set], { stdio: 'ignore' });
    setKey(plist, 'CFBundleIconFile', 'churchstream.icns');
    fs.rmSync(path.join(res, 'electron.icns'), { force: true });
  } catch (err) { console.log('  (standard app icon: ' + err.message.split('\n')[0] + ')'); }

  if (!flag('--no-ffmpeg')) {
    step('Adding FFmpeg');
    let zipFile = opt('--ffmpeg-zip');
    for (const url of zipFile ? [] : MAC_FFMPEG) {
      try { zipFile = await fetchTo(url, path.join(CACHE, `ffmpeg-mac-${MAC_ARCH}-${MAC_FFMPEG.indexOf(url)}.zip`)); ffmpegUrl = url; break; } catch (err) { console.log(`  ${err.message}`); }
    }
    if (!zipFile) throw new Error('Could not download FFmpeg for Mac. Pass --ffmpeg-zip <file> or --no-ffmpeg.');
    const entries = readZip(fs.readFileSync(zipFile));
    const ff = entries.find((e) => /(^|\/)ffmpeg$/.test(e.name));
    if (!ff) throw new Error('ffmpeg not found in ' + zipFile);
    const ffPath = path.join(res, 'ffmpeg', 'ffmpeg');
    fs.mkdirSync(path.dirname(ffPath), { recursive: true });
    fs.writeFileSync(ffPath, ff.read(), { mode: 0o755 });
    try { execFileSync('codesign', ['-v', ffPath], { stdio: 'ignore' }); } catch { run('codesign', ['--sign', '-', '--force', ffPath]); }
    // ChurchStream's own build (scripts/build-ffmpeg-mac.sh) brings its licence notes along.
    const lic = entries.find((e) => /(^|\/)LICENSE\.txt$/i.test(e.name));
    fs.writeFileSync(path.join(res, 'ffmpeg', 'LICENSE.txt'), lic ? lic.read() :
      `This ffmpeg is an unmodified static build of FFmpeg (GPL), from ${ffmpegUrl || path.basename(zipFile)}.\nFFmpeg is licensed under the GNU GPL; source code: https://ffmpeg.org/download.html\n`);
    // ChurchStream's own build: its id is the build script's fingerprint (it changes only when the script does).
    const ours = lic && /built by ChurchStream/.test(lic.read().toString('utf8'));
    const id = ours ? 'cs-' + crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'scripts', 'build-ffmpeg-mac.sh'))).digest('hex').slice(0, 12) : 'other-' + path.basename(ffmpegUrl || zipFile);
    ffmpegPiece(path.join(res, 'ffmpeg'), id, ['ffmpeg', 'LICENSE.txt']);
  }

  step('Signing');
  run('codesign', ['--force', '--deep', '--sign', '-', appBundle]);
  run('codesign', ['--verify', '--deep', appBundle]);

  step('Writing README.txt');
  fs.writeFileSync(path.join(APP, 'README.txt'), README_MAC);

  step('Zipping');
  const zipOut = path.join(DIST, `ChurchStream-${TARGET}.zip`);
  fs.rmSync(zipOut, { force: true });
  // ditto keeps the executable permissions and signatures that a plain zip would lose.
  run('ditto', ['-c', '-k', '--keepParent', APP, zipOut]);
  const mb = (f) => (fs.statSync(f).size / 1048576).toFixed(1) + ' MB';
  console.log(`\n✓ ${path.relative(ROOT, appBundle)}`);
  console.log(`✓ ${path.relative(ROOT, zipOut)} (${mb(zipOut)})\n`);
}

const README_MAC = `ChurchStream for Mac
====================

Live streaming to YouTube and Facebook, hymns, Bible readings and lower thirds for
small churches. Everything runs on this one Mac.

Getting started
---------------
1. Drag ChurchStream.app into your Applications folder (or keep this folder in
   Documents).
2. Double-click ChurchStream.app.
   The first time, macOS may say it "cannot be opened" or "Apple could not verify" it,
   because ChurchStream isn't from the App Store. Then:
     - open System Settings → Privacy & Security, scroll down, and click "Open Anyway"
       next to ChurchStream; or
     - in Finder, Control-click ChurchStream.app, choose Open, then Open again.
3. ChurchStream opens in its own window. Follow the setup steps.
4. When macOS asks whether ChurchStream may use the camera and microphone, click OK.
   When it asks whether ChurchStream may accept incoming network connections (or find
   devices on your local network), click Allow, so phones, tablets and network
   cameras can connect.

Every week
----------
- Double-click ChurchStream.app.
- To stop everything, close the ChurchStream window (or choose ChurchStream → Quit). It
  asks first if you are live, recording or projecting.
- The projector opens in its own full-screen window on the second screen.
- ChurchStream keeps the Mac awake while it's running. Plug the laptop in.

User manual
-----------
Click the "?" button at the top of the control panel (or open
http://localhost:8080/manual while ChurchStream is running).

Your settings, songs and recordings
-----------------------------------
They're in the "ChurchStream-data" folder in your home folder (in Finder: Go → Home).
Recordings are in ChurchStream-data/recordings. Updating ChurchStream (replacing
ChurchStream.app) keeps them. If you used an older ChurchStream, whose data sat in
this folder, it's copied there the first time you open the app.

Updates
-------
ChurchStream checks for a newer version by itself and shows it in the control panel.
Click Update: only what changed is downloaded (usually a few MB), never during a live
stream. Settings -> Advanced -> Updates to check by hand or turn the checks off.

Moving to another computer
--------------------------
Copy ChurchStream.app and the ChurchStream-data folder from your home folder.
`;

const README = `ChurchStream
============

Live streaming to YouTube and Facebook, song lyrics, Bible verses and lower thirds
for small churches. Everything runs on this one computer.

Getting started
---------------
1. Unzip this folder anywhere (for example to your Desktop or Documents).
2. Double-click ChurchStream.exe.
   The first time, Windows may say "Windows protected your PC".
   Click "More info", then "Run anyway". (The app is not code-signed.)
   If Windows Firewall asks, allow access on Private networks so tablets can connect.
3. ChurchStream opens in its own window. Follow the setup steps.

Every week
----------
- Double-click ChurchStream.exe.
- To stop everything, close the ChurchStream window. It asks first if you are live,
  recording or projecting.

User manual
-----------
Click the "?" button at the top of the control panel (or open
http://localhost:8080/manual while ChurchStream is running).

Updates
-------
ChurchStream checks for a newer version by itself and shows it in the control panel.
Click Update: only what changed is downloaded (usually a few MB), never during a live
stream. Settings -> Advanced -> Updates to check by hand or turn the checks off.

Moving to another computer
--------------------------
Copy the whole ChurchStream folder. Your settings, songs and Bibles are in the
"ChurchStream-data" folder next to ChurchStream.exe and come along automatically.

Recordings are saved in ChurchStream-data\\recordings.
`;

main().catch((err) => { console.error('\n✗ ' + err.message); process.exit(1); });
