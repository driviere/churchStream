import { connect, fitText, textSizes, slideHtml, escapeHtml, currentSlide, bgInfo, effectiveBg, countdownParts, logoParts, logoHtml, themeClasses, slideVideoBox, clockText, clockDate } from '/shared.js';

const $ = (id) => document.getElementById(id);
const layers = [$('layerA'), $('layerB')];
let front = 0;
let shownKey = null;
let lastBg = null;
let lastLogo = null;
let identifyTimer = null;
let countdown = null;
let lastAnn = null;

function tickCountdown() {
  if (!countdown) return;
  const p = countdownParts(countdown.cd, Date.now() + countdown.skew);
  const el = $('count');
  el.classList.toggle('done', p.done);
  el.children[0].textContent = p.message;
  el.children[1].textContent = p.time;
}
setInterval(tickCountdown, 250);

// The clock in the corner, by ChurchStream's clock (this PC's may differ on another computer).
let clock = null; // { skew, large } while it shows
function tickClock() {
  if (!clock) return;
  const now = Date.now() + clock.skew;
  const [time, date] = $('clock').children;
  const t = clockText(now, clock.large);
  if (time.textContent !== t) time.textContent = t;
  if (clock.large) { const d = clockDate(now); if (date.textContent !== d) date.textContent = d; }
}
setInterval(tickClock, 250);

function syncPlayer(el, media, playing, state, isVideo) {
  if (!media) {
    el._want = null;
    if (!el.paused) el.pause();
    if (el.dataset.key) { el.removeAttribute('src'); el.load(); el.dataset.key = ''; el.dataset.src = ''; }
    return;
  }
  const src = '/media/' + encodeURIComponent(media.file.replace(/^media:/, ''));
  const key = src + '|' + playing.startedAt;
  el.muted = isVideo ? !media.room : false;
  el.loop = !!media.loop;
  el.volume = Math.max(0, Math.min(1, playing.roomVolume ?? playing.volume ?? 1));
  // Where it should be now, by the server's clock (worked out now, not after loading).
  const skew = state.now - Date.now();
  el._want = () => {
    let t = Math.max(0, ((playing.paused ? playing.pausedAt : Date.now() + skew) - playing.startedAt) / 1000);
    if (media.loop && el.duration) t %= el.duration;
    return t;
  };
  el._paused = !!playing.paused;
  // Paused: hold the room's copy at the same place.
  if (playing.paused) {
    if (!el.paused) el.pause();
    if (el.dataset.src === src && el.readyState >= 1) {
      const t = el._want();
      if (Math.abs(el.currentTime - t) > 0.5 && (!el.duration || t < el.duration)) el.currentTime = t;
    }
    el.dataset.key = key + '|paused';
    return;
  }
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  // Same file, new place (a jump or a restart): move there without reloading the file.
  if (el.dataset.src === src && el.readyState >= 1) {
    const t = el._want();
    if (!el.duration || t < el.duration) el.currentTime = t;
    el.play().catch(() => {});
    return;
  }
  el.dataset.src = src;
  el.src = src;
  el.addEventListener('loadedmetadata', () => {
    const t = el._want ? el._want() : 0;
    if (t > 0.3 && (!el.duration || t < el.duration)) el.currentTime = t;
    if (!el._paused) el.play().catch(() => {});
  }, { once: true });
}
// Keep the room's copy in step with the stream: a stall or a busy computer would otherwise
// leave it behind for the rest of the clip.
setInterval(() => {
  for (const el of [$('vid').firstElementChild, $('aud')]) {
    if (!el || !el._want || el.paused || el.seeking || el.readyState < 2) continue;
    const t = el._want();
    if ((!el.duration || t < el.duration) && Math.abs(el.currentTime - t) > 1) el.currentTime = t;
  }
}, 2000);

let musicKey = '';
function syncMusic(state) {
  const el = $('music');
  const m = state.media && state.media.music;
  const files = state.config.musicFiles || [];
  const on = !!(m && !m.youtube && files.length && state.config.musicRoom !== false);
  const key = on ? files.join('|') + '|' + m.startedAt : '';
  el.volume = on ? Math.max(0, Math.min(1, (m.roomVolume ?? m.volume ?? 0.4) * (state.media.now ? 0 : 1))) : 0;
  if (key === musicKey) return;
  musicKey = key;
  el.pause();
  if (!on) return;
  let i = 0;
  const next = () => { el.src = '/media/' + encodeURIComponent(files[i % files.length].replace(/^media:/, '')); i++; el.play().catch(() => {}); };
  el.onended = next;
  next();
}
// ---- YouTube: played by YouTube's own embedded player (needs internet) -----------------
let ytApi = null;
function loadYT() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (!ytApi) {
    ytApi = new Promise((resolve) => {
      window.onYouTubeIframeAPIReady = () => { resolve(window.YT); if (last) render(last); };
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      // Offline: remove the failed script and wait 30 s before trying again (not on every update).
      sc.onerror = () => { sc.remove(); resolve(null); setTimeout(() => { ytApi = null; }, 30000); };
      document.head.appendChild(sc);
    });
  }
  return ytApi;
}
const report = (body) => fetch('/api/display/youtube', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});

