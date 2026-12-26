'use strict';
// Opens the projector page full-screen (kiosk) on the chosen monitor using Microsoft Edge,
// which is already installed on every Windows PC. Falls back to Chrome / Chromium.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const desktop = require('./desktop');
const { describeMonitor } = require('../desktop/screens');

function findBrowser() {
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const win = [];
  for (const base of pf) {
    win.push(path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    win.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  const home = process.env.HOME || '';
  const mac = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Chromium.app/Contents/MacOS/Chromium', 'Brave Browser.app/Contents/MacOS/Brave Browser']
    .flatMap((a) => ['/Applications/' + a, path.join(home, 'Applications', a)]);
  const unix = ['/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const list = process.platform === 'win32' ? win : process.platform === 'darwin' ? mac : unix;
  return list.find((p) => fs.existsSync(p)) || null;
}

// Where the projector window goes, from the displays connected right now (lib/ffmpeg.js
// listMonitors) and the one chosen in Settings → Projector:
// - the chosen display, if it is connected;
// - otherwise the first display that isn't the main (laptop) screen;
// - only the laptop screen: open in the background (minimized), so the control panel stays
//   visible. Plug the projector in, then close and reopen the window to put it there.
// When the displays can't be listed (Linux, or the listing failed), the saved position is used.
function pickScreen(monitors, saved = {}) {
  const list = Array.isArray(monitors) ? monitors : [];
  if (!list.length) return { monitor: saved.x != null ? { x: saved.x, y: saved.y } : null, background: false };
  const chosen = saved.monitor && list.find((m) => m.id === saved.monitor);
  const second = list.find((m) => !m.primary);
  if (list.length > 1 && (chosen || second)) return { monitor: chosen || second, background: false };
  return { monitor: null, background: true };
}

// Minimize the window of a browser just opened (by process id), as soon as it appears.
// Windows: PowerShell and user32 ShowWindowAsync. macOS: hide it through System Events (the
// first time, the Mac may ask to let ChurchStream control System Events; if not allowed, the
// window simply stays in front).
function minimizeSoon(pid) {
  if (process.platform === 'win32') {
    const ps = `$ErrorActionPreference='SilentlyContinue'
Add-Type -Namespace CS -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int n);'
for ($i = 0; $i -lt 80; $i++) { $p = Get-Process -Id ${pid}; if (-not $p) { break }; if ($p.MainWindowHandle -ne 0) { Start-Sleep -Milliseconds 300; [CS.Win]::ShowWindowAsync($p.MainWindowHandle, 6) | Out-Null; break }; Start-Sleep -Milliseconds 250 }`;
    spawn('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  } else if (process.platform === 'darwin') {
    const as = `tell application "System Events"
repeat 40 times
  try
    set p to first process whose unix id is ${pid}
    if (count of windows of p) > 0 then
      set visible of p to false
      exit repeat
    end if
  end try
  delay 0.25
end repeat
end tell`;
    spawn('osascript', ['-e', as], { stdio: 'ignore' }).on('error', () => {});
  }
}

class Projector {
  // onClosed: the app's projector window was closed by hand.
  constructor({ profileDir, onClosed = () => {} }) {
    this.profileDir = profileDir;
    this.proc = null;
    this.url = null; // the page shown, while open
    desktop.on('projector-closed', () => { this.proc = null; this.url = null; onClosed(); });
  }

  get open() { return !!this.proc; }

  // background: no projector connected; open a normal window and minimize it straight away.
  // auto: opened by itself at start-up (on a single screen it then stays minimized).
  launch(url, monitor, { background = false, auto = false, monitors = [] } = {}) {
    if (desktop.active) {
      // The desktop app makes the window (desktop/main.js); it replaces one already open.
      this.url = url;
      this.proc = { kill: () => desktop.send({ type: 'projector-close' }) };
      desktop.send({ type: 'projector-open', url, monitor: describeMonitor(monitors, monitor), known: monitors.length > 0, background, auto });
      return 'app';
    }
    this.close();
    const browser = findBrowser();
    if (!browser && process.platform === 'darwin') {
      // No Chrome/Edge on this Mac: open the projector page in the default browser (Safari).
      spawn('open', background ? ['-g', url] : [url], { stdio: 'ignore' }).on('error', () => {});
      return 'safari';
    }
    if (!browser) throw new Error('Microsoft Edge or Google Chrome was not found. Open the projector link manually.');
    const args = [
      `--user-data-dir=${this.profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-features=Translate',
      '--autoplay-policy=no-user-gesture-required', '--disable-session-crashed-bubble', '--hide-crash-restore-bubble',
    ];
    if (background) {
      // A plain window (not full screen), so it can be restored and moved by hand if needed.
      args.push('--window-position=40,40', '--window-size=960,540', `--app=${url}`);
    } else {
      if (monitor && Number.isFinite(monitor.x)) args.push(`--window-position=${monitor.x},${monitor.y}`);
      if (/msedge/i.test(browser)) args.push('--edge-kiosk-type=fullscreen');
      args.push('--kiosk', url);
    }
    const p = spawn(browser, args, { detached: false, stdio: 'ignore' });
    this.proc = p;
    if (background && p.pid) minimizeSoon(p.pid);
    // Only forget this window if it is still the current one (an earlier window closing late
    // must not make "Close projector" lose track of the new one).
    p.on('exit', () => { if (this.proc === p) this.proc = null; });
    p.on('error', () => { if (this.proc === p) this.proc = null; });
    return browser;
  }

  close() {
    if (this.proc) { try { this.proc.kill(); } catch { /* gone */ } this.proc = null; }
    this.url = null;
  }
}

module.exports = { Projector, findBrowser, pickScreen };
