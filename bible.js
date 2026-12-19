// bible.js — loads a translation once, parses references, resolves verses.
// The whole point: everything lives in memory, so lookups are instant and
// need zero internet after the first load.

const SOURCES = {
  KJV: "data/kjv.json",
  BSB: "data/bsb.json",
  NHEB: "data/nheb.json",
  ASV: "data/asv.json",
  YLT: "data/ylt.json",
  BBE: "data/bbe.json",
};
export const TRANSLATIONS = [
  { code: "KJV", name: "King James Version" },
  { code: "BSB", name: "Berean Standard Bible" },
  { code: "NHEB", name: "New Heart English Bible" },
  { code: "ASV", name: "American Standard Version" },
  { code: "YLT", name: "Young's Literal Translation" },
  { code: "BBE", name: "Bible in Basic English" },
];

const CACHE = {};                 // translation -> { books:[...], index:{alias->i} }

// Common abbreviations -> canonical book name (as it appears in kjv.json).
const ALIASES = {
  gen: "Genesis", ex: "Exodus", exo: "Exodus", lev: "Leviticus", num: "Numbers",
  deut: "Deuteronomy", deu: "Deuteronomy", josh: "Joshua", jos: "Joshua",
  judg: "Judges", jdg: "Judges", rut: "Ruth", "1sam": "1 Samuel", "2sam": "2 Samuel",
  "1sa": "1 Samuel", "2sa": "2 Samuel", "1kgs": "1 Kings", "2kgs": "2 Kings",
  "1ki": "1 Kings", "2ki": "2 Kings", "1chr": "1 Chronicles", "2chr": "2 Chronicles",
  "1ch": "1 Chronicles", "2ch": "2 Chronicles", ezr: "Ezra", neh: "Nehemiah",
  est: "Esther", ps: "Psalms", psa: "Psalms", psalm: "Psalms", pss: "Psalms",
  prov: "Proverbs", pro: "Proverbs", prv: "Proverbs", eccl: "Ecclesiastes",
  ecc: "Ecclesiastes", song: "Song of Solomon", sos: "Song of Solomon",
  isa: "Isaiah", jer: "Jeremiah", lam: "Lamentations", ezek: "Ezekiel",
  eze: "Ezekiel", dan: "Daniel", hos: "Hosea", joe: "Joel", amo: "Amos",
  oba: "Obadiah", jon: "Jonah", mic: "Micah", nah: "Nahum", hab: "Habakkuk",
  zeph: "Zephaniah", zep: "Zephaniah", hag: "Haggai", zech: "Zechariah",
  zec: "Zechariah", mal: "Malachi", matt: "Matthew", mat: "Matthew",
  mrk: "Mark", mk: "Mark", luk: "Luke", lk: "Luke", jn: "John", joh: "John",
  act: "Acts", rom: "Romans", "1cor": "1 Corinthians", "2cor": "2 Corinthians",
  "1co": "1 Corinthians", "2co": "2 Corinthians", gal: "Galatians",
  eph: "Ephesians", phil: "Philippians", php: "Philippians", col: "Colossians",
  "1thess": "1 Thessalonians", "2thess": "2 Thessalonians",
  "1th": "1 Thessalonians", "2th": "2 Thessalonians", "1tim": "1 Timothy",
  "2tim": "2 Timothy", "1ti": "1 Timothy", "2ti": "2 Timothy", tit: "Titus",
  phlm: "Philemon", phm: "Philemon", heb: "Hebrews", jas: "James", jam: "James",
  "1pet": "1 Peter", "2pet": "2 Peter", "1pe": "1 Peter", "2pe": "2 Peter",
  "1jn": "1 John", "2jn": "2 John", "3jn": "3 John", "1jo": "1 John",
  "2jo": "2 John", "3jo": "3 John", jud: "Jude", rev: "Revelation", rv: "Revelation",
};

const key = (s) => s.toLowerCase().replace(/[.\s]/g, "");

export async function loadBible(translation = "KJV") {
  if (CACHE[translation]) return CACHE[translation];
  const url = SOURCES[translation];
  if (!url) throw new Error(`No source bundled for ${translation}`);
  const books = await (await fetch(url)).json();
  const index = {};
  books.forEach((b, i) => { index[key(b.name)] = i; });          // full names
  for (const [alias, name] of Object.entries(ALIASES)) {          // abbreviations
    if (index[key(name)] !== undefined) index[key(alias)] = index[key(name)];
  }
  CACHE[translation] = { books, index };
  return CACHE[translation];
}

// "John 3:16", "John 3:16-18", "1 John 2:1", "Ps 23", "Psalm 23:1-3"
export function parseReference(input) {
  const m = String(input).trim()
    .match(/^([1-3]?\s*[a-z][a-z.\s]*?)\s*(\d+)(?::(\d+)(?:\s*[-–]\s*(\d+))?)?$/i);
  if (!m) return null;
  const [, rawBook, ch, v1, v2] = m;
  return {
    book: rawBook.trim(),
    chapter: +ch,
    v1: v1 ? +v1 : null,          // null => whole chapter
    v2: v2 ? +v2 : (v1 ? +v1 : null),
  };
}

