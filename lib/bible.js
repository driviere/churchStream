'use strict';
// Bible lookup. Translations are stored as gzipped JSON:
//   { id, name, abbrev, books: [ /* 66 books */ [ /* chapters */ [ "verse 1", "verse 2", … ] ] ] }
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Canonical book names + common abbreviations (lower-case, no spaces/dots).
const BOOKS = [
  ['Genesis', 'gen ge gn'], ['Exodus', 'ex exo exod'], ['Leviticus', 'lev le lv'], ['Numbers', 'num nu nm nb'],
  ['Deuteronomy', 'deut deu dt de'], ['Joshua', 'josh jos jsh'], ['Judges', 'judg jdg jg jdgs'], ['Ruth', 'rth ru'],
  ['1 Samuel', '1sam 1sa 1s 1sm'], ['2 Samuel', '2sam 2sa 2s 2sm'], ['1 Kings', '1kgs 1ki 1k 1kin'], ['2 Kings', '2kgs 2ki 2k 2kin'],
  ['1 Chronicles', '1chr 1ch 1chron'], ['2 Chronicles', '2chr 2ch 2chron'], ['Ezra', 'ezr'], ['Nehemiah', 'neh ne'],
  ['Esther', 'esth est es'], ['Job', 'jb'], ['Psalms', 'ps psa psalm pss psm pslm'], ['Proverbs', 'prov pro prv pr'],
  ['Ecclesiastes', 'eccl ecc ec qoh eccles'], ['Song of Solomon', 'song sos so canticles songofsongs ss'], ['Isaiah', 'isa is'],
  ['Jeremiah', 'jer je jr'], ['Lamentations', 'lam la'], ['Ezekiel', 'ezek eze ezk'], ['Daniel', 'dan da dn'],
  ['Hosea', 'hos ho'], ['Joel', 'jl joe'], ['Amos', 'am amo'], ['Obadiah', 'obad ob oba'], ['Jonah', 'jnh jon'],
  ['Micah', 'mic mc'], ['Nahum', 'nah na'], ['Habakkuk', 'hab hb'], ['Zephaniah', 'zeph zep zp'], ['Haggai', 'hag hg'],
  ['Zechariah', 'zech zec zc'], ['Malachi', 'mal ml'], ['Matthew', 'matt mt mat'], ['Mark', 'mrk mk mr mar'],
  ['Luke', 'luk lk lu'], ['John', 'jn jhn joh'], ['Acts', 'act ac'], ['Romans', 'rom ro rm'],
  ['1 Corinthians', '1cor 1co'], ['2 Corinthians', '2cor 2co'], ['Galatians', 'gal ga'], ['Ephesians', 'eph ephes'],
  ['Philippians', 'phil php pp'], ['Colossians', 'col co'], ['1 Thessalonians', '1thess 1th 1thes'], ['2 Thessalonians', '2thess 2th 2thes'],
  ['1 Timothy', '1tim 1ti 1tm'], ['2 Timothy', '2tim 2ti 2tm'], ['Titus', 'tit ti'], ['Philemon', 'philem phm pm'],
  ['Hebrews', 'heb'], ['James', 'jas jm jam'], ['1 Peter', '1pet 1pe 1pt 1p'], ['2 Peter', '2pet 2pe 2pt 2p'],
  ['1 John', '1jn 1jo 1joh 1jhn'], ['2 John', '2jn 2jo 2joh 2jhn'], ['3 John', '3jn 3jo 3joh 3jhn'], ['Jude', 'jud jd'],
  ['Revelation', 'rev re rv revelations apocalypse'],
].map(([name, ab], index) => ({ index, name, keys: [name.toLowerCase().replace(/\s+/g, ''), ...ab.split(' ')] }));

function normBook(s) {
  return String(s).toLowerCase()
    .replace(/^(iii|3rd|third)\s*/, '3').replace(/^(ii|2nd|second)\s*/, '2').replace(/^(i|1st|first)\s+/, '1')
    .replace(/[\s.]+/g, '');
}

