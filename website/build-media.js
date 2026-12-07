// Writes the Church media section of website/public/index.html from website/public/media/media.json.
// Runs before every `firebase deploy` (see firebase.json), so the page needs no script to show media.
// Usage: node website/build-media.js
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, 'public');
const indexPath = path.join(root, 'index.html');
const data = JSON.parse(fs.readFileSync(path.join(root, 'media', 'media.json'), 'utf8'));

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kind = (f) => (path.extname(f).slice(1) || 'file').toUpperCase();
const isImage = (f) => /\.(png|jpe?g|gif|webp|svg)$/i.test(f);

const groups = (data.groups || []).map((g) => {
  const items = (g.items || []).map((it) => {
    if (!fs.existsSync(path.join(root, 'media', it.file))) throw new Error(`media.json lists a missing file: media/${it.file}`);
    const url = '/media/' + it.file.split('/').map(encodeURIComponent).join('/');
    const name = path.basename(it.file);
    const thumb = isImage(name) ? `<img src="${url}" alt="" loading="lazy" width="160" height="160">` : `<b>${kind(name)}</b>`;
    return `            <a class="media-item" href="${url}" download="${esc(name)}" aria-label="Download ${esc(g.title)}: ${esc(it.name)} (${kind(name)})">
              <span class="media-thumb${it.bg === 'dark' ? ' dark' : ''}">${thumb}</span>
              <span class="media-meta"><b>${esc(it.name)}</b><span>${esc(it.hint || kind(name))}</span></span>
            </a>`;
  }).join('\n');
  return `          <div class="media-group" id="media-${esc(g.id)}">
            <h3>${esc(g.title)}</h3>
${g.description ? `            <p>${esc(g.description)}</p>\n` : ''}            <div class="media-grid">
${items}
            </div>
${g.note ? `            <p class="media-note">${esc(g.note)}</p>\n` : ''}          </div>`;
}).join('\n');

const html = fs.readFileSync(indexPath, 'utf8');
const re = /(<!-- media:start[^>]*-->\r?\n)[\s\S]*?(<!-- media:end -->)/;
if (!re.test(html)) throw new Error('index.html has no <!-- media:start --> … <!-- media:end --> markers');
// Keep the page's own line endings (CRLF in a Windows checkout).
const eol = html.includes('\r\n') ? '\r\n' : '\n';
const out = html.replace(re, (_, a, b) => `${a}${`${groups}\n`.replace(/\r?\n/g, eol)}${b}`);
if (out !== html) fs.writeFileSync(indexPath, out);
console.log(`Church media: ${(data.groups || []).reduce((n, g) => n + (g.items || []).length, 0)} files in ${(data.groups || []).length} group(s).`);