class YtSlot {
  constructor(elId, { sync }) { this.elId = elId; this.syncPos = sync; this.player = null; this.ready = false; this.want = null; this.loaded = ''; this.reported = ''; }

  async set(want) {
    this.want = want;
    if (!want && !this.player) return;
    if (!this.player) {
      const YT = await loadYT();
      if (!YT || this.player || !this.want) return;
      this.player = new YT.Player(this.elId, {
        width: '100%', height: '100%', host: 'https://www.youtube-nocookie.com',
        playerVars: { autoplay: 1, controls: 0, rel: 0, playsinline: 1, iv_load_policy: 3, disablekb: 1, fs: 0, modestbranding: 1 },
        events: { onReady: () => { this.ready = true; this.apply(); }, onStateChange: (e) => this.onState(e) },
      });
      return;
    }
    if (this.ready) this.apply();
  }

  pos(w) { return Math.max(0, ((w.paused ? w.pausedAt : Date.now() + w.skew) - w.startedAt) / 1000); }

  apply() {
    const p = this.player;
    const w = this.want;
    if (!w) { if (this.loaded) { try { p.stopVideo(); } catch { /* */ } this.loaded = ''; } return; }
    const y = w.youtube;
    // `run` stays the same through pause, resume and jumps (only Play / From the start change
    // it), so those move the playing video instead of loading it again.
    const key = `${y.id}|${y.list}|${w.run ?? w.startedAt}`;
    const jumped = key === this.loaded && this.startedAt !== undefined && this.startedAt !== w.startedAt;
    this.startedAt = w.startedAt;
    if (key !== this.loaded) {
      this.loaded = key;
      if (y.list && (!y.id || !this.syncPos)) { p.loadPlaylist({ list: y.list, listType: 'playlist', index: 0 }); p.setLoop(true); p.setShuffle(false); }
      else p.loadVideoById({ videoId: y.id, startSeconds: this.syncPos ? this.pos(w) : y.start || 0 });
    }
    try {
      p.unMute();
      p.setVolume(Math.round(Math.max(0, Math.min(1, w.volume)) * 100));
      const st = p.getPlayerState();
      if (w.paused) { if (st === 1 || st === 3) p.pauseVideo(); }
      else if (st === 2 || st === 5 || st === -1) p.playVideo();
      // Keep the projector in step with the control panel's clock (pause, resume, restart).
      if (this.syncPos && st === 1 && !y.list) {
        let t = this.pos(w);
        const d = p.getDuration();
        if (w.loop && d) t %= d;
        if ((jumped || Math.abs(p.getCurrentTime() - t) > 2.5) && (!d || t < d)) p.seekTo(t, true);
      }
    } catch { /* player still starting */ }
  }

  onState(e) {
    const w = this.want;
    if (!w) return;
    if (e.data === 1 && w.key && this.reported !== this.loaded) {
      this.reported = this.loaded;
      report({ key: w.key, startedAt: w.startedAt, duration: this.player.getDuration() });
    }
    if (e.data === 0) {
      if (w.loop && !w.youtube.list) { this.player.seekTo(0, true); this.player.playVideo(); }
      else if (w.key) report({ key: w.key, startedAt: w.startedAt, ended: true });
    }
  }
}
const ytVideo = new YtSlot('ytPlayer', { sync: true });
const ytMusic = new YtSlot('ytMusicPlayer', { sync: false });
setInterval(() => { if (ytVideo.ready) ytVideo.apply(); }, 2000);

function syncYouTube(state, item, playing) {
  const skew = state.now - Date.now();
  // Without internet YouTube's player can't load: keep the normal screen instead of a black box.
  const api = !!(window.YT && window.YT.Player);
  const on = !!(playing && playing.kind === 'youtube' && item && item.key === playing.id);
  ytVideo.set(on ? { ...playing, key: playing.id, skew } : null);
  $('yt').classList.toggle('hidden', !on || !api || state.black || state.logo);
  const m = state.media && state.media.music;
  const mon = !!(m && m.youtube);
  ytMusic.set(mon ? { youtube: m.youtube, startedAt: m.startedAt, volume: (m.volume ?? 0.4) * (state.media.now ? 0 : 1), skew } : null);
  $('ytm').classList.toggle('hidden', !mon || !api || state.black);
  if (mon) $('ytm').querySelector('b').textContent = m.title || '';
}