function findBooks(input) {
  const n = normBook(input);
  if (!n) return [];
  const exact = BOOKS.filter((b) => b.keys.includes(n));
  if (exact.length) return exact;
  return BOOKS.filter((b) => b.keys[0].startsWith(n));
}

// "John 3:16", "jn 3:16-18", "Ps 23", "1 Cor 13:4-7", "Rom 8:28-9:2", "Genesis 1.1"
const REF_RE = /^\s*((?:[123]|i{1,3})?\s*[a-z][a-z.\s]*?)\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*[-–—]\s*(\d+)(?:\s*[:.]\s*(\d+))?)?)?\s*$/i;

function parseReference(input) {
  const m = String(input || '').match(REF_RE);
  if (!m) return null;
  const books = findBooks(m[1]);
  if (!books.length) return null;
  const book = books[0];
  const chapter = parseInt(m[2], 10);
  let verseStart = m[3] ? parseInt(m[3], 10) : null;
  let endChapter = chapter;
  let verseEnd = verseStart;
  if (m[4] && m[5]) { endChapter = parseInt(m[4], 10); verseEnd = parseInt(m[5], 10); }
  else if (m[4]) verseEnd = parseInt(m[4], 10);
  if (verseStart && verseEnd < verseStart && endChapter === chapter) [verseStart, verseEnd] = [verseEnd, verseStart];
  return { book: book.index, bookName: book.name, chapter, verseStart, endChapter, verseEnd };
}

function formatRef(bookName, c1, v1, c2, v2) {
  if (bookName === 'Psalms' && c1 === c2) bookName = 'Psalm';
  if (!v1) return `${bookName} ${c1}`;
  if (c1 !== c2) return `${bookName} ${c1}:${v1}–${c2}:${v2}`;
  return v1 === v2 ? `${bookName} ${c1}:${v1}` : `${bookName} ${c1}:${v1}–${v2}`;
}

const MAX_SLIDE_CHARS = 320;

// Verses [{ c, n, text }] → slides. Short verses are grouped unless versesPerSlide is 1.
function groupSlides(bookName, verses, abbrev, versesPerSlide) {
  const slides = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    const a = cur[0];
    const b = cur[cur.length - 1];
    slides.push({
      text: cur.map((v) => v.text).join(' '),
      ref: `${formatRef(bookName, a.c, a.n, b.c, b.n)} ${abbrev}`,
      verses: cur.map((v) => ({ n: v.n, text: v.text })),
    });
    cur = [];
  };
  for (const v of verses) {
    const len = cur.reduce((s, x) => s + x.text.length + 1, 0);
    if (cur.length && (versesPerSlide === 1 || len + v.text.length > MAX_SLIDE_CHARS || cur[0].c !== v.c)) flush();
    cur.push(v);
  }
  flush();
  return slides;
}

// ---- pasted readings: words typed or pasted for one reading, from a translation that isn't
// installed (e.g. NRSV). Only the verses of that reading are kept, with the service.
const MAX_PASTED_VERSES = 500;

function cleanPasted(list) {
  if (!Array.isArray(list)) return undefined;
  const out = list.slice(0, MAX_PASTED_VERSES)
    .map((v) => ({ c: Math.trunc(+(v && v.c)), n: Math.trunc(+(v && v.n)), text: String((v && v.text) || '').replace(/\s+/g, ' ').trim() }))
    .filter((v) => v.c > 0 && v.n > 0 && v.text);
  return out.length ? out : undefined;
}

