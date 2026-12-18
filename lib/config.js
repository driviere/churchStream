'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

// Everything the setup wizard can change. The user never has to edit this file by hand.
const DEFAULTS = {
  setupComplete: false,
  churchName: '',
  location: { lat: null, lng: null }, // for sunset / Sabbath times (Settings → General)
  port: 8080,
  httpsPort: 8443,              // the phone camera page (phones only allow the camera over https)
  phoneToken: '',               // secret part of the phone camera address (made on first start)
  ffmpegPath: '',               // empty = auto (bundled ffmpeg\ffmpeg.exe, then PATH)
  video: {
    type: 'testsrc',            // 'dshow' (USB webcam / HDMI capture) | 'rtsp' (IP camera) | 'phone' (phone browser, see lib/phonecam.js) | 'testsrc'
    device: '',                 // dshow video device name
    rtspUrl: '',
  },
  video2: {                     // optional second camera (video only); switched on air with Camera 1 / Camera 2
    type: 'none',               // 'none' | 'dshow' | 'rtsp' | 'phone' | 'testsrc'
    device: '',
    rtspUrl: '',
  },
  video3: { type: 'none', device: '', rtspUrl: '' },   // cameras 3 and 4 (the studio on the stream page)
  video4: { type: 'none', device: '', rtspUrl: '' },
  activeCamera: 1,              // which camera is on air
  scenes: [],                   // the stream page's own scenes: [{ id, name, group, layers: [{ source, x, y, w, h, crop, border }] }]
  studio: { mode: 'quick', transition: { type: 'fade', ms: 600 } }, // 'quick': a scene goes on air at once; 'studio': Preview first
  audio2: { device: '' },      // a second microphone (studio): its device, or '' for none
  audioMix: { mic: { gain: 1, mute: false }, media: { gain: 1, mute: false }, mic2: { gain: 1, mute: false }, master: { gain: 1, mute: false } }, // the stream page's sound mixer
  graphics: [],                 // the stream page's pictures: [{ id, name, file, position: 'tr' | 'tl' | 'br' | 'lower' | 'full' }]
  titleStyle: 'classic',        // titles on the stream page: 'classic' | 'bar' | 'minimal'
  studioEnabled: true,          // scenes and transitions on the stream page (off: the simple switching, a little less work for the computer)
  checkUpdates: true,           // look for a newer ChurchStream on GitHub (it is only downloaded on a click)
  recordQuality: 'stream',      // 'stream' (same file as the stream) | 'hd' 720p | 'fullhd' 1080p | 'best' 1080p, higher bitrate
  recordCameras: false,         // when recording, also record each camera on its own (no slides or names)
  startScreen: { enabled: false, minutes: 5, message: 'Our service begins in' },          // countdown on the stream when going live
  endScreen: { enabled: false, seconds: 30, text: 'Thank you for worshipping with us' },  // shown before the stream ends
  audio: {
    source: 'device',           // 'device' (dshow mic / capture audio) | 'camera' (RTSP audio) | 'none'
    device: '',                 // dshow audio device name
    cleanup: 'off',             // 'off' | 'light' | 'strong': noise reduction, even volume, no distortion
    delayMs: 0,                 // lip-sync: delay the sound (0–1000 ms) when it arrives before the picture
    gainDb: 0,                  // microphone level, −12…+12 dB
  },
  quality: 'good',              // 'good' 720p | 'low' 480p | 'high' 1080p
  encoder: 'auto',
  outputs: {
    youtube: { enabled: false, key: '' },
    facebook: { enabled: false, key: '' },
    custom: { enabled: false, url: '' },
  },
  record: false,
  streamCaptions: true,         // show lyrics/verses on the stream as well as the projector
  lowerThirdOnProjector: false, // also show names (lower thirds) on the projector screens
  streamScene: 'camera',        // what the stream shows: 'camera' | 'slides' | 'pip' | 'auto'
  tickerOnProjector: false,     // also scroll the ticker on the projector screens
  clockOnProjector: false,      // show the time of day on the projector screens
  clockStyle: 'corner',         // 'corner' (small, top right) | 'large' (big in the centre, instead of the slide)
  tickerSpeed: 'normal',        // 'slow' | 'normal' | 'fast'
  broadcastTitle: '{church} · Worship Service · {date}',
  mediaSound: 'direct',         // videos & music on the stream: 'direct' (mixed in) | 'desk' (comes back through the sound desk)
  musicVolume: 0.4,
  musicFiles: [],
  musicYouTube: null,
  defaultTemplate: '',          // the 'usual order' New service starts from           // last YouTube link used for background music
  musicRoom: true,              // also play background music through this computer's speakers
  projector: { autoLaunch: false, x: null, y: null, monitor: '' },
  theme: { background: '', logo: '', logoName: false, logoSize: 'medium', textScale: 1, minText: 3.2, overflow: true, font: 'inter', align: 'center', outline: false, position: 'middle' },
  uiTheme: 'light',             // control panel: 'light' | 'dark'
  bible: { translation: 'kjv', versesPerSlide: 1 }, // 1 = one verse on each screen; 0 = as many as fit
  hymnal: { default: 'SDAH' },
  lowerThirdPresets: [
    { name: 'Welcome', title: 'We are glad you are here' },
  ],
  controlPassword: '',
};

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function merge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

let current = null;

function load() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(paths.configFile, 'utf8')); } catch { /* first run */ }
  current = merge(DEFAULTS, saved);
  return current;
}

function get() { return current || load(); }

function update(patch) {
  current = merge(get(), patch);
  fs.mkdirSync(path.dirname(paths.configFile), { recursive: true });
  const tmp = paths.configFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(current, null, 2));
  fs.renameSync(tmp, paths.configFile);
  return current;
}

// Config safe to send to browsers: stream keys are masked.
function publicView(cfg = get()) {
  const mask = (s) => (s ? '••••' + String(s).slice(-4) : '');
  return {
    ...cfg,
    controlPassword: cfg.controlPassword ? '••••' : '',
    phoneToken: undefined, // only behind the password: GET /api/phone-camera/info
    outputs: {
      youtube: { enabled: cfg.outputs.youtube.enabled, key: mask(cfg.outputs.youtube.key), hasKey: !!cfg.outputs.youtube.key },
      facebook: { enabled: cfg.outputs.facebook.enabled, key: mask(cfg.outputs.facebook.key), hasKey: !!cfg.outputs.facebook.key },
      custom: { enabled: cfg.outputs.custom.enabled, url: cfg.outputs.custom.url ? mask(cfg.outputs.custom.url) : '', hasKey: !!cfg.outputs.custom.url },
    },
  };
}

module.exports = { DEFAULTS, load, get, update, merge, publicView };
