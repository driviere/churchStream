'use strict';
// GIF slides and the videos inside PowerPoint files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { readZip } = require('../lib/unzip');
const { writeZip } = require('../lib/zip');
const { extractVideos, readVideos, cleanSlideVideo, browserPlays } = require('../lib/pptx-video');
const { GifSlide } = require('../lib/gif-slide');
const { onSlideFilter } = require('../lib/media');
const { App } = require('../lib/app');

// The builds run these again with ChurchStream's own FFmpeg on the path (CS_NEED_FFMPEG: then a
// missing one is a failure, not a skip).
const NO_FFMPEG = spawnSync('ffmpeg', ['-version']).status !== 0 && !process.env.CS_NEED_FFMPEG;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cs-slides-'));
const make = (file, ...args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', ...args, file]); assert.equal(r.status, 0, String(r.stderr)); return file; };
const pixel = (raw, W, x, y) => [...raw.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)];

// three-slides.pptx, made 4:3 (9144000 × 6858000), with a video on slide 2, in its bottom right quarter.
function deckWithVideo(video, { ext = 'mp4', trim = '', timing = '', hideFirst = false, linked = false, group = false } = {}) {
  const pic = `<p:pic><p:nvPicPr><p:cNvPr id="9" name="Baptism"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="rId90"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rId91">${trim}</p14:media></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill/>`
    + '<p:spPr><a:xfrm><a:off x="4572000" y="3429000"/><a:ext cx="4572000" cy="3429000"/></a:xfrm></p:spPr></p:pic>';
  const shape = group ? `<p:grpSp><p:nvGrpSpPr/><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="3429000"/><a:chOff x="0" y="0"/><a:chExt cx="9144000" cy="6858000"/></a:xfrm></p:grpSpPr>${pic}</p:grpSp>` : pic;
  const entries = readZip(fs.readFileSync(path.join(__dirname, 'fixtures', 'three-slides.pptx'))).map((e) => {
    let data = e.read();
    const edit = (fn) => { const a = data.toString('utf8'); const b = fn(a); assert.notEqual(a, b, e.name); data = Buffer.from(b); };
    if (e.name === 'ppt/presentation.xml') edit((x) => x.replace(/<p:sldSz [^>]*>/, '<p:sldSz cx="9144000" cy="6858000"/>'));
    if (e.name === 'ppt/slides/slide1.xml' && hideFirst) edit((x) => x.replace('<p:sld ', '<p:sld show="0" '));
    if (e.name === 'ppt/slides/slide2.xml') edit((x) => x.replace('</p:spTree>', shape + '</p:spTree>').replace('</p:sld>', timing + '</p:sld>'));
    if (e.name === 'ppt/slides/_rels/slide2.xml.rels') {
      const rel = (id, type) => `<Relationship Id="${id}" Type="${type}" ${linked ? 'Target="https://youtu.be/x" TargetMode="External"' : `Target="../media/media1.${ext}"`}/>`;
      edit((x) => x.replace('</Relationships>', rel('rId90', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/video') + rel('rId91', 'http://schemas.microsoft.com/office/2007/relationships/media') + '</Relationships>'));
    }
    if (e.name === '[Content_Types].xml') edit((x) => x.replace('<Default ', '<Default Extension="mp4" ContentType="video/mp4"/><Default '));
    return { name: e.name, data };
  });
  if (!linked) entries.push({ name: `ppt/media/media1.${ext}`, data: video });
  return writeZip(entries);
}
const mp4 = () => fs.readFileSync(make(path.join(tmp(), 'v.mp4'), '-i', 'color=red:s=320x240:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'));

test('PowerPoint videos: found on their slide, at their place, with their settings', () => {
  const timing = '<p:timing><p:tnLst><p:par><p:cTn id="1"><p:childTnLst><p:video><p:cMediaNode vol="80000" mute="1"><p:cTn id="7" repeatCount="indefinite"/><p:tgtEl><p:spTgt spid="9"/></p:tgtEl></p:cMediaNode></p:video></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
  const d = readVideos(deckWithVideo(Buffer.from('v'), { timing, hideFirst: true, trim: '<p14:trim st="500" end="1000"/>' }));
  assert.deepEqual([d.total, d.visible], [3, 2]);
  assert.deepEqual(d.slides.map((s) => [s.page, s.visiblePage, s.videos.length]), [[0, -1, 0], [1, 0, 1], [2, 1, 0]]);
  const v = d.slides[1].videos[0];
  assert.deepEqual([v.x, v.y, v.w, v.h], [0.5, 0.5, 0.5, 0.5]);
  assert.equal(v.aspect, 4 / 3);
  assert.deepEqual([v.loop, v.muted, v.trimStart, v.trimEnd, v.part], [true, true, 500, 1000, 'ppt/media/media1.mp4']);
  const g = readVideos(deckWithVideo(Buffer.from('v'), { group: true })).slides[1].videos[0];
  assert.deepEqual([g.x, g.y, g.w, g.h, g.loop, g.muted], [0.25, 0.25, 0.25, 0.25, false, false]);
});

test('PowerPoint videos: saved as they are, trimmed, or converted when the browser cannot play them', { skip: NO_FFMPEG, timeout: 60000 }, async () => {
  const mediaDir = tmp();
  const opts = { mediaDir, ffmpegPath: 'ffmpeg' };
  const data = mp4();
  const plain = await extractVideos(deckWithVideo(data), 'Sermon.pptx', opts);
  assert.deepEqual(plain.notes, []);
  assert.equal(plain.videos[0].page, 1);
  assert.equal(plain.videos[0].video.duration, 3);
  assert.deepEqual(fs.readFileSync(path.join(mediaDir, plain.videos[0].video.file.slice(6))), data);
  const cut = await extractVideos(deckWithVideo(data, { trim: '<p14:trim st="500" end="1000"/>' }), 'Sermon.pptx', opts);
  assert.equal(cut.videos[0].video.duration, 1.5);
  const avi = fs.readFileSync(make(path.join(tmp(), 'v.avi'), '-i', 'testsrc=s=321x241:d=1', '-c:v', 'mpeg4'));
  const conv = await extractVideos(deckWithVideo(avi, { ext: 'avi' }), 'Sermon.pptx', opts);
  const f = path.join(mediaDir, conv.videos[0].video.file.slice(6));
  assert.ok(browserPlays('.mp4', String(spawnSync('ffmpeg', ['-hide_banner', '-i', f]).stderr)));
  const left = fs.readdirSync(mediaDir).length;
  assert.equal(left, 3); // no originals left behind
  const bad = await extractVideos(deckWithVideo(Buffer.from('not a video')), 'Sermon.pptx', opts);
  assert.equal(bad.videos.length, 0);
  assert.match(bad.notes[0], /^Slide 2: the video could not be used/);
  assert.equal(fs.readdirSync(mediaDir).length, left);
  const link = await extractVideos(deckWithVideo(null, { linked: true }), 'Sermon.pptx', opts);
  assert.equal(link.videos.length, 0);
  assert.match(link.notes[0], /is a link/);
  assert.deepEqual((await extractVideos(Buffer.from('x'), 'old.ppt', opts)).videos, []);
  assert.deepEqual((await extractVideos(Buffer.from('x'), 'broken.pptx', opts)).videos, []);
});

test('a slide video never names a file outside the media folder', () => {
  for (const file of ['media:../../secret.mp4', '/etc/passwd', 'media:clip-a.exe', '']) assert.equal(cleanSlideVideo({ file }), undefined);
  assert.equal(cleanSlideVideo({ file: 'media:clip-a.mp4', w: 99, aspect: 0 }).w, 2);
});

test('stream: a slide video is drawn at its place on the slide picture', { skip: NO_FFMPEG }, () => {
  const dir = tmp();
  const slide = make(path.join(dir, 's.jpg'), '-i', 'color=blue:s=640x480', '-frames:v', '1');
  const clip = make(path.join(dir, 'c.mp4'), '-i', 'color=red:s=320x240:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p');
  const W = 640; const H = 360;
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', clip, '-loop', '1', '-framerate', '30', '-i', slide,
    '-filter_complex', onSlideFilter({ x: 0.5, y: 0.5, w: 0.5, h: 0.5, aspect: 4 / 3 }, { W, H, fps: 30, input: 1 }), '-map', '[pic]', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1e9 });
  assert.equal(r.status, 0, String(r.stderr));
  assert.equal(r.stdout.length / (W * H * 3), 30); // ends with the video
  // A 4:3 slide in a 16:9 picture: x 80–560; the video in its bottom right quarter.
  const [black, blue, red] = [pixel(r.stdout, W, 30, 300), pixel(r.stdout, W, 200, 90), pixel(r.stdout, W, 440, 270)];
  assert.ok(black.every((c) => c < 30), String(black));
  assert.ok(blue[2] > 200 && blue[0] < 40, String(blue));
  assert.ok(red[0] > 200 && red[2] < 40, String(red));
});

test('stream: a GIF slide gives moving pictures, fitted on black, and stops with the slide', { skip: NO_FFMPEG, timeout: 20000 }, async () => {
  const gif = make(path.join(tmp(), 'a.gif'), '-i', 'testsrc=s=100x100:r=10:d=1', '-loop', '0');
  const pics = [];
  const g = new GifSlide({ ffmpegPath: 'ffmpeg', onPicture: (b) => pics.push(Buffer.from(b)) });
  g.show(gif, { width: 640, height: 360 });
  for (let i = 0; i < 100 && pics.length < 7; i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(pics.length >= 7, 'repeats after its one second');
  assert.ok(g.drawing);
  assert.ok(!pics[0].equals(pics[1]));
  g.show(null);
  const n = pics.length;
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(pics.length, n);
  assert.equal(g.drawing, false);
  const raw = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: pics[0], maxBuffer: 1e9 }).stdout;
  assert.equal(raw.length, 640 * 360 * 3);
  assert.ok(pixel(raw, 640, 40, 180).every((c) => c < 20));
});

