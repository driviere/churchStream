'use strict';
// Videos inside a PowerPoint file (.pptx, .ppsx, .pptm). The slides themselves become pictures
// (lib/office.js → PDF), which leaves videos out, so they are read from the file here: which
// slide each is on, where on the slide, and PowerPoint's own settings for it (repeat, no sound,
// trimmed). The control panel then puts each video on its slide.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { readZip } = require('./unzip');
const ffmpegLib = require('./ffmpeg');

const ZIP_EXTS = ['.pptx', '.ppsx', '.pptm'];

const unescapeXml = (s) => s.replace(/&(lt|gt|quot|apos|amp);/g, (m, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[k]));
function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag || '');
  return m ? unescapeXml(m[1] ?? m[2]) : '';
}
const tagOf = (xml, name) => (new RegExp(`<${name}(?=[\\s/>])[^>]*>`).exec(xml) || [''])[0];

function relations(xml) {
  const out = {};
  for (const [tag] of String(xml || '').matchAll(/<Relationship\s[^>]*>/g)) out[attr(tag, 'Id')] = { target: attr(tag, 'Target'), external: attr(tag, 'TargetMode') === 'External' };
  return out;
}
// A relation's target, from the folder of the part that names it.
const resolvePart = (dir, target) => (target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(dir, target)));

// <a:xfrm> → { x, y, w, h } (and the space of what is inside it, for a group).
function xfrm(xml) {
  const m = /<(a|p):xfrm[\s>][\s\S]*?<\/\1:xfrm>/.exec(xml);
  if (!m) return null;
  const pair = (name, a, b) => { const t = tagOf(m[0], name); return t ? [Number(attr(t, a)) || 0, Number(attr(t, b)) || 0] : null; };
  const off = pair('a:off', 'x', 'y');
  const ext = pair('a:ext', 'cx', 'cy');
  if (!off || !ext || !ext[0] || !ext[1]) return null;
  return { x: off[0], y: off[1], w: ext[0], h: ext[1], chOff: pair('a:chOff', 'x', 'y'), chExt: pair('a:chExt', 'cx', 'cy') };
}

// The videos on one slide, in the slide's own units.
function slideVideos(xml, rels) {
  const found = [];
  const groups = [];
  for (const m of xml.matchAll(/<p:grpSp>|<\/p:grpSp>|<p:pic(?=[\s>])[\s\S]*?<\/p:pic>/g)) {
    if (m[0] === '<p:grpSp>') {
      const props = /<p:grpSpPr[\s>][\s\S]*?<\/p:grpSpPr>/.exec(xml.slice(m.index));
      groups.push(props && xfrm(props[0]));
      continue;
    }
    if (m[0] === '</p:grpSp>') { groups.pop(); continue; }
    const pic = m[0];
    const link = tagOf(pic, 'a:videoFile');
    if (!link) continue;
    const rel = rels[attr(tagOf(pic, 'p14:media'), 'r:embed')] || rels[attr(link, 'r:link')];
    if (!rel) continue;
    let box = xfrm((/<p:spPr[\s>][\s\S]*?<\/p:spPr>/.exec(pic) || [''])[0]);
    // Inside groups: from each group's own space to the one around it.
    for (const g of [...groups].reverse()) {
      if (!box || !g || !g.chOff || !g.chExt || !g.chExt[0] || !g.chExt[1]) continue;
      const kx = g.w / g.chExt[0];
      const ky = g.h / g.chExt[1];
      box = { x: g.x + (box.x - g.chOff[0]) * kx, y: g.y + (box.y - g.chOff[1]) * ky, w: box.w * kx, h: box.h * ky };
    }
    const shape = tagOf(pic, 'p:cNvPr');
    const trim = tagOf(pic, 'p14:trim');
    // Repeat and mute are in the slide's timings, by the shape's number.
    const node = [...xml.matchAll(/<p:video(?=[\s>])[\s\S]*?<\/p:video>/g)].map((v) => v[0]).find((v) => attr(tagOf(v, 'p:spTgt'), 'spid') === attr(shape, 'id')) || '';
    found.push({
      name: attr(shape, 'name'), box, target: rel.target, external: rel.external,
      trimStart: Number(attr(trim, 'st')) || 0, trimEnd: Number(attr(trim, 'end')) || 0, // ms taken off each end
      loop: attr(tagOf(node, 'p:cTn'), 'repeatCount') === 'indefinite',
      muted: /^(1|true)$/.test(attr(tagOf(node, 'p:cMediaNode'), 'mute')),
    });
  }
  return found;
}

// The whole file → { total, visible, slides: [{ page, visiblePage, hidden, videos }] }, with
// each video's place as fractions of the slide. `page` counts from 0 in the slide order.
function readVideos(buf) {
  const parts = new Map(readZip(buf).map((e) => [e.name, e]));
  const text = (name) => (parts.has(name) ? parts.get(name).read().toString('utf8') : '');
  const pres = text('ppt/presentation.xml');
  const presRels = relations(text('ppt/_rels/presentation.xml.rels'));
  const size = tagOf(pres, 'p:sldSz');
  const W = Number(attr(size, 'cx')) || 12192000;
  const H = Number(attr(size, 'cy')) || 6858000;
  const slides = [];
  let visible = 0;
  for (const [tag] of pres.matchAll(/<p:sldId\s[^>]*>/g)) {
    const rel = presRels[attr(tag, 'r:id')];
    const name = rel ? resolvePart('ppt', rel.target) : '';
    const xml = text(name);
    const hidden = /^(0|false)$/.test(attr(tagOf(xml, 'p:sld'), 'show'));
    const dir = path.posix.dirname(name);
    const videos = slideVideos(xml, relations(text(`${dir}/_rels/${path.posix.basename(name)}.rels`))).map(({ box, target, external, ...v }) => {
      const part = external ? '' : resolvePart(dir, target);
      const b = box || { x: 0, y: 0, w: W, h: H };
      return { ...v, part: parts.has(part) ? part : '', x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H, aspect: W / H };
    });
    slides.push({ page: slides.length, visiblePage: hidden ? -1 : visible++, hidden, videos });
  }
  return { total: slides.length, visible, slides, read: (part) => parts.get(part).read() };
}

