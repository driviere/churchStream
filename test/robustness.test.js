'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { Bible } = require('../lib/bible');
const { recordingName, cameraFiles } = require('../lib/stream');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cs-test-'));

test('recordings: local time, and a restart never overwrites the file before', () => {
  const dir = tmp();
  const at = new Date(2026, 10, 28, 10, 30, 5);
  const a = recordingName(dir, at);
  assert.equal(path.basename(a), 'Service 2026-11-28 10h30.mkv');
  fs.writeFileSync(a, 'x');
  const b = recordingName(dir, at);
  assert.equal(path.basename(b), 'Service 2026-11-28 10h30 (2).mkv');
  // A camera's own recording counts too.
  fs.writeFileSync(cameraFiles(b, [1])[0], 'x');
  assert.equal(path.basename(recordingName(dir, at)), 'Service 2026-11-28 10h30 (3).mkv');
});

test('Bible: a damaged translation file is skipped, not fatal', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'bad.json.gz'), Buffer.from('not gzip at all'));
  const b = new Bible(dir);
  assert.equal(b.load('bad'), null);
  assert.deepEqual(b.list(), []);
  assert.ok(b.lookup('John 3:16', 'bad').error);
});

test('server: a malformed address gets 400, and ChurchStream keeps running', { timeout: 30000 }, async () => {
  const data = tmp();
  const port = 18000 + Math.floor(Math.random() * 1000);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--port', String(port)],
    { env: { ...process.env, CHURCHSTREAM_DATA: data, CHURCHSTREAM_NO_BROWSER: '1', CHURCHSTREAM_NO_MEDIA: '1' }, stdio: 'ignore' });
  const req = (p) => new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); resolve(res.statusCode); });
    r.on('error', () => resolve(0));
  });
  try {
    for (let i = 0; i < 100 && (await req('/api/state')) !== 200; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await req('/%'), 400);
    assert.equal(await req('/media/100%.png'), 400);
    assert.equal(await req('/api/state'), 200);
  } finally { srv.kill(); }
});

test('stream: "Go live" while already live keeps the stream, and cancels a pending end screen', async () => {
  const { App } = require('../lib/app');
  const app = Object.create(App.prototype);
  let starts = 0;
  Object.assign(app, {
    ffmpeg: { path: 'ffmpeg' }, syncOverlay() {}, changed() {},
    streamer: { status: { mode: 'live' }, want: 'live', proc: {}, start: async () => { starts++; }, stop: async () => {} },
  });
  app.setPhase('end', Date.now() + 60000);
  await app.startStream('live');
  assert.equal(starts, 0);
  assert.equal(app.phase, null);
  clearTimeout(app.phaseTimer);
  app.streamer.status.mode = 'preview';
  await app.startStream('live');
  assert.equal(starts, 1);
});

test('stream picture: a late, older slide picture never replaces a newer one', () => {
  const { App } = require('../lib/app');
  const app = Object.create(App.prototype);
  app.programFile = path.join(tmp(), 'program.jpg');
  const jpg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200, n)]);
  assert.equal(app.saveProgramImage(jpg(2), 'slide 2', 2000), true);
  assert.equal(app.saveProgramImage(jpg(1), 'slide 1', 1000), false);
  assert.equal(fs.readFileSync(app.programFile)[2], 2);
  assert.equal(app.saveProgramImage(jpg(3), 'slide 3', 3000), true);
});

test('server: a pasted reading is kept in the service, templates and service files', { timeout: 30000 }, async () => {
  const port = 19000 + Math.floor(Math.random() * 1000);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--port', String(port)],
    { env: { ...process.env, CHURCHSTREAM_DATA: tmp(), CHURCHSTREAM_NO_BROWSER: '1', CHURCHSTREAM_NO_MEDIA: '1' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const post = async (p, body, raw) => (await fetch(base + p, { method: 'POST', headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json' }, body: raw ? body : JSON.stringify(body) })).json();
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/api/state')).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 100)); }
    const r = await post('/api/bible/paste', { ref: 'John 3:16-17', abbrev: 'NRSV', text: '16 Placeholder one. 17 Placeholder two.' });
    assert.equal(r.slides.length, 2);
    const item = { kind: 'bible', title: r.title, subtitle: r.translation, ref: r.title, translation: 'nrsv', pasted: r.pasted };
    const open = async () => {
      const state = await (await fetch(base + '/api/state')).json();
      return post('/api/plan/open', { uid: state.plan.items[0].uid });
    };
    const check = async () => {
      const it = await open();
      assert.equal(it.subtitle, 'NRSV');
      assert.deepEqual(it.slides.map((s) => s.text), ['Placeholder one.', 'Placeholder two.']);
      assert.equal(it.slides[0].ref, 'John 3:16 NRSV');
    };
    await post('/api/plan', { items: [item] });
    await check();
    const file = Buffer.from(await (await fetch(base + '/api/service/export?name=x')).arrayBuffer());
    const templates = await post('/api/templates', { name: 'T' });
    await post('/api/plan', { items: [] });
    await post('/api/plan', { items: templates[0].items });
    await check();
    await post('/api/plan', { items: [] });
    const opened = await post('/api/service/import', file, true);
    assert.deepEqual(opened.bibles, []);
    await check();
    const live = await post('/api/live', { item: await open() });
    assert.equal(live.item.pasted.length, 2);
  } finally { srv.kill(); }
});