test('a video with no sound plays for its whole length before the stream has ever run', { skip: NO_FFMPEG, timeout: 20000 }, async () => {
  const { MediaRelay } = require('../lib/media');
  const clip = make(path.join(tmp(), 'c.mp4'), '-i', 'color=red:s=320x240:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p');
  const relay = await new MediaRelay({ ffmpegPath: 'ffmpeg' }).ready;
  const t = Date.now();
  relay.play({ id: 'x', kind: 'video', path: clip, title: 'x' });
  const { error } = await new Promise((r) => relay.once('ended', r));
  // FFmpeg reads a little ahead; the clip leaves the screen when the last of it has played.
  while (relay.now) await new Promise((r) => setTimeout(r, 20));
  const took = Date.now() - t;
  relay.close();
  assert.equal(error, '');
  assert.ok(took > 1700, `ended after ${took} ms`);
});

// Slides 0 and 2 are plain; slide 1 has a video.
function fakeApp() {
  const plays = [];
  const file = path.join(tmp(), 'clip-a.mp4');
  fs.writeFileSync(file, '');
  const relay = { now: null, play(i) { plays.push(i); this.now = { ...i, startedAt: Date.now() }; }, stop() { this.now = null; }, pause() { this.now.paused = true; } };
  const app = Object.create(App.prototype);
  Object.assign(app, { state: { live: null, plan: { items: [] } }, relay, plays, yt: { now: null }, cfg: { theme: {} }, changed() {}, mediaPath: () => file, sabbath: () => null });
  const video = { file: 'media:clip-a.mp4', x: 0.5, y: 0.5, w: 0.5, h: 0.5, aspect: 4 / 3, duration: 3 };
  const item = { key: 'k', kind: 'images', title: 'Sermon', slides: [0, 1, 2].map((i) => ({ image: `media:slide-${i}.jpg`, ...(i === 1 ? { video } : {}) })) };
  return { app, item };
}

