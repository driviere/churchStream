// Helpers shared by the projector, stage screen and control panel.

// Shrink text until it fits its box. Sizes are in cqh (percent of screen height), so the
// result is identical for thumbnails and the real projector. Song lines are kept whole when
// that still gives a readable size; otherwise text wraps.
function fits(el) {
  // The text element is capped at its box (max-width/max-height: 100%), so any overflow
  // shows up as scroll size larger than its own client size.
  return el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
}

function search(el, lo, hi) {
  el.style.fontSize = hi + 'cqh';
  if (fits(el)) return hi;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    el.style.fontSize = mid + 'cqh';
    if (fits(el)) lo = mid; else hi = mid;
  }
  el.style.fontSize = lo + 'cqh';
  return lo;
}

// Long lines wrap onto the next line when that keeps the words noticeably bigger; otherwise
// each line stays whole (short song lines look best that way).
export const WRAP_GAIN = 1.08;
export function fitText(el, { max = 8.5, min = 3.2 } = {}) {
  if (!el || !el.parentElement) return;
  el.style.whiteSpace = '';
  const wrapped = search(el, min, max);
  if (el.classList.contains('bible')) return;
  el.style.whiteSpace = 'pre';
  const whole = search(el, min, max);
  if (fits(el) && whole * WRAP_GAIN >= wrapped) return;
  el.style.whiteSpace = '';
  el.style.fontSize = wrapped + 'cqh';
}

