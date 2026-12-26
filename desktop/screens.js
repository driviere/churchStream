'use strict';
// The server picks the projector's screen from the operating system's own list (lib/ffmpeg.js),
// whose positions can be scaled differently from the app's. So it says "the 2nd of the screens
// that aren't the main one, left to right", and that is found again here.
const order = (a, b) => a.x - b.x || a.y - b.y;

// monitor: { primary, rank }; displays: [{ x, y, width, height, primary }] → one of them, or null.
function findDisplay(displays, monitor) {
  if (!monitor) return null;
  const same = displays.filter((d) => d.primary === !!monitor.primary).sort(order);
  return same[Math.min(monitor.rank || 0, same.length - 1)] || null;
}

// What the server sends for the chosen one of its monitors.
function describeMonitor(monitors, chosen) {
  if (!chosen) return null;
  if (!(monitors || []).length) return null;
  const same = monitors.filter((m) => !!m.primary === !!chosen.primary).sort(order);
  return { primary: !!chosen.primary, rank: Math.max(0, same.findIndex((m) => m.x === chosen.x && m.y === chosen.y)) };
}

module.exports = { findDisplay, describeMonitor };
