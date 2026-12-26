'use strict';
// The link between the server and the desktop app's windows (desktop/main.js). In the app the
// server runs in its own process (an Electron "utility process"); from source (node server.js)
// there is no app, and `active` is false.
const port = process.env.CHURCHSTREAM_DESKTOP === '1' && process.parentPort ? process.parentPort : null;
const handlers = new Map();
if (port) port.on('message', ({ data }) => { const h = data && handlers.get(data.type); if (h) h(data); });

module.exports = {
  active: !!port,
  send(message) { if (port) port.postMessage(message); },
  on(type, handler) { handlers.set(type, handler); },
};
