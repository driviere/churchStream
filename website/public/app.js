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

  // --- Install tabs ------------------------------------------------------------------
  const tabs = $$('[role="tab"]');
  function selectTab(tab, focus) {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tab.focus();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { e.preventDefault(); selectTab(tabs[(i + d + tabs.length) % tabs.length], true); }
    });
  });
  if (os === 'mac') selectTab($('#tab-mac'));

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

