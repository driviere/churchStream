// Phone remote: big Next / Back buttons, what's on screen and a picture of what's next, the
// slides of the item on screen and the order of service to jump to. Works on any phone on the
// church Wi-Fi; nothing to install.
import { connect, fitText, textSizes, slideHtml, bgInfo, effectiveBg, themeClasses, escapeHtml } from '/shared.js';

const $ = (id) => document.getElementById(id);
let S = null;

const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then((r) => r.json()).then((d) => { if (d && d.error) throw new Error(d.error); return d; })
  .catch((err) => {
    // A message from ChurchStream as it is; a network failure in plain words.
    showError(/fetch|network|load failed/i.test(err.message) ? 'Couldn’t reach ChurchStream. Check the Wi-Fi.' : err.message);
  });
let online = true;
let errorUntil = 0;
function showError(msg) {
  errorUntil = Date.now() + 3000;
  $('offline').textContent = msg;
  $('offline').classList.add('show');
  setTimeout(() => { if (Date.now() >= errorUntil) showStatus(); }, 3000);
}
// The banner: shown while offline (it stays until the connection is back), or for an error.
function showStatus() {
  if (Date.now() < errorUntil) return;
  $('offline').textContent = 'Reconnecting to ChurchStream…';
  $('offline').classList.toggle('show', !online);
}
const buzz = () => { if (navigator.vibrate) navigator.vibrate(12); };

const KIND = (it) => {
  if (it.kind === 'bible') return 'READING';
  if (it.kind === 'text') return it.autoAdvance ? 'LOOP' : 'TEXT';
  if (it.kind === 'countdown') return 'COUNTDOWN';
  if (it.kind === 'images') return 'SLIDES';
  if (it.kind === 'media') return it.media && it.media.type === 'audio' ? 'MUSIC' : 'VIDEO';
  const m = String(it.subtitle || '').match(/(\d+)$/);
  return m ? 'HYMN ' + m[1] : 'SONG';
};

async function showPlanItem(uid, index = 0) {
  const it = await post('/api/plan/open', { uid });
  if (it && it.slides) await post('/api/live', { item: it, index });
}

async function step(d) {
  buzz();
  if (!S) return;
  if (!S.live) {
    // Nothing on screen yet: Next starts the first item in the order of service.
    const first = S.plan.items[0];
    if (d > 0 && first) await showPlanItem(first.uid, 0);
    return;
  }
  await post('/api/goto', { delta: d });
}

$('go').onclick = () => step(1);
$('back').onclick = () => step(-1);
for (const name of ['clear', 'logo', 'black']) $(name).onclick = () => { buzz(); post('/api/toggle', { name }); };

// Swipe the picture: left = next, right = back.
let x0 = null;
let y0 = null;
$('mini').addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
$('mini').addEventListener('touchend', (e) => {
  if (x0 === null) return;
  const dx = e.changedTouches[0].clientX - x0;
  const dy = e.changedTouches[0].clientY - y0;
  x0 = null;
  // Mostly sideways: a swipe. Scrolling down the page (even a bit diagonally) is not.
  if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
});
// A Bluetooth clicker or keyboard works here too.
addEventListener('keydown', (e) => {
  if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); step(1); }
  if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); step(-1); }
});

// A slide's name in the lists: its own label, else the verse reference, else its number.
const slideLabel = (sl, i, item) => (sl && sl.label) || (item && item.kind === 'bible' && sl && sl.ref) || `Slide ${i + 1}`;
// The first words of a slide, for the lists.
const slideWords = (sl, item) => {
  if (!sl) return '';
  if (sl.image) return sl.video ? '▶ Video' : 'Picture';
  if (item && item.kind === 'media') return item.media && item.media.type === 'audio' ? 'Music' : 'Video';
  if (item && item.kind === 'countdown') return 'Countdown';
  return sl.text || '';
};

