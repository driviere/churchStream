'use strict';
// Where things live. Two modes:
//  - development: running `node server.js` from the repo; user data goes to ./userdata
//  - packaged:    running the ChurchStream desktop app; user data goes to
//                 ./ChurchStream-data next to the exe so the whole folder is portable, or
//                 where ChurchStream.ini says (the Windows installer: the home folder).
//                 See lib/datadir.js.
// An updated app pack (downloaded by lib/updater.js, started by scripts/launcher.cjs) runs
// from <data>/app/<version>; packDir is then that folder (its web pages and default data).
const path = require('path');
const { dataDirFor } = require('./datadir');

// In the desktop app, desktop/main.js says where the built-in files and the program are.
const builtinDir = process.env.CHURCHSTREAM_BUILTIN ? path.resolve(process.env.CHURCHSTREAM_BUILTIN) : null;
const packaged = !!builtinDir;

const appRoot = packaged ? path.resolve(process.env.CHURCHSTREAM_ROOT || path.dirname(process.execPath)) : path.resolve(__dirname, '..');
const dataDir = dataDirFor(appRoot, packaged);

module.exports = {
  packaged,
  builtinDir,
  appRoot,
  dataDir,
  packDir: process.env.CHURCHSTREAM_PACK ? path.resolve(process.env.CHURCHSTREAM_PACK) : null,
  configFile: path.join(dataDir, 'config.json'),
  planFile: path.join(dataDir, 'plan.json'),
  songsDir: path.join(dataDir, 'songs'),
  bibleDir: path.join(dataDir, 'bible'),
  mediaDir: path.join(dataDir, 'media'),
  recordingsDir: path.join(dataDir, 'recordings'),
  runDir: path.join(dataDir, 'run'),
  appsDir: path.join(dataDir, 'app'),
  ffmpegUpdatesDir: path.join(dataDir, 'ffmpeg'),
};
