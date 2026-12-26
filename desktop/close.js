'use strict';
// The question asked before ChurchStream closes: only when something is going out.
//   live: what the server says is on: { streaming: ['YouTube', …], recording: bool },
//         or null when it didn't answer (then ask anyway, to be safe)
//   projector: the projector window is open on a screen (not minimized)
// → { message, detail } or null (nothing live: close straight away).

const list = (items) => (items.length > 1 ? items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1] : items[0]);

function closeQuestion(live, projector) {
  if (!live) {
    return { message: 'Close ChurchStream?', detail: 'ChurchStream is not responding, so it can’t tell whether you are live. Closing stops any live stream, recording and projection.' };
  }
  const now = [];
  const streaming = live.streaming || [];
  if (streaming.length) now.push(`you are live on ${list(streaming)}`);
  if (live.recording) now.push('a recording is running');
  if (projector) now.push('the projector is on');
  if (!now.length) return null;
  const text = list(now);
  return {
    message: 'Close ChurchStream?',
    detail: `${text[0].toUpperCase()}${text.slice(1)}. Closing stops ${now.length > 2 ? 'all of them' : now.length > 1 ? 'both' : 'it'}.${live.recording ? ' The recording is saved first.' : ''}`,
  };
}

module.exports = { closeQuestion };