// Draw a slide into a small .screen, as the projector shows it. Each picture remembers what it
// last drew, so the updates that arrive every second while streaming don't redraw it.
function paintScreen(p, { slide, item, theme, cfg, black, clear, logo }) {
  const info = bgInfo(effectiveBg(slide, item, theme));
  p.screen.className = 'screen' + (info.light ? ' light-bg' : '') + (themeClasses(theme) ? ' ' + themeClasses(theme) : '');
  p.bg.className = 'screen-bg' + (info.photo ? ' has-image' : '');
  p.bg.style.backgroundImage = info.url ? `url("${info.url}")` : '';
  const pic = !black && !clear && !logo && slide && slide.image ? bgInfo(slide.image).url : '';
  const hide = black || clear || logo || !slide || slide.image || (item && (item.kind === 'media' || item.kind === 'countdown'));
  const words = hide ? (black || pic ? '' : logo ? escapeHtml(cfg.churchName || 'Logo') : item ? escapeHtml(item.kind === 'countdown' ? 'Countdown' : item.kind === 'media' ? '▶ ' + item.title : '') : '') : slideHtml(slide);
  const key = [words, pic, black ? 'b' : '', p.screen.className, p.bg.style.backgroundImage, item && item.kind].join('|');
  if (key === p.last) return;
  p.last = key;
  p.img.hidden = !pic;
  if (pic && p.img.firstElementChild.getAttribute('src') !== pic) p.img.firstElementChild.src = pic;
  p.words.className = 'screen-text' + (item && item.kind === 'bible' ? ' bible' : '');
  p.words.innerHTML = words;
  p.screen.style.background = black ? '#000' : '';
  p.bg.style.opacity = black ? '0' : '1';
  requestAnimationFrame(() => fitText(p.words, textSizes(theme)));
}
const mini = { screen: $('screen'), bg: $('bg'), img: $('img'), words: $('words'), last: null };
const nextPic = { screen: $('nscreen'), bg: $('nbg'), img: $('nimg'), words: $('nwords'), last: null };

