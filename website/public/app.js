// ChurchStream download site: picks the right download for this visitor's computer and
// fills in the latest version and file sizes from GitHub. Everything works without it:
// the links point at GitHub's /releases/latest/download/<file>, which always serves the newest release.
(() => {
  const REPO = 'driviere/churchStream';
  const dl = (name) => `https://github.com/${REPO}/releases/latest/download/${name}`;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // --- Which computer is this? -------------------------------------------------------
  const ua = navigator.userAgent;
  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  const isPhone = /Android|iPhone|iPod/i.test(ua) || (/iPad/i.test(ua)) ||
    (/Mac/i.test(platform) && navigator.maxTouchPoints > 1); // iPadOS reports itself as a Mac
  const os = isPhone ? 'phone' : /Win/i.test(platform) || /Windows/i.test(ua) ? 'windows'
    : /Mac/i.test(platform) || /Mac OS X/i.test(ua) ? 'mac' : 'other';

  // On a Mac, guess Apple chip vs Intel. Most Macs sold since 2020 have Apple chips, so that's the default.
  function macIsIntel() {
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
      return /Intel|AMD|Radeon|NVIDIA/i.test(renderer);
    } catch { return false; }
  }

  const heroBtn = $('#hero-download');
  const heroLabel = $('#hero-label');
  const heroSub = $('#hero-sub');
  const heroAlt = $('#hero-alt');
  let heroAsset = 'ChurchStream-Setup.exe';

  function markYours(kind) {
    const card = $(`.dl[data-os="${kind}"]`);
    if (!card) return;
    card.classList.add('is-yours');
    $('.badge', card).hidden = false;
  }

  if (os === 'mac') {
    const intel = macIsIntel();
    heroAsset = intel ? 'ChurchStream-mac-x64.zip' : 'ChurchStream-mac-arm64.zip';
    heroLabel.textContent = 'Download for Mac';
    heroSub.textContent = intel ? 'Intel Mac' : 'Apple chip (M1–M4)';
    heroAlt.innerHTML = `${intel ? 'Apple chip Mac' : 'Intel Mac'} or Windows? <a href="#download">See all downloads</a>`;
    markYours('mac');
  } else if (os === 'phone') {
    heroAsset = null;
    heroBtn.href = '#download';
    heroLabel.textContent = 'Get ChurchStream';
    heroSub.textContent = 'Install it on the church computer';
    heroAlt.textContent = 'ChurchStream runs on a Windows PC or a Mac. Phones and tablets connect to it, with nothing to install.';
  } else {
    heroSub.textContent = 'Installer';
    if (os === 'windows') markYours('windows');
    else heroAlt.innerHTML = 'On a Mac? <a href="#download">Download for Apple chip or Intel</a>';
  }
  if (heroAsset) { heroBtn.href = dl(heroAsset); heroBtn.dataset.asset = heroAsset; }

  // --- Tabs: the volunteer screens and the install steps ------------------------------
  function selectTab(tab, focus) {
    $$('[role="tab"]', tab.closest('[role="tablist"]')).forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tab.focus();
  }
  $$('[role="tablist"]').forEach((list) => {
    const tabs = $$('[role="tab"]', list);
    const vertical = list.getAttribute('aria-orientation') === 'vertical';
    let hover;
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => selectTab(tab));
      tab.addEventListener('keydown', (e) => {
        const d = e.key === (vertical ? 'ArrowDown' : 'ArrowRight') ? 1 : e.key === (vertical ? 'ArrowUp' : 'ArrowLeft') ? -1 : 0;
        if (d) { e.preventDefault(); selectTab(tabs[(i + d + tabs.length) % tabs.length], true); }
      });
      // A short pause, so sweeping the mouse across the list doesn't flicker through every screen.
      if ('hover' in list.dataset) {
        tab.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hover = setTimeout(() => selectTab(tab), 120); });
        tab.addEventListener('pointerleave', () => clearTimeout(hover));
      }
    });
    selectTab(tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0]);
  });
  if (os === 'mac') selectTab($('#tab-mac'));

  // --- "Run a reading" demo ------------------------------------------------------------
  const VERSES = [
    ['The Lord is my shepherd; I shall not want.', 'Psalm 23:1 KJV'],
    ['He maketh me to lie down in green pastures: he leadeth me beside the still waters.', 'Psalm 23:2 KJV'],
    ['He restoreth my soul: he leadeth me in the paths of righteousness for his name’s sake.', 'Psalm 23:3 KJV'],
  ];
  const demo = $('#demo');
  if (demo) {
    let at = 0;
    let mode = 'verse'; // 'verse' | 'logo' | 'black'
    const verse = $('#demo-verse');
    const show = () => {
      $('#demo-text').textContent = VERSES[at][0];
      $('#demo-ref').textContent = VERSES[at][1];
      verse.hidden = mode !== 'verse';
      $('#demo-logo').hidden = mode !== 'logo';
      $('#demo-screen').classList.toggle('is-black', mode === 'black');
      $$('[aria-pressed]', demo).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.demo === mode)));
      // Restart the fade-in.
      verse.classList.remove('in');
      void verse.offsetWidth;
      verse.classList.add('in');
    };
    const press = (key) => {
      if (key === 'next' || key === 'back') {
        // Coming back from Logo or Black shows the same verse again, as the app does.
        if (mode === 'verse') at = (at + (key === 'next' ? 1 : VERSES.length - 1)) % VERSES.length;
        mode = 'verse';
      } else {
        mode = mode === key ? 'verse' : key;
      }
      show();
    };
    $$('[data-demo]', demo).forEach((b) => b.addEventListener('click', () => press(b.dataset.demo)));
    demo.addEventListener('keydown', (e) => {
      const key = e.key === 'ArrowRight' ? 'next' : e.key === 'ArrowLeft' ? 'back' : null;
      if (key) { e.preventDefault(); press(key); }
    });
  }

  // --- Mouse effects: the light that follows the pointer, and the tilting screenshots ---
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const where = (el, e) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };
  $$('[data-glow]').forEach((el) => el.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const p = where(el, e);
    el.style.setProperty('--mx', `${p.x}px`);
    el.style.setProperty('--my', `${p.y}px`);
  }));
  $$('[data-tilt]').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || calm.matches) return;
      const p = where(el, e);
      el.style.setProperty('--ry', `${(p.x / p.w - 0.5) * 12}deg`);
      el.style.setProperty('--rx', `${(0.5 - p.y / p.h) * 8}deg`);
    });
    el.addEventListener('pointerleave', () => {
      el.style.removeProperty('--rx');
      el.style.removeProperty('--ry');
    });
  });

  // --- Latest version and sizes from GitHub -------------------------------------------
  const mb = (bytes) => `${Math.round(bytes / 1048576)} MB`;
  // Remembered for 10 minutes: GitHub allows each network about 60 lookups an hour, and a church
  // full of phones shares one network. A new release shows up within 10 minutes.
  const CACHE_KEY = 'cs-latest-release';
  const CACHE_MS = 10 * 60 * 1000;
  function latestRelease() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && Date.now() - c.at < CACHE_MS && c.version) return Promise.resolve(c);
    } catch { /* private browsing: no storage */ }
    return fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((rel) => {
        const c = { at: Date.now(), version: String(rel.tag_name || '').replace(/^v/, ''), sizes: Object.fromEntries((rel.assets || []).map((a) => [a.name, a.size])) };
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* no storage */ }
        return c;
      });
  }
  latestRelease()
    .then(({ version, sizes }) => {
      if (version) $('#dl-version').textContent = `Version ${version}.`;
      $$('[data-size]').forEach((el) => {
        const s = sizes[el.dataset.size];
        if (s) el.textContent = mb(s);
      });
      if (heroAsset && sizes[heroAsset] && version) {
        heroSub.textContent = `v${version} · ${heroSub.textContent} · ${mb(sizes[heroAsset])}`;
      }
    })
    .catch(() => { /* Offline or rate-limited: the links still work. */ });
})();

