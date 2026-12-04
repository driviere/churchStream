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
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((rel) => {
      const version = String(rel.tag_name || '').replace(/^v/, '');
      const sizes = Object.fromEntries((rel.assets || []).map((a) => [a.name, a.size]));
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

// --- Church media: built from /media/media.json, so new media is a file plus one line there. ----
(() => {
  const box = document.getElementById('media-groups');
  if (!box) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kind = (f) => (f.split('.').pop() || '').toUpperCase();
  const isImage = (f) => /\.(png|jpe?g|gif|webp|svg)$/i.test(f);
  fetch('/media/media.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((data) => {
      box.innerHTML = (data.groups || []).map((g) => `
        <div class="media-group" id="media-${esc(g.id)}">
          <h3>${esc(g.title)}</h3>
          ${g.description ? `<p>${esc(g.description)}</p>` : ''}
          <div class="media-grid">
            ${(g.items || []).map((it) => {
              const url = '/media/' + it.file.split('/').map(encodeURIComponent).join('/');
              const name = it.file.split('/').pop();
              return `<a class="media-item" href="${url}" download="${esc(name)}" aria-label="Download ${esc(g.title)}, ${esc(it.name)} (${kind(name)})">
                <span class="media-thumb${it.bg === 'dark' ? ' dark' : ''}">${isImage(name) ? `<img src="${url}" alt="" loading="lazy">` : `<b>${kind(name)}</b>`}</span>
                <span class="media-meta"><b>${esc(it.name)}</b><span>${esc(it.hint || kind(name))}</span></span>
              </a>`;
            }).join('')}
          </div>
          ${g.note ? `<p class="media-note">${esc(g.note)}</p>` : ''}
        </div>`).join('');
    })
    .catch(() => { box.innerHTML = '<p class="muted">The media list couldn’t be loaded. <a href="/media/media.json">See the list of files</a>.</p>'; });
})();