// The slides of other items in the order of service, for the "Up next" picture at the end of an
// item. /api/plan/open only reads them (nothing changes on screen). Kept per item, and fetched
// again when that item is changed.
const upcoming = new Map(); // uid → { sig, item }
function planItemSlides(planItem) {
  const sig = JSON.stringify(planItem);
  const c = upcoming.get(planItem.uid);
  if (c && c.sig === sig) return c.item;
  const entry = { sig, item: null };
  upcoming.set(planItem.uid, entry);
  fetch('/api/plan/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uid: planItem.uid }) })
    .then((r) => r.json())
    .then((d) => { if (d && d.slides && upcoming.get(planItem.uid) === entry) { entry.item = d; if (S) render(S); } })
    .catch(() => { if (upcoming.get(planItem.uid) === entry) upcoming.delete(planItem.uid); }); // tried again next update
  return null;
}

let lastPlanHtml = '';
let lastSlidesHtml = '';
let lastSlidesAt = '';
let lastNextKey = '';
function render(s) {
  online = !!s;
  showStatus();
  if (!s) return;
  S = s;
  const cfg = s.config;
  const live = s.live;
  const item = live && live.item;
  const slide = item && item.slides[live.index];
  $('church').textContent = cfg.churchName || 'ChurchStream';
  const st = s.stream || {};
  const pill = $('status');
  pill.className = 'pill' + (st.mode === 'live' ? ' live' : '');
  pill.lastElementChild.textContent = st.mode === 'live' ? 'LIVE' : st.mode === 'preview' ? 'Preview' : 'Not live';

  // The picture, as the projector shows it.
  const theme = cfg.theme || {};
  paintScreen(mini, { slide, item, theme, cfg, black: s.black, clear: s.clear, logo: s.logo });
  $('title').textContent = item ? item.title : 'Nothing on screen yet';
  $('pos').textContent = item ? `${live.index + 1} of ${item.slides.length}` : '';

  // Up next: what Next will show, drawn like the projector.
  const items = s.plan.items;
  const at = item ? items.findIndex((x) => x.uid === item.key) : -1;
  let n = null; // { slide, item, label, text }
  let note = '';
  if (item && live.index + 1 < item.slides.length) {
    const i = live.index + 1;
    n = { slide: item.slides[i], item, label: slideLabel(item.slides[i], i, item), text: slideWords(item.slides[i], item) };
  } else {
    const planNext = !item ? items[0] : at >= 0 ? items[at + 1] : null;
    if (planNext) {
      const it = planItemSlides(planNext);
      const first = it && it.slides[0];
      n = { slide: first, item: it || { kind: planNext.kind, title: planNext.title, slides: [] }, label: (item ? 'Next item: ' : 'Starts: ') + planNext.title,
        text: first ? `${slideLabel(first, 0, it)} · ${slideWords(first, it)}` : '' };
    } else if (!item) note = 'Add items to the order of service on the main computer.';
    else if (at >= 0) note = 'End of the service. Next does nothing more.';
    else note = 'End of this item.';
  }
  const nextKey = n ? JSON.stringify([n.label, n.text]) : note;
  if (nextKey !== lastNextKey) {
    lastNextKey = nextKey;
    $('upnext').classList.toggle('none', !n);
    $('nlabel').textContent = n ? n.label : '';
    $('nlabel').hidden = !n;
    $('ntext').textContent = n ? n.text : note;
  }
  if (n) paintScreen(nextPic, { slide: n.slide, item: n.item, theme, cfg });

  for (const name of ['clear', 'logo', 'black']) $(name).classList.toggle('on', !!s[name]);

  // The slides of the item on screen. Only rebuilt when they changed: while streaming an update
  // comes every second, and replacing the buttons under a finger would lose the tap.
  const slidesHtml = item
    ? item.slides.map((sl, i) => {
      const cls = i === live.index ? 'cur' : i === live.index + 1 ? 'nxt' : '';
      const tag = i === live.index ? '<em>On screen</em>' : i === live.index + 1 ? '<em>Next</em>' : '';
      const words = slideWords(sl, item).split('\n').filter((l) => l.trim()).slice(0, 2).join('\n');
      return `<li><button data-i="${i}" class="${cls}"${i === live.index ? ' aria-current="true"' : ''}><span class="n">${i + 1}</span><span class="b"><span class="l"><span>${escapeHtml(slideLabel(sl, i, item))}</span>${tag}</span><span class="x">${escapeHtml(words)}</span></span></button></li>`;
    }).join('')
    : '';
  if (slidesHtml !== lastSlidesHtml) {
    lastSlidesHtml = slidesHtml;
    $('slides').innerHTML = slidesHtml;
    $('slides').hidden = $('slidesHead').hidden = !slidesHtml;
  }
  // Keep the slide on screen in view (inside the list, so the page itself doesn't jump).
  const atKey = item ? item.key + '#' + live.index : '';
  if (atKey !== lastSlidesAt) {
    lastSlidesAt = atKey;
    const cur = $('slides').querySelector('button.cur');
    if (cur) {
      const list = $('slides');
      const top = cur.parentElement.offsetTop;
      if (top < list.scrollTop || top + cur.offsetHeight * 2 > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top - 8);
    }
  }

  // Only rebuilt when it changed (as above).
  const planHtml = items.length
    ? items.map((it, i) => `<li><button data-uid="${escapeHtml(it.uid)}" class="${i === at ? 'live' : at >= 0 && i < at ? 'done' : ''}"><span class="k ${escapeHtml(it.kind)}">${escapeHtml(KIND(it))}</span><span class="t">${escapeHtml(it.title)}</span></button></li>`).join('')
    : '<li class="empty">The order of service is empty.</li>';
  if (planHtml !== lastPlanHtml) { lastPlanHtml = planHtml; $('plan').innerHTML = planHtml; }
}
$('slides').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-i]');
  if (b && S && S.live) { buzz(); post('/api/goto', { index: Number(b.dataset.i) }); }
});
$('plan').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-uid]');
  if (b) { buzz(); showPlanItem(b.dataset.uid, 0); }
});
addEventListener('resize', () => { mini.last = nextPic.last = null; if (S) render(S); });

connect(render);