// Text sizes for the screens (cqh): the largest from "Text size", the smallest from
// "Smallest text size" (Settings → Appearance). The server splits slides that don't fit at
// the smallest size (lib/fit.js), so they never need to go smaller.
export function textSizes(theme = {}) {
  const min = Math.max(2.5, Math.min(9, Number(theme.minText) || 3.2));
  return { min, max: Math.max(min, 8.5 * (theme.textScale || 1)) };
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// HTML for a slide's text. Bible slides show small verse numbers.
export function slideHtml(slide) {
  if (!slide) return '';
  if (slide.part && PARTS[slide.part]) {
    return `<span class="part-label">${PARTS[slide.part]}</span><span class="part-${slide.part}">${escapeHtml(slide.text)}</span>`;
  }
  if (slide.verses && slide.verses.length > 1) {
    return slide.verses.map((v) => `<sup>${v.n}</sup>${escapeHtml(v.text)}`).join(' ');
  }
  return escapeHtml(slide.text);
}

// Live-updating state over Server-Sent Events (auto-reconnects).
// page: 'stream' tells ChurchStream a stream page is open (the control panel then hides its
// simple camera / scene switches).
//
// A phone or tablet can lose the connection without the browser noticing (Wi-Fi roaming, the
// screen locked). The server sends a ping every 20 s, so 45 s of silence, a connection the
// browser has given up on, or the page coming back into view all start a fresh connection.
export function connect(onState, onMeter, { page, events = {} } = {}) {
  let es;
  let quiet = null;
  let stopped = false;
  const params = new URLSearchParams({ v: '2' });
  if (page) params.set('page', page);
  if (onMeter || events.levels) params.set('meters', '1'); // only pages that show sound levels get them
  const heard = () => { clearTimeout(quiet); quiet = setTimeout(reopen, 45000); };
  const open = () => {
    es = new EventSource('/events' + (params.toString() ? '?' + params : ''));
    es.addEventListener('state', (e) => { heard(); onState(JSON.parse(e.data)); });
    es.addEventListener('ping', heard);
    if (onMeter) es.addEventListener('meter', (e) => onMeter(JSON.parse(e.data)));
    for (const [name, fn] of Object.entries(events)) es.addEventListener(name, (e) => fn(JSON.parse(e.data)));
    es.onerror = () => {
      onState(null);
      if (es.readyState === 2) setTimeout(reopen, 2000); // the browser stopped trying: try again ourselves
    };
    heard();
  };
  const reopen = () => { if (stopped) return; try { es.close(); } catch { /* closed */ } onState(null); open(); };
  const wake = () => { if (document.visibilityState === 'visible' && (!es || es.readyState !== 1)) reopen(); };
  document.addEventListener('visibilitychange', wake);
  addEventListener('online', reopen);
  open();
  return () => {
    stopped = true;
    clearTimeout(quiet);
    document.removeEventListener('visibilitychange', wake);
    removeEventListener('online', reopen);
    if (es) es.close();
  };
}

export function currentSlide(state) {
  const live = state && state.live;
  return live ? live.item.slides[live.index] : null;
}

// Backgrounds: '' (default), 'builtin:<id>' (ships with ChurchStream) or 'media:<file>' (your own).
const LIGHT_BACKGROUNDS = new Set(['paper']);
export function bgInfo(value) {
  const v = String(value || '');
  if (!v) return { url: '', light: false, photo: false };
  if (v.startsWith('builtin:')) {
    const id = v.slice(8);
    return { url: `/backgrounds/${encodeURIComponent(id)}.svg`, light: LIGHT_BACKGROUNDS.has(id), photo: false };
  }
  const file = v.startsWith('media:') ? v.slice(6) : v; // older settings stored just the file name
  return { url: `/media/${encodeURIComponent(file)}`, light: false, photo: true };
}

// Where a slide's video (from PowerPoint) goes on a screen of W × H pixels: the slide's picture
// is fitted in the middle, and the video keeps its place on it (lib/media.js does the same).
export function slideVideoBox(v, W, H) {
  const w = Math.min(W, H * v.aspect);
  const h = w / v.aspect;
  return { left: (W - w) / 2 + v.x * w, top: (H - h) / 2 + v.y * h, width: v.w * w, height: v.h * h };
}

// Which background a slide uses: its own, else its item's, else the general default.
export function effectiveBg(slide, item, theme) {
  return (slide && slide.background) || (item && item.background) || (theme && theme.background) || '';
}

// Countdown timers. `cd.target` (ms) is set by the server when the countdown goes live.
export function countdownTarget(cd, now = Date.now()) {
  if (!cd) return null;
  if (cd.target) return cd.target;
  if (cd.mode === 'until') {
    const [h, m] = String(cd.until || '11:00').split(':').map(Number);
    const t = new Date(now); t.setHours(h, m, 0, 0);
    if (t.getTime() < now - 3600000) t.setDate(t.getDate() + 1);
    return t.getTime();
  }
  return now + (cd.minutes || 5) * 60000;
}

export function countdownParts(cd, now = Date.now()) {
  if (!cd) return null;
  const ms = countdownTarget(cd, now) - now;
  if (ms <= 0) return { done: true, time: '', message: cd.endText || '' };
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return { done: false, time: h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`, message: cd.message || '' };
}

// {sunset}, {sabbath-begins}, {sabbath-ends}, {next-sabbath-begins} → real times (from the server).
export function fillSabbath(text, sab) {
  return String(text ?? '').replace(/\{(sunset|sabbath-begins|sabbath-ends|next-sabbath-begins)\}/g, (m, k) =>
    (sab && sab.tokens && sab.tokens[k]) || '[set your location in Settings → General]');
}

// What the "Logo" button shows: the uploaded image, the church name, or both.
// The logo: a picture or a video (MP4/MOV/WebM, played muted and repeating), small to full screen.
export const isVideoFile = (f) => /\.(mp4|m4v|mov|webm)$/i.test(String(f || ''));
export function logoParts(theme = {}, churchName = '') {
  const img = theme.logo ? '/media/' + encodeURIComponent(theme.logo) : '';
  const video = !!img && isVideoFile(theme.logo);
  const size = ['small', 'large', 'full'].includes(theme.logoSize) ? theme.logoSize : 'medium';
  const name = churchName && (!img || (theme.logoName && size !== 'full')) ? churchName : '';
  return { img, video, name, size, cls: `screen-logo ${size}${img && name ? ' with-name' : ''}` };
}
// HTML for the logo (projector and phone remote).
export function logoHtml(lp) {
  const media = !lp.img ? '' : lp.video ? `<video src="${lp.img}" muted loop autoplay playsinline></video>` : `<img src="${lp.img}" alt="">`;
  return media + (lp.name ? `<div class="name${lp.img ? ' under' : ''}">${escapeHtml(lp.name)}</div>` : '');
}

// Projector text options from Settings → Appearance, as classes on the .screen element.
export const FONTS = {
  inter: { label: 'Clean (Inter)', css: "'Inter ChurchStream', 'Segoe UI', system-ui, sans-serif" },
  segoe: { label: 'Windows (Segoe UI)', css: "'Segoe UI', system-ui, sans-serif" },
  serif: { label: 'Classic serif (Georgia)', css: "Georgia, Cambria, 'Times New Roman', serif" },
  arial: { label: 'Bold & plain (Arial)', css: "Arial, 'Helvetica Neue', sans-serif" },
};
export function themeClasses(theme = {}) {
  return [
    FONTS[theme.font] && theme.font !== 'inter' ? 'font-' + theme.font : '',
    theme.align === 'left' ? 'align-left' : '',
    theme.outline ? 'outline' : '',
    theme.position === 'bottom' ? 'pos-bottom' : '',
  ].filter(Boolean).join(' ');
}

// Responsive readings: slides carry part = 'leader' | 'people' | 'all'.
// The time of day, always 12-hour ("6:42 pm", or "6:42:08 pm" with seconds) like the stage screen, whatever the PC's format.
export function clockText(ms = Date.now(), seconds = false) {
  const d = new Date(ms);
  const h = d.getHours();
  const s = seconds ? ':' + String(d.getSeconds()).padStart(2, '0') : '';
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${s} ${h < 12 ? 'am' : 'pm'}`;
}

// The date under the large clock: "Friday, 18 December".
export const clockDate = (ms = Date.now()) => new Date(ms).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

export const PARTS = { leader: 'Leader', people: 'Congregation', all: 'All' };