// Returns { ok, ref, book, chapter, v1, v2, verses:[{n,text}], error }
export function resolve(parsed, translation = "KJV") {
  const bible = CACHE[translation];
  if (!bible) return { ok: false, error: "Bible not loaded yet" };
  const bi = bible.index[key(parsed.book)];
  if (bi === undefined) return { ok: false, error: `Unknown book: "${parsed.book}"` };
  const book = bible.books[bi];
  const chap = book.chapters[parsed.chapter - 1];
  if (!chap) return { ok: false, error: `${book.name} has no chapter ${parsed.chapter}` };

  let v1 = parsed.v1, v2 = parsed.v2;
  if (v1 == null) { v1 = 1; v2 = chap.length; }                 // whole chapter
  v2 = Math.min(v2, chap.length);
  if (v1 < 1 || v1 > chap.length) return { ok: false, error: `${book.name} ${parsed.chapter} has ${chap.length} verses` };

  const verses = [];
  for (let n = v1; n <= v2; n++) verses.push({ n, text: chap[n - 1] });
  const ref = v1 === v2
    ? `${book.name} ${parsed.chapter}:${v1}`
    : `${book.name} ${parsed.chapter}:${v1}-${v2}`;
  return { ok: true, ref, book: book.name, chapter: parsed.chapter, v1, v2, verses };
}

// convenience: string -> resolved result
export function lookup(input, translation = "KJV") {
  const p = parseReference(input);
  if (!p) return { ok: false, error: "Couldn't read that reference" };
  return resolve(p, translation);
}

// step to the next / previous verse of a currently-live single verse
export function step(book, chapter, verse, dir, translation = "KJV") {
  const bible = CACHE[translation];
  const bi = bible.index[key(book)];
  const chap = bible.books[bi].chapters[chapter - 1];
  let v = verse + dir;
  if (v < 1) v = 1;
  if (v > chap.length) v = chap.length;
  return resolve({ book, chapter, v1: v, v2: v }, translation);
}

// ---- Step 2: browse + full-text search (both read the in-memory bible) ----
export function listBooks(translation = "KJV") {
  const b = CACHE[translation];
  if (!b) return [];
  return b.books.map((bk, i) => ({
    name: bk.name,
    index: i,
    chapters: bk.chapters.length,
    testament: i < 39 ? "OT" : "NT",   // first 39 books = Old Testament
  }));
}
export function chapterCount(book, translation = "KJV") {
  const b = CACHE[translation]; if (!b) return 0;
  const i = b.index[key(book)];
  return i === undefined ? 0 : b.books[i].chapters.length;
}
export function verseCount(book, chapter, translation = "KJV") {
  const b = CACHE[translation]; if (!b) return 0;
  const i = b.index[key(book)];
  if (i === undefined) return 0;
  const ch = b.books[i].chapters[chapter - 1];
  return ch ? ch.length : 0;
}
// ---- quote matching: find a verse from words spoken without a reference ----
const SHINGLES = {};
const qWords = (s) => String(s).toLowerCase().replace(/[^a-z0-9'\s]/g, " ").split(/\s+/).filter(Boolean);
export function prepareQuotes(translation = "KJV") {
  if (SHINGLES[translation]) return true;
  const b = CACHE[translation]; if (!b) return false;
  const map = new Map();
  b.books.forEach((bk, bi) => bk.chapters.forEach((ch, ci) => ch.forEach((txt, vi) => {
    const w = qWords(txt), id = bi * 1e6 + ci * 1e3 + vi;
    for (let i = 0; i + 2 < w.length; i++) {
      const k = w[i] + " " + w[i + 1] + " " + w[i + 2], cur = map.get(k);
      if (cur === undefined) map.set(k, id);
      else if (typeof cur === "number") { if (cur !== id) map.set(k, [cur, id]); }
      else if (cur.length < 6 && cur[cur.length - 1] !== id) cur.push(id);
    }
  })));
  SHINGLES[translation] = map; return true;
}
export function matchQuote(text, translation = "KJV") {
  const map = SHINGLES[translation], b = CACHE[translation];
  const w = qWords(text);
  if (!map || !b || w.length < 6) return null;
  const votes = new Map();
  for (let i = 0; i + 2 < w.length; i++) {
    const hit = map.get(w[i] + " " + w[i + 1] + " " + w[i + 2]);
    if (hit === undefined) continue;
    const ids = typeof hit === "number" ? [hit] : hit;
    if (ids.length > 3) continue;                       // too common to mean anything
    for (const id of ids) votes.set(id, (votes.get(id) || 0) + 1);
  }
  let best = 0, bestId = -1, second = 0;
  for (const [id, n] of votes) {
    if (n > best) { second = best; best = n; bestId = id; } else if (n > second) second = n;
  }
  if (best < 3) return null;
  const bi = Math.floor(bestId / 1e6), ci = Math.floor((bestId % 1e6) / 1e3), vi = bestId % 1e3;
  return { book: b.books[bi].name, chapter: ci + 1, v: vi + 1, votes: best, sure: best >= 5 && second * 1.5 <= best };
}

export function search(query, translation = "KJV", limit = 40) {
  const b = CACHE[translation];
  const q = (query || "").trim().toLowerCase();
  if (!b || q.length < 2) return { results: [], total: 0 };
  const results = []; let total = 0;
  for (const bk of b.books) {
    for (let c = 0; c < bk.chapters.length; c++) {
      const ch = bk.chapters[c];
      for (let v = 0; v < ch.length; v++) {
        if (ch[v].toLowerCase().includes(q)) {
          total++;
          if (results.length < limit)
            results.push({ book: bk.name, chapter: c + 1, v: v + 1,
              ref: `${bk.name} ${c + 1}:${v + 1}`, text: ch[v] });
        }
      }
    }
  }
  return { results, total };
}