// Pasted text → [{ c, n, text }], following the verse numbers of the reference. A number only
// counts as a verse number when it is the one expected next, so figures in the words stay words.
function splitVerses(r, input) {
  const text = String(input || '')
    .replace(/[⁰¹²³⁴-⁹]+/g, (s) => ` ${[...s].map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(d)).join('')} `)
    .replace(/\[[a-z0-9]{1,3}\]/gi, '') // footnote marks like [a]
    .trim();
  const start = r.verseStart || 1;
  const last = (c) => (c === r.endChapter && r.verseEnd ? r.verseEnd : Infinity);
  const found = [];
  let c = r.chapter;
  let next = start;
  const marks = /(?<![\w,.:])(?:(\d{1,3}):)?(\d{1,3})(?![\d:]|[,.]\d)\s*(?=\S)/g;
  for (let m = marks.exec(text); m; m = marks.exec(text)) {
    const chapter = m[1] ? +m[1] : null;
    let n = +m[2];
    const open = (nc, nv) => found.push({ c: nc, n: nv, from: m.index + m[0].length, mark: m.index });
    // Web pages often print the chapter number where verse 1 would be.
    const asOne = (nc) => !chapter && n === nc;
    if ((chapter === null || chapter === c) && n === next && n <= last(c)) {
      open(c, n); next = n + 1;
    } else if (!found.length && start === 1 && asOne(c)) {
      open(c, 1); next = 2;
    } else if (!found.length && n === start + 1 && (chapter === null || chapter === c) && text.slice(0, m.index).trim()) {
      // The first verse was pasted without its number.
      found.push({ c, n: start, from: 0, mark: 0 });
      open(c, n); next = n + 1;
    } else if (found.length && c < r.endChapter && ((n === 1 && (chapter === null || chapter === c + 1)) || asOne(c + 1))) {
      c += 1; open(c, 1); next = 2;
    }
  }
  return found.map((v, i) => ({ c: v.c, n: v.n, text: text.slice(v.from, i + 1 < found.length ? found[i + 1].mark : text.length) }));
}

// { title, translation, pasted: [verses] } or { error }.
function parsePasted(reference, abbrev, input) {
  const r = parseReference(reference);
  if (!r) return { error: 'Type a reference like “John 3:16” or “Ps 23”.' };
  const ab = String(abbrev || '').trim().toUpperCase().slice(0, 12);
  if (!ab) return { error: 'Give the translation a short name, e.g. NRSV.' };
  if (!String(input || '').trim()) return { error: 'Paste the words of the reading.' };
  const asked = formatRef(r.bookName, r.chapter, r.verseStart, r.endChapter, r.verseEnd);
  const count = r.verseStart && r.endChapter === r.chapter ? r.verseEnd - r.verseStart + 1 : 0;
  let verses = splitVerses(r, input);
  if (!verses.length) {
    const lines = String(input).split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const bare = (t) => String(t).replace(/\[[a-z0-9]{1,3}\]/gi, '');
    if (count === 1) verses = [{ c: r.chapter, n: r.verseStart, text: bare(input) }];
    else if (count && lines.length === count) verses = lines.map((l, i) => ({ c: r.chapter, n: r.verseStart + i, text: bare(l) }));
    else return { error: 'Put the verse number before each verse, or each verse on its own line.' };
  }
  verses = cleanPasted(verses);
  if (!verses) return { error: 'Paste the words of the reading.' };
  const first = verses[0];
  const end = verses[verses.length - 1];
  if (r.verseEnd && (end.c !== r.endChapter || end.n !== r.verseEnd)) {
    return { error: `The words stop at verse ${end.n}, but you asked for ${asked}. Check the verse numbers.` };
  }
  if (!r.verseEnd && first.n !== 1) return { error: 'A whole chapter starts at verse 1. Add the verses to the reference, e.g. “John 3:16-18”.' };
  return { title: formatRef(r.bookName, first.c, r.verseStart ? first.n : null, end.c, end.n), translation: ab, pasted: verses };
}

// Stored verses → slides, grouped the way Settings → Bible says.
function pastedSlides(reference, abbrev, verses, { versesPerSlide } = {}) {
  const r = parseReference(reference);
  const list = cleanPasted(verses);
  return r && list ? groupSlides(r.bookName, list, String(abbrev || '').toUpperCase(), versesPerSlide) : [];
}

class Bible {
  constructor(dir) {
    this.dir = dir;
    this.cache = new Map();
  }

