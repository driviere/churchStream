'use strict';
// Runs ChurchStream's server inside the desktop app (desktop/main.js starts this as its own
// process): the copy built into the program, or a newer app pack that the updater downloaded
// (only a few MB: the program and FFmpeg rarely change, so they aren't downloaded again).
// See lib/packs.js for the rules, and lib/updater.js. Bundled by scripts/build-exe.js.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { dataDirFor } = require('../lib/datadir');
const { chooseApp } = require('../lib/packs');

const builtinDir = process.env.CHURCHSTREAM_BUILTIN;
const appRoot = process.env.CHURCHSTREAM_ROOT;
let pick = { kind: 'builtin' };
try {
  const dataDir = dataDirFor(appRoot, true);
  const builtin = JSON.parse(fs.readFileSync(path.join(builtinDir, 'pack.json'), 'utf8'));
  pick = chooseApp({ appsDir: path.join(dataDir, 'app'), runDir: path.join(dataDir, 'run'), builtinVersion: builtin.version, shell: Number(process.env.CHURCHSTREAM_SHELL) || 0 });
} catch { /* anything odd: the built-in copy */ }

if (pick.kind === 'pack') process.env.CHURCHSTREAM_PACK = pick.dir;
else {
  if (pick.failed) process.env.CHURCHSTREAM_UPDATE_FAILED = pick.failed;
  delete process.env.CHURCHSTREAM_PACK;
}

// A start that fails must end this process, so the app notices.
try {
  const filename = path.join(pick.kind === 'pack' ? pick.dir : builtinDir, 'churchstream.cjs');
  const m = new Module(filename, null);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(fs.readFileSync(filename, 'utf8'), filename);
} catch (err) {
  console.error(err);
  process.exit(1);
}