test('a slide video plays with its slide, and can be stopped and played again', () => {
  const { app, item } = fakeApp();
  app.showItem(item);
  assert.equal(app.plays.length, 0);
  app.step(1);
  assert.equal(app.plays.length, 1);
  assert.equal(app.plays[0].on.x, 0.5);
  assert.match(app.plays[0].on.picture, /slide-1\.jpg$/);
  app.goTo(1); // tapping the slide again doesn't interrupt it
  assert.equal(app.plays.length, 1);
  app.mediaControl({ action: 'stop' });
  assert.equal(app.relay.now, null);
  app.mediaControl({ action: 'play' });
  assert.equal(app.plays.length, 2);
  app.setToggle('clear', true);
  assert.equal(app.relay.now, null);
  app.goTo(1);
  app.step(1);
  assert.equal(app.relay.now, null);
  assert.equal(app.state.live.index, 2);
});

test('stepping slides behind a video logo leaves the logo playing', () => {
  const { app, item } = fakeApp();
  app.showItem(item);
  app.state.logo = true;
  app.relay.now = { id: 'logo' };
  app.step(1);
  assert.equal(app.relay.now.id, 'logo');
  assert.equal(app.plays.length, 0);
});

test('server: GIFs are slides only; slide videos stay in the service and its file', { skip: NO_FFMPEG, timeout: 30000 }, async () => {
  const data = tmp();
  const port = 21000 + Math.floor(Math.random() * 1000);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--port', String(port)],
    { env: { ...process.env, CHURCHSTREAM_DATA: data, CHURCHSTREAM_NO_BROWSER: '1' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const post = async (p, body, type = 'application/json') => (await fetch(base + p, { method: 'POST', headers: { 'content-type': type }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) })).json();
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/api/state')).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
    const gif = fs.readFileSync(make(path.join(tmp(), 'a.gif'), '-i', 'testsrc=s=64x64:r=10:d=1'));
    const up = await post('/api/media?kind=slide', gif, 'image/gif');
    assert.match(up.name, /^media:slide-.*\.gif$/);
    assert.equal((await fetch(`${base}/media/${up.name.slice(6)}`)).headers.get('content-type'), 'image/gif');
    assert.match((await post('/api/media?kind=background', gif, 'image/gif')).error, /PNG, JPG, WebP or SVG/);
    const clip = await post('/api/upload?name=v.mp4', mp4(), 'application/octet-stream');
    await post('/api/plan', { items: [{ kind: 'images', title: 'S', slides: [{ image: up.name, video: { file: clip.id, x: 0.5, aspect: 1.5 } }] }] });
    const state = await (await fetch(base + '/api/state')).json();
    const it = await post('/api/plan/open', { uid: state.plan.items[0].uid });
    assert.equal(it.slides[0].video.file, clip.id);
    assert.equal(it.slides[0].video.x, 0.5);
    const file = Buffer.from(await (await fetch(base + '/api/service/export?name=x')).arrayBuffer());
    const names = readZip(file).map((e) => e.name);
    assert.ok(names.includes('media/' + clip.file) && names.includes('media/' + up.name.slice(6)), names.join());
    const gifPath = path.join(data, 'media', up.name.slice(6));
    if (fs.existsSync(gifPath)) { fs.unlinkSync(gifPath); await post('/api/service/import', file, 'application/octet-stream'); assert.ok(fs.existsSync(gifPath)); } else assert.fail('media folder moved: ' + gifPath);
  } finally { srv.kill(); }
});