  list() {
    let files = [];
    try { files = fs.readdirSync(this.dir).filter((f) => /\.json(\.gz)?$/.test(f)); } catch { /* none */ }
    return files.map((f) => {
      const t = this.load(f.replace(/\.json(\.gz)?$/, ''));
      return t ? { id: t.id, name: t.name, abbrev: t.abbrev, complete: t.books.filter((b) => b && b.length).length === 66, imported: t.source === 'import' } : null;
    }).filter(Boolean).sort((a, b) => a.abbrev.localeCompare(b.abbrev));
  }

  load(id) {
    id = String(id || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (this.cache.has(id)) return this.cache.get(id);
    let bad = false;
    for (const f of [id + '.json.gz', id + '.json']) {
      const p = path.join(this.dir, f);
      if (!fs.existsSync(p)) continue;
      let t;
      try {
        let buf = fs.readFileSync(p);
        if (f.endsWith('.gz')) buf = zlib.gunzipSync(buf);
        t = JSON.parse(buf.toString('utf8'));
        if (!t || !Array.isArray(t.books)) throw new Error('not a Bible');
      } catch (err) {
        // A damaged file (e.g. the disk filled up while it was saved) is skipped, not fatal.
        console.error(`Bible ${f} could not be read (${err.message}); skipping it. Download or import it again in Settings → Bible.`);
        bad = true;
        continue;
      }
      t.id = id;
      this.cache.set(id, t);
      return t;
    }
    if (bad) this.cache.set(id, null); // don't read the damaged file again on every update
    return null;
  }

  // Returns { ref, translation, slides: [{ text, ref, verses:[{n,text}] }] } or { error }.
  // versesPerSlide: 1 = one verse on each screen; otherwise short verses are grouped.
  lookup(reference, translationId, { versesPerSlide } = {}) {
    const r = parseReference(reference);
    if (!r) return { error: 'Type a reference like “John 3:16” or “Ps 23”.' };
    const t = this.load(translationId) || this.load(this.list()[0] && this.list()[0].id);
    if (!t) return { error: 'No Bible installed. Add one in Settings → Bible.' };
    const book = t.books[r.book];
    if (!book || !book.length) return { error: `${r.bookName} is not in ${t.abbrev}.` };
    if (!book[r.chapter - 1]) return { error: `${r.bookName} has ${book.length} chapters.` };
    const verses = [];
    const endC = Math.min(r.endChapter, book.length);
    for (let c = r.chapter; c <= endC; c++) {
      const ch = book[c - 1] || [];
      const from = c === r.chapter && r.verseStart ? r.verseStart : 1;
      const to = c === endC && r.verseEnd ? Math.min(r.verseEnd, ch.length) : ch.length;
      for (let v = from; v <= to; v++) if (ch[v - 1]) verses.push({ c, n: v, text: ch[v - 1] });
    }
    if (!verses.length) return { error: `${formatRef(r.bookName, r.chapter, r.verseStart, r.endChapter, r.verseEnd)} was not found.` };
    const first = verses[0];
    const last = verses[verses.length - 1];
    const fullRef = formatRef(r.bookName, first.c, r.verseStart ? first.n : null, last.c, last.n);
    // Group short verses together so the screen isn't flipping every few seconds.
    const slides = groupSlides(r.bookName, verses, t.abbrev, versesPerSlide);
    return { ref: `${fullRef} (${t.abbrev})`, title: fullRef, translation: t.abbrev, slides };
  }

  // Omnibox suggestions while typing a book name.
  suggest(input) {
    const m = String(input).match(/^\s*((?:[123]\s*)?[a-z][a-z.\s]*)$/i);
    if (!m || normBook(m[1]).length < 2) return [];
    return findBooks(m[1]).slice(0, 4).map((b) => b.name);
  }
}

module.exports = { Bible, BOOKS, parseReference, findBooks, formatRef, parsePasted, pastedSlides, cleanPasted };