// Can the projector's browser play this file as it is? (`info`: what "ffmpeg -i" says.)
function browserPlays(ext, info) {
  if (!['.mp4', '.m4v', '.mov', '.webm'].includes(ext)) return false;
  const v = /Stream #.*Video: (\w+)([^\n]*)/.exec(info);
  if (!v || !['h264', 'vp8', 'vp9', 'av1'].includes(v[1])) return false;
  if (v[1] === 'h264' && !/yuvj?420p[(,\s]/.test(v[2])) return false;
  const a = /Stream #.*Audio: (\w+)/.exec(info);
  return !a || ['aac', 'mp3', 'opus', 'vorbis'].includes(a[1]);
}
const durationOf = (info) => { const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(info); return d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0; };

// Save one video as a clip in the media folder; made into an MP4 when the browser couldn't play
// it (WMV, AVI, …) or when PowerPoint shows only part of it.
async function saveVideo(data, part, v, { mediaDir, ffmpegPath }) {
  const ext = path.posix.extname(part).toLowerCase();
  const base = `clip-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const raw = path.join(mediaDir, base + (/^\.\w{2,4}$/.test(ext) ? ext : '.bin'));
  fs.writeFileSync(raw, data);
  if (!ffmpegPath) {
    if (['.mp4', '.m4v', '.mov', '.webm'].includes(ext)) return { file: path.basename(raw), duration: 0 };
    fs.unlinkSync(raw);
    throw new Error('FFmpeg is needed for this kind of video');
  }
  const { out: info } = await ffmpegLib.run(ffmpegPath, ['-hide_banner', '-i', raw], 15000);
  const full = durationOf(info);
  const from = v.trimStart / 1000;
  const length = full - from - v.trimEnd / 1000;
  const trimmed = (v.trimStart || v.trimEnd) && length > 0.1;
  if (!trimmed && browserPlays(ext, info)) return { file: path.basename(raw), duration: full };
  const made = path.join(mediaDir, base + '-p.mp4');
  const r = await ffmpegLib.run(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...(trimmed ? ['-ss', String(from), '-t', String(length)] : []), '-i', raw,
    '-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale='trunc(min(1920,iw)/2)*2':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart', made], 30 * 60000);
  fs.rmSync(raw, { force: true });
  if (r.code !== 0) { fs.rmSync(made, { force: true }); throw new Error(r.out.trim().split('\n').pop() || 'could not be converted'); }
  return { file: path.basename(made), duration: trimmed ? length : full };
}

// A presentation → { total, visible, videos: [{ page, visiblePage, video }], notes: [text] }.
// Never throws: a video that can't be used becomes a note, and the slides still work.
async function extractVideos(buf, name, { mediaDir, ffmpegPath }) {
  const out = { total: 0, visible: 0, videos: [], notes: [] };
  if (!ZIP_EXTS.includes(path.extname(String(name || '')).toLowerCase())) return out;
  let deck;
  try { deck = readVideos(buf); } catch { return out; }
  out.total = deck.total; out.visible = deck.visible;
  const saved = new Map(); // the same video on several slides is kept once
  for (const sl of deck.slides) {
    const usable = sl.videos.filter((v) => v.part);
    const at = `Slide ${sl.page + 1}`;
    if (usable.length < sl.videos.length) out.notes.push(`${at}: the video is a link, not part of the PowerPoint file. Add it with + Add → Video, music or YouTube.`);
    if (usable.length > 1) out.notes.push(`${at} has ${usable.length} videos: only the first one plays.`);
    const v = usable[0];
    if (!v) continue;
    try {
      const key = [v.part, v.trimStart, v.trimEnd].join('|');
      if (!saved.has(key)) saved.set(key, await saveVideo(deck.read(v.part), v.part, v, { mediaDir, ffmpegPath }));
      const { file, duration } = saved.get(key);
      const video = cleanSlideVideo({ file: 'media:' + file, duration, x: v.x, y: v.y, w: v.w, h: v.h, aspect: v.aspect, loop: v.loop, muted: v.muted });
      if (video) out.videos.push({ page: sl.page, visiblePage: sl.visiblePage, video });
    } catch (err) { out.notes.push(`${at}: the video could not be used (${err.message}).`); }
  }
  return out;
}

// A slide's video as kept in the order of service.
function cleanSlideVideo(v) {
  if (!v || typeof v !== 'object' || !/^media:clip-[\w-]+\.(mp4|m4v|mov|webm)$/i.test(String(v.file || ''))) return undefined;
  const num = (x, lo, hi, d) => (Number.isFinite(Number(x)) && x !== null ? Math.max(lo, Math.min(hi, Number(x))) : d);
  const r4 = (x) => Math.round(x * 10000) / 10000;
  return {
    file: v.file, duration: Math.round(num(v.duration, 0, 86400, 0) * 100) / 100,
    x: r4(num(v.x, -1, 1, 0)), y: r4(num(v.y, -1, 1, 0)), w: r4(num(v.w, 0.01, 2, 1)), h: r4(num(v.h, 0.01, 2, 1)),
    aspect: r4(num(v.aspect, 0.2, 5, 16 / 9)), loop: !!v.loop, muted: !!v.muted,
  };
}

module.exports = { extractVideos, readVideos, cleanSlideVideo, browserPlays };