const bgLayers = [$('bgA'), $('bgB')];
let bgFront = 0;

let lastThemeCls = null;
function showText(slide, isBible, scale = 1, cls = '', sizes = null) {
  const key = slide ? slide.text + '|' + (slide.ref || '') + '|' + (slide.part || '') + '|' + scale + '|' + cls + '|' + (sizes ? sizes.min : '') : null;
  if (key === shownKey) return;
  shownKey = key;
  const next = layers[1 - front];
  const cur = layers[front];
  if (slide) {
    const t = next.firstElementChild;
    t.className = 'screen-text' + (isBible ? ' bible' : '');
    t.innerHTML = slideHtml(slide);
    next.classList.remove('hidden');
    fitText(t, sizes || { max: 8.5 * scale });
  }
  cur.classList.add('hidden');
  if (slide) front = 1 - front;
}

function render(state) {
  $('offline').classList.toggle('show', !state);
  if (!state) return;
  const theme = state.config.theme || {};
  // Text options (font, alignment, outline, words at the bottom) are classes on the screen.
  const tcls = themeClasses(theme);
  if (tcls !== lastThemeCls) {
    for (const c of ['font-segoe', 'font-serif', 'font-arial', 'align-left', 'outline', 'pos-bottom']) $('screen').classList.remove(c);
    for (const c of tcls.split(' ').filter(Boolean)) $('screen').classList.add(c);
    lastThemeCls = tcls;
    lastAnn = null; // a countdown's announcement is fitted again in the new font
  }
  const liveItem = state.live && state.live.item;
  const bg = bgInfo(effectiveBg(currentSlide(state), liveItem, theme));
  if (bg.url !== lastBg) {
    lastBg = bg.url;
    // Cross-fade between two background layers.
    const next = bgLayers[1 - bgFront];
    next.style.backgroundImage = bg.url ? `url("${bg.url}")` : '';
    next.classList.toggle('has-image', bg.photo);
    next.classList.remove('hidden');
    bgLayers[bgFront].classList.add('hidden');
    bgFront = 1 - bgFront;
    $('screen').classList.toggle('light-bg', bg.light);
  }
  const lp = logoParts(theme, state.config.churchName);
  const logoKey = JSON.stringify(lp);
  if (logoKey !== lastLogo) {
    lastLogo = logoKey;
    $('logo').className = lp.cls + (state.logo ? '' : ' hidden');
    $('logo').innerHTML = logoHtml(lp);
  }

  // Lower third on the projector (optional; always on the stream).
  const lt = state.lowerThird || {};
  const ltOn = !!(state.config.lowerThirdOnProjector && lt.visible && (lt.name || lt.title) && !state.black && !state.logo && !state.streamOnScreens);
  if (ltOn) { $('lt').firstElementChild.textContent = lt.name || ''; $('lt').lastElementChild.textContent = lt.title || ''; }
  $('lt').classList.toggle('hidden', !ltOn);
  if ($('screen').classList.contains('has-lt') !== ltOn) {
    $('screen').classList.toggle('has-lt', ltOn);
    shownKey = null; // re-fit the words into the smaller space
  }

  // Ticker along the bottom (optional on the projector; always available on the stream).
  const tk = state.ticker || {};
  const tickOn = !!(state.config.tickerOnProjector && tk.visible && tk.text && !state.black && !state.streamOnScreens);
  const span = $('ticker').firstElementChild;
  if (tickOn && span.textContent !== tk.text) span.textContent = tk.text;
  if (tickOn) {
    // Worked out every time, so changing "Ticker speed" applies to a ticker already running.
    const secs = Math.max(8, tk.text.length / ({ slow: 4, fast: 11 }[state.config.tickerSpeed] || 7)) + 's';
    if ($('ticker').style.getPropertyValue('--tick-dur') !== secs) $('ticker').style.setProperty('--tick-dur', secs);
  }
  $('ticker').classList.toggle('hidden', !tickOn);
  if ($('screen').classList.contains('has-ticker') !== tickOn) {
    $('screen').classList.toggle('has-ticker', tickOn);
    shownKey = null; // the words get a little less room above the ticker
  }

  // Clock in the top corner (optional).
  const clockOn = !!(state.config.clockOnProjector && !state.black && !state.streamOnScreens);
  const bigClock = clockOn && state.config.clockStyle === 'large';
  clock = clockOn ? { skew: state.now - Date.now(), large: bigClock } : null;
  tickClock();
  $('clock').classList.toggle('hidden', !clockOn);
  $('clock').classList.toggle('large', bigClock);
  $('screen').classList.toggle('big-clock', bigClock);
  const smallClock = clockOn && !bigClock;
  if ($('screen').classList.contains('has-clock') !== smallClock) {
    $('screen').classList.toggle('has-clock', smallClock);
    shownKey = null; // re-fit the words below the clock
  }

  const slide = currentSlide(state);
  const item = state.live && state.live.item;
  const hideText = state.clear || state.logo || state.black;
  // Countdowns have their own layout; their slides are the rotating announcements.
  const isCount = !!(item && item.kind === 'countdown' && !state.logo && !state.black);
  countdown = isCount ? { cd: item.countdown, skew: state.now - Date.now(), clear: state.clear } : null;
  $('count').classList.toggle('hidden', !isCount);
  if (isCount) {
    const ann = state.clear || !slide || !slide.text ? '' : slide.text;
    // lastAnn is reset after a resize, the fonts loading or a change of font: fit it again.
    if (ann !== lastAnn) {
      lastAnn = ann;
      $('count').lastElementChild.innerHTML = ann ? `<div class="screen-text">${escapeHtml(ann)}</div>` : '';
      const t = $('count').lastElementChild.firstElementChild;
      if (t) fitText(t, { max: 6, min: 3 });
    }
    tickCountdown();
  }
  // Picture slides (sermon PDFs / images) fill the screen instead of text.
  const pic = !hideText && !isCount && slide && slide.image ? bgInfo(slide.image).url : '';
  const imgEl = $('img').firstElementChild;
  if (pic && imgEl.getAttribute('src') !== pic) imgEl.setAttribute('src', pic);
  $('img').classList.toggle('hidden', !pic);
  // Videos play full screen on the projector, in step with the stream; music items and
  // background music can also play through this computer's speakers ("in the room").
  const playing = state.media && state.media.now;
  const isMedia = !!(item && item.kind === 'media' && item.media);
  const mediaOn = isMedia && playing && playing.id === item.key;
  // A video on a slide (from PowerPoint) plays at its place, over the slide's picture.
  const sv = pic && slide.video && playing && String(playing.id).startsWith(item.key + '#') ? slide.video : null;
  const box = sv ? slideVideoBox(sv, $('screen').clientWidth, $('screen').clientHeight) : null;
  for (const k of ['left', 'top', 'width', 'height']) $('vid').style[k] = box ? box[k] + 'px' : '';
  $('vid').classList.toggle('on-slide', !!sv);
  const showVid = !state.black && (sv ? true : mediaOn && item.media.type === 'video');
  syncPlayer($('vid').firstElementChild, !showVid ? null : sv ? { file: sv.file, loop: sv.loop, room: !sv.muted } : item.media, playing, state, true);
  syncPlayer($('aud'), mediaOn && item.media.type === 'audio' && item.media.room !== false ? item.media : null, playing, state, false);
  $('vid').classList.toggle('hidden', !(showVid && !state.logo));
  syncMusic(state);
  syncYouTube(state, item, playing);
  showText(hideText || isCount || pic || isMedia ? null : slide, item && item.kind === 'bible', theme.textScale || 1, tcls, textSizes(theme));
  $('ref').textContent = !hideText && !isCount && slide && slide.ref ? slide.ref : '';
  $('tag').textContent = !hideText && !isCount && item && item.kind === 'song' && item.subtitle ? item.subtitle : '';
  $('logo').classList.toggle('hidden', !state.logo);
  $('black').classList.toggle('hidden', !state.black);
  syncFeed(!!state.streamOnScreens && !state.black);

  const ident = state.identify && state.identify > state.now;
  $('identify').classList.toggle('hidden', !ident);
  clearTimeout(identifyTimer);
  if (ident) identifyTimer = setTimeout(() => $('identify').classList.add('hidden'), state.identify - state.now);
}

let last = null;
connect((s) => { if (s) last = s; render(s); });
addEventListener('resize', () => { shownKey = null; lastAnn = null; if (last) render(last); });
document.fonts && document.fonts.ready.then(() => { shownKey = null; lastAnn = null; if (last) render(last); });

// "Stream on screens": the live stream picture (camera, slides, names — what viewers see).
// The picture keeps coming over one connection; if it breaks (ChurchStream restarted), try again.
let feedOn = false;
let feedRetry = null;
function syncFeed(on) {
  const box = $('feed');
  const img = box.firstElementChild;
  box.classList.toggle('hidden', !on);
  if (on === feedOn) return;
  feedOn = on;
  clearTimeout(feedRetry);
  if (on) {
    img.onerror = () => { clearTimeout(feedRetry); feedRetry = setTimeout(() => { if (feedOn) img.src = '/stream.mjpeg?t=' + Date.now(); }, 1500); };
    img.src = '/stream.mjpeg?t=' + Date.now();
  } else {
    img.onerror = null;
    img.removeAttribute('src'); // closes the connection
  }
}
