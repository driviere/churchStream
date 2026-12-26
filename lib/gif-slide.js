'use strict';
// A GIF slide on the live stream. On the screens the browser plays the GIF itself, but the
// stream's slides are still pictures that FFmpeg re-reads 4 times a second (lib/stream.js), so
// while a GIF is on screen this makes its pictures at that pace, fitted on black like any
// picture slide. It works in every view (Slides, Slides + camera, studio scenes).
const { spawn } = require('child_process');

const FPS = 4;

function gifArgs(file, { width: W, height: H }) {
  return ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-re', '-ignore_loop', '0', '-i', file, // repeats as often as the GIF itself says, like the browser
    '-filter_complex', `color=black:s=${W}x${H}:r=${FPS}[b];[0:v]fps=${FPS},format=rgba,scale=${W}:${H}:force_original_aspect_ratio=decrease[g];[b][g]overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuvj420p`,
    '-c:v', 'mjpeg', '-q:v', '3', '-f', 'mjpeg', 'pipe:1'];
}

class GifSlide {
  constructor({ ffmpegPath, onPicture }) {
    this.ffmpegPath = ffmpegPath;
    this.onPicture = onPicture;
    this.key = '';
    this.proc = null;
    this.drawing = false; // its pictures are on the stream now
  }

  // Which GIF is on screen (null: none).
  show(file, size) {
    const key = file ? `${file}|${size.width}x${size.height}` : '';
    if (key === this.key) return;
    this.stop();
    this.key = key;
    if (!file) return;
    const p = spawn(this.ffmpegPath, gifArgs(file, size), { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    this.proc = p;
    p.on('error', () => {}); // the still picture from the control panel stays
    let buf = Buffer.alloc(0);
    p.stdout.on('data', (d) => {
      if (this.proc !== p) return;
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      for (let end = buf.indexOf('ffd9', 0, 'hex'); end >= 0; end = buf.indexOf('ffd9', 0, 'hex')) {
        this.drawing = true;
        this.onPicture(buf.subarray(0, end + 2));
        buf = buf.subarray(end + 2);
      }
    });
  }

  stop() {
    const p = this.proc;
    this.proc = null;
    this.key = '';
    this.drawing = false;
    if (p) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  }
}

module.exports = { GifSlide, gifArgs };
