import "./gate.js";
import { loadBible, lookup, step, resolve, listBooks, chapterCount, verseCount, search, prepareQuotes, matchQuote, TRANSLATIONS } from "./bible.js";
import { connect, send, on } from "./sync.js";
import { peerId, watch, unwatch } from "./rtc.js";
import { listSermons, saveSermon, deleteSermon } from "./db.js";
import { listGiving, saveGiving, deleteGiving } from "./db.js";
import { listSongs, saveSong, deleteSong } from "./db.js";
import { findReference, findVerseOnly, findCommand, findAction, createListener, speechSupported } from "./voice.js";
import { parseStreamSource, providerLabel } from "./stream.js";

const $ = (id) => document.getElementById(id);
const ANN_KEY = "bethel-announcements";

// ---------- state ----------
let live = null;         // what's on the projector
let preview = null;      // staged slide (not live until "Show")
let cameras = [], editing = false;
let stagedCams = [];              // single-select: at most ONE camera staged in Preview at a time
let liveKeys = new Set();         // camera key currently on the projector
let outputPeerId = null;   // the display PC's rtc id (owner of local cameras)
let remoteSources = {};    // sourceId -> { label, last } (phones acting as cameras)
let scriptureMode = "type";
let pickBook = null, pickChapter = null;
let announcements = load(ANN_KEY, []);
let annIndex = 0, rotateTimer = null;
const recent = [];

function load(k, d){ try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function save(k, v){ localStorage.setItem(k, JSON.stringify(v)); }
function escapeHtml(s){ return String(s).replace(/[&<>]/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;" }[c])); }
const trans = () => $("trans").value;

// ---------- section tabs (one panel at a time on every screen; remembers the last one) ----------
const SECTIONS = ["scripture", "songs", "cameras", "stream", "ann", "sermon", "timer", "giving"];
function showSection(id){
  if (!SECTIONS.includes(id)) id = "scripture";
  for (const s of SECTIONS) $("sec-" + s).classList.toggle("on", s === id);
  $("secnav").querySelectorAll("a").forEach(a => a.classList.toggle("on", a.dataset.target === id));
  try { localStorage.setItem("bl-section", id); } catch (_) {}
}
$("secnav").addEventListener("click", (e) => {
  const a = e.target.closest("a"); if (!a) return;
  e.preventDefault();
  showSection(a.dataset.target);
  if (window.innerWidth < 900) window.scrollTo({ top: 0 });
});
try { showSection(localStorage.getItem("bl-section") || "scripture"); } catch (_) {}

// ---------- generic helpers: clear (×) buttons, autosize textareas ----------
function wireClear(inputId, clearId, onClear){
  const input = $(inputId), btn = $(clearId);
  const sync = () => { btn.hidden = !input.value; };
  input.addEventListener("input", sync);
  btn.addEventListener("click", () => { input.value = ""; sync(); input.focus(); onClear?.(); });
  sync();
}
function autosize(el){ el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }
document.querySelectorAll("textarea.autosize").forEach(el => {
  el.addEventListener("input", () => autosize(el));
  autosize(el);
});

// ---------- connection ----------
connect((status) => {
  const ok = status === "SUBSCRIBED";
  $("conn").classList.toggle("live", ok);
  $("conn-t").textContent = ok ? "connected" : status.toLowerCase();
  if (ok) send("sync");
});
on("sync",    () => { if (live) send("show", live); if (lower) send("lower", lower); });
on("cameras", ({ list, ownerId }) => { cameras = list || []; if (ownerId) outputPeerId = ownerId; renderCams(); });
on("src-online",  ({ id, label }) => {
  const isNew = !remoteSources[id];
  remoteSources[id] = { label, last: Date.now() };
  if (isNew) renderCams();
});
on("src-offline", ({ id }) => { delete remoteSources[id]; renderCams(); });
setInterval(() => {                      // prune sources that stopped heartbeating
  const cutoff = Date.now() - 9000; let changed = false;
  for (const id of Object.keys(remoteSources))
    if (remoteSources[id].last < cutoff){ delete remoteSources[id]; changed = true; }
  if (changed) renderCams();
}, 4000);

// ---------- live / preview core ----------
function itemsOf(p){                       // supports both single-camera and multi-camera payloads
  if (Array.isArray(p.items) && p.items.length) return p.items;
  return [p];
}
function go(payload, fromRotate = false){
  if (!fromRotate) stopRotate();
  live = payload;
  liveKeys = new Set();
  if (payload && payload.kind === "video" && payload.source !== "screen")
    itemsOf(payload).forEach(it => liveKeys.add(it.sourceId || it.deviceId));
  send("show", payload);
  renderMonitor(); renderCams(); syncPaneWatches();
}
function setPreview(payload){
  const isCamVideo = payload && payload.kind === "video" && payload.source !== "screen";
  if (!isCamVideo) stagedCams = [];        // staging anything else clears the camera selection
  preview = payload;
  renderPreview(); renderCams(); syncPaneWatches();
}
// build the staged payload from the single camera selection
function camPayload(){
  return stagedCams.length ? { kind:"video", ...stagedCams[0] } : null;
}
$("show-live").onclick = () => { if (preview) go(preview); };

function miniRender(p, el){
  if (!p || p.kind === "blank"){ el.innerHTML = `<div class="ms-brand">Word of Life · Bethel</div>`; return; }
  if (p.kind === "scripture"){
    const r = resolve({ book:p.book, chapter:p.chapter, v1:p.v1, v2:p.v2 }, p.translation);
    const text = r.ok ? r.verses.map(v => v.text).join(" ") : "";
    el.innerHTML = `<div class="ms-eyebrow">${escapeHtml(p.ref)}</div><div class="ms-body serif">${escapeHtml(text)}</div>`;
  } else if (p.kind === "text"){
    el.innerHTML = `<div class="ms-eyebrow">${escapeHtml(p.title || "Announcement")}</div><div class="ms-body">${escapeHtml(p.body || "")}</div>`;
  } else if (p.kind === "timer"){
    el.innerHTML = `<div class="ms-eyebrow">${escapeHtml(p.title || (p.mode === "clock" ? "Clock" : "Countdown"))}</div><div class="ms-num">${p.mode === "clock" ? "Clock" : escapeHtml(new Date(p.target).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}))}</div>`;
  } else if (p.kind === "giving"){
    const a = (p.accounts || [])[0] || {};
    el.innerHTML = `<div class="ms-eyebrow">${escapeHtml(p.heading || "Offering")}</div><div class="ms-body serif">${escapeHtml(a.account_name || "")}</div><div class="ms-num">${escapeHtml(a.account_number || "")}</div>`;
  } else if (p.kind === "song"){
    el.innerHTML = `${p.label ? `<div class="ms-eyebrow">${escapeHtml(p.label)}</div>` : ""}<div class="ms-body serif">${escapeHtml((p.lines || []).join(" · "))}</div>`;
  } else if (p.kind === "stream"){
    const tag = `<div class="ms-camtag">▣ ${escapeHtml(p.label || providerLabel(p.provider))}</div>`;
    if (p.provider === "hls"){
      el.innerHTML = `<video class="ms-stream-frame" autoplay muted playsinline></video>${tag}`;
      const v = el.querySelector("video");
      try {
        if (v.canPlayType("application/vnd.apple.mpegurl")) v.src = p.embedUrl;
      } catch (_) { /* mini preview stays as the label tag if HLS can't play here */ }
    } else {
      el.innerHTML =
        `<iframe class="ms-stream-frame" src="${escapeHtml(p.embedUrl)}" ` +
        `allow="autoplay; encrypted-media; picture-in-picture" ` +
        `referrerpolicy="strict-origin-when-cross-origin"></iframe>${tag}`;
    }
  } else if (p.kind === "video"){
    if (p.source === "screen"){
      el.innerHTML = `<div class="ms-cam">▣ Screen share</div>`;
    } else {
      const items = itemsOf(p);
      el.innerHTML =
        `<div class="ms-grid" data-count="${items.length}">` +
        items.map(it => `<video class="ms-video" data-key="${escapeHtml(camKey(it) || "")}" autoplay playsinline webkit-playsinline muted></video>`).join("") +
        `</div><div class="ms-camtag">${escapeHtml(tagText(p))}</div>`;
    }
  }
}

// ---- real live video in the panes (WebRTC) ----
// Each camera payload maps to a stream key + the peer that can serve it:
//   remote phone  -> key = sourceId,          serve = that phone
//   local camera  -> key = "local:"+deviceId, serve = the output PC (it owns it)
function camKey(p){ return p.source === "remote" ? p.sourceId : (p.deviceId ? "local:" + p.deviceId : null); }
function camTarget(p){ return p.source === "remote" ? p.sourceId : outputPeerId; }

const paneStreams = {};   // key -> MediaStream (arrived via WebRTC)
const paneWatched = {};   // key -> sid (active WebRTC session)
const paneStatus  = {};   // key -> 'connecting' | 'live' | 'retrying' | 'failed'

function statusSuffix(status){
  if (status === "connecting") return " (connecting…)";
  if (status === "retrying")   return " (reconnecting…)";
  if (status === "failed")     return " (can't connect)";
  return "";
}
// one tag for the whole pane — lists each staged/live camera with its status
function tagText(p){
  return "▣ " + itemsOf(p)
    .map(it => (it.label || "Camera") + statusSuffix(paneStatus[camKey(it)]))
    .join(" + ");
}
function setCamStatus(key, status, diag){
  paneStatus[key] = status;
  for (const [pane, p] of [["monitor", live], ["preview", preview]]){
    if (p && p.kind === "video" && p.source !== "screen" && itemsOf(p).some(it => camKey(it) === key)){
      const tag = $(pane).querySelector(".ms-camtag");
      if (tag){ tag.textContent = tagText(p); if (diag) tag.title = diag; }
    }
  }
}
function applyPaneStreams(){
  for (const [pane, p] of [["monitor", live], ["preview", preview]]){
    if (!p || p.kind !== "video" || p.source === "screen") continue;
    $(pane).querySelectorAll(".ms-video[data-key]").forEach(vid => {
      const s = paneStreams[vid.dataset.key];
      if (s && vid.srcObject !== s){ vid.muted = true; vid.playsInline = true; vid.srcObject = s; vid.play?.().catch(() => {}); }
    });
    const tag = $(pane).querySelector(".ms-camtag");
    if (tag) tag.textContent = tagText(p);
  }
}
function syncPaneWatches(){
  const needed = {};
  for (const p of [live, preview]){
    if (p && p.kind === "video" && p.source !== "screen"){
      for (const it of itemsOf(p)){
        const key = camKey(it), target = camTarget(it);
        if (key && target) needed[key] = target;
      }
    }
  }
  for (const key of Object.keys(paneWatched)){
    if (!needed[key]){
      unwatch(paneWatched[key]);
      delete paneWatched[key]; delete paneStreams[key]; delete paneStatus[key];
    }
  }
  for (const [key, target] of Object.entries(needed)){
    if (!paneWatched[key]){
      const opts = key.startsWith("local:") ? { deviceId: key.slice(6) } : {};
      paneWatched[key] = watch(
        target, opts,
        (stream) => { paneStreams[key] = stream; applyPaneStreams(); },
        (status, diag) => setCamStatus(key, status, diag)
      );
    }
  }
  applyPaneStreams();
}
function payloadSummary(p){
  if (!p || p.kind === "blank") return "Branded background";
  if (p.kind === "scripture") return `${p.ref} · ${p.translation}`;
  if (p.kind === "text")      return p.title || (p.body || "").slice(0, 40) || "Text slide";
  if (p.kind === "timer")     return p.mode === "clock" ? "Clock" : "Countdown · " + (p.title || "");
  if (p.kind === "giving")    return p.heading || "Offering";
  if (p.kind === "song")      return `${p.label ? p.label + " · " : ""}${p.title || "Song"}`;
  if (p.kind === "stream")    return p.label || providerLabel(p.provider);
  if (p.kind === "video")     return p.source === "screen" ? "Screen share" : (p.label || "Camera");
  return "";
}
function renderMonitor(){ miniRender(live, $("monitor")); }
function renderPreview(){
  miniRender(preview, $("preview"));
  $("golive-label").textContent = preview ? payloadSummary(preview) : "Nothing staged yet";
  $("show-live").disabled = !preview;
}

// ---------- scripture: tabs ----------
$("s-tabs").addEventListener("click", (e) => {
  const t = e.target.closest(".tab"); if (!t) return;
  scriptureMode = t.dataset.m;
  [...$("s-tabs").children].forEach(b => b.classList.toggle("on", b === t));
  $("pane-type").hidden   = scriptureMode !== "type";
  $("pane-pick").hidden   = scriptureMode !== "pick";
  $("pane-search").hidden = scriptureMode !== "search";
  if (scriptureMode === "pick") renderPick();
});

// ---------- scripture: type + live book-name autocomplete ----------
function previewRef(text){
  const r = lookup(text, trans());
  const msg = $("ref-msg");
  if (!r.ok){ msg.className = "msg err"; msg.textContent = r.error; return; }
  msg.className = "msg ok"; msg.textContent = "Preview: " + r.ref;
  setPreview({ kind:"scripture", translation:trans(), ref:r.ref, book:r.book, chapter:r.chapter, v1:r.v1, v2:r.v2 });
  pushRecent(r.ref); $("ref").value = r.ref;
}
$("to-preview").onclick = () => previewRef($("ref").value);
$("ref").addEventListener("keydown", (e) => { if (e.key === "Enter") previewRef($("ref").value); });
function pushRecent(ref){
  if (recent.includes(ref)) return;
  recent.unshift(ref); if (recent.length > 6) recent.pop();
  $("recent").innerHTML = recent.map(r => `<span class="chip" data-r="${r}">${r}</span>`).join("");
}
$("recent").addEventListener("click", (e) => { const r = e.target.dataset.r; if (r) previewRef(r); });

function hideSuggest(){ $("ref-suggest").hidden = true; $("ref-suggest").innerHTML = ""; }
function showBookSuggestions(text){
  const t = text.trim();
  if (!t || /\d/.test(t)){ hideSuggest(); return; }        // once a chapter digit appears, book-typing is done
  const q = t.toLowerCase();
  const matches = listBooks(trans()).filter(b => b.name.toLowerCase().startsWith(q)).slice(0, 8);
  if (!matches.length){ hideSuggest(); return; }
  $("ref-suggest").hidden = false;
  $("ref-suggest").innerHTML = matches.map(b => `<button class="suggest-item" data-book="${escapeHtml(b.name)}">${escapeHtml(b.name)}</button>`).join("");
}
$("ref").addEventListener("input", (e) => showBookSuggestions(e.target.value));
$("ref").addEventListener("focus", (e) => showBookSuggestions(e.target.value));
$("ref").addEventListener("blur", () => setTimeout(hideSuggest, 120));   // let a suggestion click land first
$("ref-suggest").addEventListener("mousedown", (e) => {
  const b = e.target.closest(".suggest-item"); if (!b) return;
  $("ref").value = b.dataset.book + " ";
  hideSuggest(); $("ref").focus();
});
wireClear("ref", "ref-clear", hideSuggest);

// ---------- scripture: pick (book -> chapter -> verse) ----------
function renderPick(){
  const crumbs = $("pick-crumbs"), grid = $("pick-grid");
  if (!pickBook){
    crumbs.innerHTML = `<span class="crumb active">Books</span>`;
    const books = listBooks(trans());
    const chunk = (t) => books.filter(b => b.testament === t)
      .map(b => `<button class="pick-cell book" data-book="${b.name}">${b.name}</button>`).join("");
    grid.innerHTML = `<div class="pick-sub">Old Testament</div><div class="pick-cells">${chunk("OT")}</div>
                      <div class="pick-sub">New Testament</div><div class="pick-cells">${chunk("NT")}</div>`;
  } else if (!pickChapter){
    crumbs.innerHTML = `<button class="crumb" data-back="book">Books</button><span class="crumb active">${pickBook}</span>`;
    const n = chapterCount(pickBook, trans());
    grid.innerHTML = `<div class="pick-cells nums">` +
      Array.from({length:n}, (_,i) => `<button class="pick-cell num" data-ch="${i+1}">${i+1}</button>`).join("") + `</div>`;
  } else {
    crumbs.innerHTML = `<button class="crumb" data-back="book">Books</button>
      <button class="crumb" data-back="chapter">${pickBook}</button>
      <span class="crumb active">Ch ${pickChapter}</span>`;
    const n = verseCount(pickBook, pickChapter, trans());
    grid.innerHTML = `<div class="pick-cells nums">` +
      Array.from({length:n}, (_,i) => `<button class="pick-cell num" data-v="${i+1}">${i+1}</button>`).join("") + `</div>`;
  }
}
$("pick-crumbs").addEventListener("click", (e) => {
  const b = e.target.dataset.back; if (!b) return;
  if (b === "book"){ pickBook = null; pickChapter = null; }
  if (b === "chapter"){ pickChapter = null; }
  renderPick();
});
$("pick-grid").addEventListener("click", (e) => {
  const cell = e.target.closest(".pick-cell"); if (!cell) return;
  if (cell.dataset.book){ pickBook = cell.dataset.book; renderPick(); }
  else if (cell.dataset.ch){ pickChapter = +cell.dataset.ch; renderPick(); }
  else if (cell.dataset.v){
    const r = resolve({ book:pickBook, chapter:pickChapter, v1:+cell.dataset.v, v2:+cell.dataset.v }, trans());
    if (r.ok){ setPreview({ kind:"scripture", translation:trans(), ref:r.ref, book:r.book, chapter:r.chapter, v1:r.v1, v2:r.v2 });
      $("ref-msg").className = "msg ok"; $("ref-msg").textContent = "Preview: " + r.ref; }
  }
});

// ---------- scripture: search ----------
let searchT = null;
$("search").addEventListener("input", (e) => {
  clearTimeout(searchT);
  const q = e.target.value;
  searchT = setTimeout(() => {
    const { results, total } = search(q, trans(), 40);
    const box = $("search-results");
    if (!q.trim() || q.trim().length < 2){ box.innerHTML = ""; return; }
    if (!results.length){ box.innerHTML = `<div class="cam-empty">No matches for “${escapeHtml(q)}”.</div>`; return; }
    const head = total > results.length ? `<div class="results-head">${total} matches · showing ${results.length}</div>` : `<div class="results-head">${total} match${total>1?"es":""}</div>`;
    box.innerHTML = head + results.map(r =>
      `<button class="result" data-ref="${escapeHtml(r.ref)}"><span class="result-ref">${escapeHtml(r.ref)}</span><span class="result-text">${escapeHtml(r.text)}</span></button>`
    ).join("");
  }, 250);
});
$("search-results").addEventListener("click", (e) => {
  const btn = e.target.closest(".result"); if (!btn) return;
  const r = lookup(btn.dataset.ref, trans());
  if (r.ok){ setPreview({ kind:"scripture", translation:trans(), ref:r.ref, book:r.book, chapter:r.chapter, v1:r.v1, v2:r.v2 });
    $("ref-msg").className = "msg ok"; $("ref-msg").textContent = "Preview: " + r.ref; }
});
wireClear("search", "search-clear", () => { $("search-results").innerHTML = ""; });

// ---------- prev / next verse (acts on live if live is scripture, else preview) ----------
function stepVerse(dir){
  const onLive = live && live.kind === "scripture";
  const base = onLive ? live : (preview && preview.kind === "scripture" ? preview : null);
  if (!base) return;
  const r = step(base.book, base.chapter, base.v1, dir, base.translation);
  if (!r.ok) return;
  const payload = { kind:"scripture", translation:base.translation, ref:r.ref, book:r.book, chapter:r.chapter, v1:r.v1, v2:r.v2 };
  if (onLive) go(payload); else setPreview(payload);
  $("ref").value = r.ref; $("ref-msg").textContent = (onLive ? "Live: " : "Preview: ") + r.ref;
}
$("prev").onclick = () => stepVerse(-1);
$("next").onclick = () => stepVerse(1);

// ---------- cameras (tap = cut live) ----------
function renderCams(){
  const stagedKeys = new Set(stagedCams.map(c => c.sourceId || c.deviceId));
  const box = $("cam-list");
  const remotes = Object.entries(remoteSources);
  if (!cameras.length && !remotes.length){
    box.innerHTML = `<div class="cam-empty">No cameras yet. Plug one into the display PC, or open <b>camera.html</b> on a phone to use it as a camera.</div>`;
    return;
  }
  const btnFor = (key, dataAttr, label, icon) => {
    const cls = liveKeys.has(key) ? " live" : (stagedKeys.has(key) ? " staged" : "");
    return `<button class="row-btn${cls}" ${dataAttr} data-label="${escapeHtml(label)}"><span class="dotmark"></span>${icon}${escapeHtml(label)}</button>`;
  };
  const localBtns = cameras.map(c => {
    if (editing) return `<div class="cam-edit"><input value="${escapeHtml(c.label)}" data-id="${c.deviceId}" class="cam-name-input"></div>`;
    return btnFor(c.deviceId, `data-id="${c.deviceId}"`, c.label, "");
  });
  const remoteBtns = remotes.map(([id, r]) => btnFor(id, `data-src="${id}"`, r.label, "📱 "));
  box.innerHTML = [...localBtns, ...remoteBtns].join("");
}
// tap = select this camera (replaces whatever was staged) · tap the selected one again = deselect
$("cam-list").addEventListener("click", (e) => {
  const btn = e.target.closest(".row-btn"); if (!btn || editing) return;
  const item = btn.dataset.src
    ? { kind:"video", source:"remote", sourceId: btn.dataset.src, label: btn.dataset.label }
    : { kind:"video", source:"camera", deviceId: btn.dataset.id, label: btn.dataset.label };
  const key = item.sourceId || item.deviceId;
  const already = stagedCams[0] && (stagedCams[0].sourceId || stagedCams[0].deviceId) === key;
  stagedCams = already ? [] : [item];
  setPreview(camPayload());
});
$("cam-list").addEventListener("change", (e) => {
  const inp = e.target.closest(".cam-name-input"); if (!inp) return;
  send("rename", { deviceId: inp.dataset.id, name: inp.value.trim() || "Camera" });
});
$("edit-toggle").onclick = () => { editing = !editing; $("edit-toggle").textContent = editing ? "done" : "rename"; renderCams(); };
$("scr").onclick = () => setPreview({ kind:"video", source:"screen" });

// ---------- live stream (external broadcast — YouTube / Facebook / HLS) ----------
const STREAM_KEY = "bethel-stream-recent";
let streamRecent = load(STREAM_KEY, []);   // [{url,label}]

function streamMsg(t, err){ const m = $("stream-msg"); m.className = "msg " + (err ? "err" : "ok"); m.textContent = t; }
function renderStreamRecent(){
  $("stream-recent").innerHTML = streamRecent.map((s, i) =>
    `<span class="chip" data-i="${i}">${escapeHtml(s.label || s.url)}</span>`).join("");
}
function pushStreamRecent(url, label){
  streamRecent = streamRecent.filter(s => s.url !== url);
  streamRecent.unshift({ url, label });
  if (streamRecent.length > 5) streamRecent.pop();
  save(STREAM_KEY, streamRecent);
  renderStreamRecent();
}
function previewStream(url, label){
  const r = parseStreamSource(url);
  if (!r.ok){ streamMsg(r.error, true); return; }
  setPreview({ kind:"stream", provider:r.provider, embedUrl:r.embedUrl, label: label || providerLabel(r.provider) });
  pushStreamRecent(url, label);
  streamMsg(r.warning || "Preview → Show to put it on the projector.", !!r.warning);
}
$("stream-preview").onclick = () => previewStream($("stream-url").value, $("stream-label").value.trim());
$("stream-url").addEventListener("keydown", (e) => { if (e.key === "Enter") $("stream-preview").click(); });
$("stream-recent").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip"); if (!chip) return;
  const s = streamRecent[+chip.dataset.i]; if (!s) return;
  $("stream-url").value = s.url; $("stream-label").value = s.label || "";
  previewStream(s.url, s.label);
});
wireClear("stream-url", "stream-url-clear");
renderStreamRecent();

// ---------- announcements + auto-rotate ----------
function annPayload(a){ return { kind:"text", title:a.title, body:a.body }; }
function renderAnn(){
  const box = $("ann-list");
  if (!announcements.length){ box.innerHTML = `<div class="cam-empty">No announcements yet. Add some above.</div>`; return; }
  box.innerHTML = announcements.map((a, i) =>
    `<div class="row${i===annIndex?" active":""}" data-i="${i}">
       <span class="row-main">${escapeHtml(a.title || a.body || "(empty)")}</span>
       <button class="row-del" data-del="${i}">✕</button>
     </div>`).join("");
}
$("a-add").onclick = () => {
  const title = $("a-title").value.trim(), body = $("a-body").value.trim();
  if (!title && !body) return;
  announcements.push({ id: Date.now(), title, body }); save(ANN_KEY, announcements);
  $("a-title").value = ""; $("a-body").value = ""; autosize($("a-body")); renderAnn();
};
$("a-preview").onclick = () => {
  const title = $("a-title").value.trim(), body = $("a-body").value.trim();
  if (!title && !body) return;
  setPreview({ kind:"text", title, body });
};
$("ann-list").addEventListener("click", (e) => {
  const del = e.target.dataset.del;
  if (del !== undefined){ announcements.splice(+del, 1); save(ANN_KEY, announcements); if (annIndex>=announcements.length) annIndex=0; renderAnn(); return; }
  const item = e.target.closest(".row"); if (!item) return;
  annIndex = +item.dataset.i; setPreview(annPayload(announcements[annIndex])); renderAnn();
});
$("ann-clear").onclick = () => { announcements = []; save(ANN_KEY, announcements); annIndex = 0; renderAnn(); };
function stepAnn(dir){
  if (!announcements.length) return;
  annIndex = (annIndex + dir + announcements.length) % announcements.length;
  go(annPayload(announcements[annIndex])); renderAnn();
}
$("a-prev").onclick = () => stepAnn(-1);
$("a-next").onclick = () => stepAnn(1);

function startRotate(){
  if (!announcements.length) return;
  annIndex = 0; go(annPayload(announcements[0]), true); renderAnn();
  const ms = (+$("rotate-int").value) * 1000;
  rotateTimer = setInterval(() => {
    annIndex = (annIndex + 1) % announcements.length;
    go(annPayload(announcements[annIndex]), true); renderAnn();
  }, ms);
  $("rotate").classList.add("on"); $("rotate").textContent = "■ Stop loop";
}
function stopRotate(){
  if (!rotateTimer) return;
  clearInterval(rotateTimer); rotateTimer = null;
  $("rotate").classList.remove("on"); $("rotate").textContent = "▶ Auto-loop";
}
$("rotate").onclick = () => (rotateTimer ? stopRotate() : startRotate());

// ---------- sermon: build, save, load, preach ----------
let sermons = [];
let sermon = { id:null, title:"", scripture_ref:"", points:[] };
let pointIndex = -1;                       // -1 = title slide, 0..n = points

function sermMsg(text, err){ const m = $("serm-msg"); m.className = "msg " + (err ? "err" : "ok"); m.textContent = text; }

function renderPoints(){
  const box = $("pt-list");
  if (!sermon.points.length){ box.innerHTML = `<div class="cam-empty">No points yet. Add some above.</div>`; return; }
  box.innerHTML = sermon.points.map((p, i) =>
    `<div class="row">
       <span class="row-num">${i+1}</span>
       <span class="row-main">${escapeHtml(p.text)}</span>
       <button class="row-mv" data-up="${i}" ${i===0?"disabled":""}>↑</button>
       <button class="row-mv" data-dn="${i}" ${i===sermon.points.length-1?"disabled":""}>↓</button>
       <button class="row-del" data-del="${i}">✕</button>
     </div>`).join("");
}
function loadEditor(s){
  sermon = s ? { id:s.id, title:s.title, scripture_ref:s.scripture_ref, points:(s.points||[]).map(p => ({ text:p.text })) }
             : { id:null, title:"", scripture_ref:"", points:[] };
  $("serm-title").value = sermon.title;
  $("serm-ref").value = sermon.scripture_ref;
  pointIndex = -1; $("preach-steps").hidden = true;
  renderPoints();
}
function refreshSermonSelect(){
  $("serm-load").innerHTML = `<option value="">— load saved sermon —</option>` +
    sermons.map(s => `<option value="${s.id}">${escapeHtml(s.title)}</option>`).join("");
}
async function reloadSermons(){
  try { sermons = await listSermons(); refreshSermonSelect(); }
  catch (e){ sermMsg("Can't reach the sermons table — run supabase_schema.sql in Supabase.", true); }
}

$("serm-title").addEventListener("input", e => sermon.title = e.target.value);
$("serm-ref").addEventListener("input",   e => sermon.scripture_ref = e.target.value);
$("pt-add").onclick = () => {
  const t = $("pt-text").value.trim(); if (!t) return;
  sermon.points.push({ text: t }); $("pt-text").value = ""; renderPoints(); $("pt-text").focus();
};
$("pt-text").addEventListener("keydown", e => { if (e.key === "Enter") $("pt-add").click(); });
$("pt-list").addEventListener("click", (e) => {
  const d = e.target.dataset;
  if (d.del !== undefined){ sermon.points.splice(+d.del, 1); renderPoints(); }
  else if (d.up !== undefined){ const i=+d.up; [sermon.points[i-1],sermon.points[i]]=[sermon.points[i],sermon.points[i-1]]; renderPoints(); }
  else if (d.dn !== undefined){ const i=+d.dn; [sermon.points[i+1],sermon.points[i]]=[sermon.points[i],sermon.points[i+1]]; renderPoints(); }
});
$("serm-new").onclick = () => { loadEditor(null); $("serm-load").value = ""; sermMsg("New sermon."); };
$("serm-load").onchange = (e) => {
  const s = sermons.find(x => x.id === e.target.value);
  if (s){ loadEditor(s); sermMsg("Loaded: " + s.title); }
};
$("serm-save").onclick = async () => {
  if (!sermon.title.trim()){ sermMsg("Give the sermon a title first.", true); return; }
  sermMsg("Saving…");
  try {
    const saved = await saveSermon(sermon);
    sermon.id = saved.id;
    await reloadSermons(); $("serm-load").value = saved.id;
    sermMsg("Saved ✓");
  } catch (e){ sermMsg("Save failed — did you run supabase_schema.sql?", true); }
};

function sermonSlide(i){
  if (i < 0) return { kind:"text", tag:"sermon", title: sermon.title || "Sermon", body: sermon.scripture_ref || "" };
  return { kind:"text", tag:"sermon", title: sermon.title || "", body: sermon.points[i].text };
}
function preachStep(dir){
  const max = sermon.points.length - 1;
  pointIndex = Math.max(-1, Math.min(max, pointIndex + dir));
  const slide = sermonSlide(pointIndex);
  if (live && live.tag === "sermon") go(slide); else setPreview(slide);
}
$("serm-preach").onclick = () => {
  if (!sermon.title.trim() && !sermon.points.length){ sermMsg("Nothing to preach yet.", true); return; }
  pointIndex = -1; $("preach-steps").hidden = false;
  setPreview(sermonSlide(-1));
  sermMsg("Preview → Show to go live. Use Prev/Next to walk the points.");
};
$("pt-prev").onclick = () => preachStep(-1);
$("pt-next").onclick = () => preachStep(1);

// ---------- giving / offering ----------
const GIV_KEY = "bethel-giving-meta";     // heading + verse live on this device
let giving = [];                          // accounts from Supabase
let givEditId = null;
let givMeta = load(GIV_KEY, { heading:"Tithes & Offerings", verse:"2 Corinthians 9:7" });

function givMsg(t, err){ const m = $("giv-msg"); m.className = "msg " + (err ? "err" : "ok"); m.textContent = t; }
function renderGiving(){
  const box = $("giv-list");
  if (!giving.length){ box.innerHTML = `<div class="cam-empty">No accounts yet. Add one below.</div>`; return; }
  box.innerHTML = giving.map(a =>
    `<div class="row${givEditId===a.id?" active":""}" data-i="${a.id}">
       <span class="row-lines">
         <span class="row-main">${escapeHtml(a.label ? a.label + " · " : "")}${escapeHtml(a.account_name || "")}</span>
         <span class="row-sub">${escapeHtml(a.bank_name || "")} · ${escapeHtml(a.account_number || "")}</span>
       </span>
       <button class="row-del" data-del="${a.id}">✕</button>
     </div>`).join("");
}
async function reloadGiving(){
  try { giving = await listGiving(); renderGiving(); }
  catch (e){ givMsg("Can't reach giving table — run supabase_schema.sql (re-run is safe).", true); }
}
function givingPayload(){
  return { kind:"giving", heading: $("g-heading").value.trim() || "Tithes & Offerings",
           verse: $("g-verse-in").value.trim(),
           accounts: giving.map(a => ({ label:a.label, bank_name:a.bank_name, account_name:a.account_name, account_number:a.account_number })) };
}
function saveGivMeta(){ givMeta = { heading:$("g-heading").value, verse:$("g-verse-in").value }; save(GIV_KEY, givMeta); }
$("g-heading").value = givMeta.heading; $("g-verse-in").value = givMeta.verse;
$("g-heading").addEventListener("input", saveGivMeta);
$("g-verse-in").addEventListener("input", saveGivMeta);

$("gv-add").onclick = async () => {
  const a = { id:givEditId, label:$("gv-label").value.trim(), bank_name:$("gv-bank").value.trim(),
              account_name:$("gv-name").value.trim(), account_number:$("gv-number").value.trim() };
  if (!a.account_name && !a.account_number){ givMsg("Enter at least an account name or number.", true); return; }
  givMsg("Saving…");
  try {
    await saveGiving(a);
    givEditId = null; $("gv-add").textContent = "＋ Add account";
    ["gv-label","gv-bank","gv-name","gv-number"].forEach(id => $(id).value = "");
    await reloadGiving(); givMsg("Saved ✓");
  } catch (e){ givMsg("Save failed — did you run supabase_schema.sql?", true); }
};
document.querySelector(".giv-form").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.tagName === "INPUT"){ e.preventDefault(); $("gv-add").click(); }
});
$("giv-list").addEventListener("click", async (e) => {
  const del = e.target.dataset.del;
  if (del !== undefined){ try { await deleteGiving(del); await reloadGiving(); } catch(_){} return; }
  const item = e.target.closest(".row"); if (!item) return;
  const a = giving.find(x => x.id === item.dataset.i); if (!a) return;
  givEditId = a.id;                         // load into form for editing
  $("gv-label").value = a.label || ""; $("gv-bank").value = a.bank_name || "";
  $("gv-name").value = a.account_name || ""; $("gv-number").value = a.account_number || "";
  $("gv-add").textContent = "✓ Save changes"; renderGiving();
});
$("giv-reload").onclick = () => reloadGiving();
$("giv-preview").onclick = () => {
  if (!giving.length){ givMsg("Add an account first.", true); return; }
  setPreview(givingPayload());
};

// ---------- songs: library, editor (line-by-line), present, setlist ----------
let songs = [];
let songEd = { id:null, title:"", artist:"", sections:[] };   // sections: [{label, lines:[]}]
let deck = [], deckIndex = -1;                                 // slides currently being presented
let setlist = [];                                             // [{title, slides:[{label,lines}]}]

function songMsg(t, err){ const m = $("song-msg"); m.className = "msg " + (err ? "err" : "ok"); m.textContent = t; }
const cleanSections = (secs) => secs
  .map(s => ({ label:(s.label||"").trim(), lines:(s.lines||[]).map(l => l).filter(l => l.trim() !== "") }))
  .filter(s => s.lines.length || s.label);

// --- library list ---
function renderLib(){
  const q = ($("song-search").value || "").trim().toLowerCase();
  const list = q ? songs.filter(s => (s.title+" "+(s.artist||"")).toLowerCase().includes(q)) : songs;
  const box = $("song-lib");
  if (!songs.length){ box.innerHTML = `<div class="cam-empty">No songs yet. Build one below and Save.</div>`; return; }
  if (!list.length){ box.innerHTML = `<div class="cam-empty">No match for “${escapeHtml(q)}”.</div>`; return; }
  box.innerHTML = list.map(s =>
    `<div class="row${songEd.id===s.id?" active":""}" data-i="${s.id}">
       <span class="row-main">${escapeHtml(s.title)}${s.artist?` <small>· ${escapeHtml(s.artist)}</small>`:""}</span>
       <button class="row-del" data-del="${s.id}">✕</button>
     </div>`).join("");
}
async function reloadSongs(){
  try { songs = await listSongs(); renderLib(); }
  catch (e){ songMsg("Can't reach songs table — run supabase_schema.sql (safe to re-run).", true); }
}
$("song-search").addEventListener("input", renderLib);
$("song-lib").addEventListener("click", async (e) => {
  const del = e.target.dataset.del;
  if (del !== undefined){ try { await deleteSong(del); if (songEd.id===del) newSong(); await reloadSongs(); } catch(_){} return; }
  const item = e.target.closest(".row"); if (!item) return;
  const s = songs.find(x => x.id === item.dataset.i); if (s) loadSong(s);
});

// --- editor: each section is a label + a line-by-line repeater (add/reorder/remove one lyric line at a time) ---
function renderSections(){
  const box = $("sec-list");
  box.innerHTML = songEd.sections.map((s, i) => `
    <div class="sec-block">
      <div class="sec-top">
        <input class="text-input sec-label" data-i="${i}" value="${escapeHtml(s.label)}" placeholder="Section · Verse 1, Chorus, Bridge…">
        <button class="row-mv" data-secup="${i}" ${i===0?"disabled":""}>↑</button>
        <button class="row-mv" data-secdn="${i}" ${i===songEd.sections.length-1?"disabled":""}>↓</button>
        <button class="row-del" data-secdel="${i}">✕</button>
      </div>
      <div class="line-list">
        ${s.lines.map((l, j) => `
          <div class="line-row">
            <input class="text-input line-in" data-sec="${i}" data-ln="${j}" value="${escapeHtml(l)}">
            <button class="row-mv" data-lnup="${i}:${j}" ${j===0?"disabled":""}>↑</button>
            <button class="row-mv" data-lndn="${i}:${j}" ${j===s.lines.length-1?"disabled":""}>↓</button>
            <button class="row-del" data-lndel="${i}:${j}">✕</button>
          </div>`).join("")}
      </div>
      <div class="line-add">
        <input class="text-input line-new" data-secadd="${i}" enterkeyhint="next" placeholder="Add a lyric line…">
        <button class="btn sm" data-lnadd="${i}">＋</button>
      </div>
    </div>`).join("");
}
function addLine(secI, text){
  const t = (text || "").trim(); if (!t) return;
  songEd.sections[secI].lines.push(t);
  renderSections();
  $("sec-list").querySelector(`.line-new[data-secadd="${secI}"]`)?.focus();
}
function loadSong(s){
  songEd = { id:s.id, title:s.title, artist:s.artist||"", sections:(s.slides||[]).map(x => ({ label:x.label||"", lines:(x.lines||[]).slice() })) };
  $("song-t").value = songEd.title; $("song-a").value = songEd.artist;
  deckIndex = -1; $("song-steps").hidden = true;
  renderSections(); renderLib(); songMsg("Loaded: " + s.title);
}
function newSong(){
  songEd = { id:null, title:"", artist:"", sections:[{ label:"Verse 1", lines:[] }] };
  $("song-t").value = ""; $("song-a").value = "";
  deckIndex = -1; $("song-steps").hidden = true;
  renderSections(); renderLib();
}
$("song-t").addEventListener("input", e => songEd.title = e.target.value);
$("song-a").addEventListener("input", e => songEd.artist = e.target.value);
$("sec-add").onclick = () => { songEd.sections.push({ label:"", lines:[] }); renderSections(); };
$("sec-list").addEventListener("input", (e) => {
  const el = e.target;
  if (el.classList.contains("sec-label")) songEd.sections[+el.dataset.i].label = el.value;
  else if (el.classList.contains("line-in")) songEd.sections[+el.dataset.sec].lines[+el.dataset.ln] = el.value;
});
$("sec-list").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const el = e.target;
  if (el.classList.contains("line-new")){ addLine(+el.dataset.secadd, el.value); }
});
$("sec-list").addEventListener("click", (e) => {
  const d = e.target.dataset;
  if (d.secdel !== undefined){ songEd.sections.splice(+d.secdel,1); renderSections(); }
  else if (d.secup !== undefined){ const i=+d.secup; [songEd.sections[i-1],songEd.sections[i]]=[songEd.sections[i],songEd.sections[i-1]]; renderSections(); }
  else if (d.secdn !== undefined){ const i=+d.secdn; [songEd.sections[i+1],songEd.sections[i]]=[songEd.sections[i],songEd.sections[i+1]]; renderSections(); }
  else if (d.lndel !== undefined){ const [i,j]=d.lndel.split(":").map(Number); songEd.sections[i].lines.splice(j,1); renderSections(); }
  else if (d.lnup   !== undefined){ const [i,j]=d.lnup.split(":").map(Number);  const L=songEd.sections[i].lines; [L[j-1],L[j]]=[L[j],L[j-1]]; renderSections(); }
  else if (d.lndn   !== undefined){ const [i,j]=d.lndn.split(":").map(Number);  const L=songEd.sections[i].lines; [L[j+1],L[j]]=[L[j],L[j+1]]; renderSections(); }
  else if (d.lnadd  !== undefined){ const i=+d.lnadd; addLine(i, $("sec-list").querySelector(`.line-new[data-secadd="${i}"]`).value); }
});
$("song-new").onclick = () => { newSong(); songMsg("New song."); };
$("song-save").onclick = async () => {
  if (!songEd.title.trim()){ songMsg("Give the song a title first.", true); return; }
  songMsg("Saving…");
  try {
    const saved = await saveSong({ id:songEd.id, title:songEd.title, artist:songEd.artist, slides:cleanSections(songEd.sections) });
    songEd.id = saved.id; await reloadSongs(); songMsg("Saved ✓");
  } catch (e){ songMsg("Save failed — did you run supabase_schema.sql?", true); }
};

// --- present (deck stepping, shared by song + setlist) ---
function deckFromSections(title, secs){
  return cleanSections(secs).map(s => ({ kind:"song", title, label:s.label, lines:s.lines }));
}
function startDeck(d){
  deck = d;
  if (!deck.length){ songMsg("Nothing to present — add some lyrics first.", true); return; }
  deckIndex = 0; $("song-steps").hidden = false;
  setPreview(deck[0]); songMsg("Preview → Show to go live. Next/Prev walks the slides.");
}
function stepDeck(dir){
  if (!deck.length) return;
  deckIndex = Math.max(0, Math.min(deck.length - 1, deckIndex + dir));
  const slide = deck[deckIndex];
  if (live && live.kind === "song") go(slide); else setPreview(slide);
}
$("song-present").onclick = () => startDeck(deckFromSections(songEd.title || "Song", songEd.sections));
$("song-prev").onclick = () => stepDeck(-1);
$("song-next").onclick = () => stepDeck(1);

// --- setlist ---
function renderSet(){
  const box = $("set-list");
  if (!setlist.length){ box.innerHTML = `<div class="cam-empty">Empty. “Add current” to queue songs for worship.</div>`; return; }
  box.innerHTML = setlist.map((s, i) =>
    `<div class="row"><span class="row-num">${i+1}</span><span class="row-main">${escapeHtml(s.title)}</span>
       <button class="row-del" data-del="${i}">✕</button></div>`).join("");
}
$("set-add").onclick = () => {
  const secs = cleanSections(songEd.sections);
  if (!songEd.title.trim() && !secs.length){ songMsg("Load or build a song first.", true); return; }
  setlist.push({ title: songEd.title || "Song", slides: secs }); renderSet();
};
$("set-list").addEventListener("click", (e) => {
  const del = e.target.dataset.del; if (del === undefined) return;
  setlist.splice(+del, 1); renderSet();
});
$("set-clear").onclick = () => { setlist = []; renderSet(); };
$("set-present").onclick = () => {
  const d = setlist.flatMap(s => s.slides.map(sec => ({ kind:"song", title:s.title, label:sec.label, lines:sec.lines })));
  startDeck(d);
};

// ---------- countdown / timer + lower third ----------
let lower = null;
const tmMsg = (t, err) => { const m = $("tm-msg-c"); m.className = "msg " + (err ? "err" : "ok"); m.textContent = t; };
function timerPayload(target){
  return { kind:"timer", mode:"countdown", target, total:Math.max(1, target - Date.now()), title:$("tm-in-title").value.trim(), endText:$("tm-in-end").value.trim() };
}
document.querySelectorAll("#sec-timer [data-min]").forEach(b => b.onclick = () => {
  $("tm-in-min").value = b.dataset.min; $("tm-in-at").value = "";
});
$("tm-preview").onclick = () => {
  const at = $("tm-in-at").value, mins = parseFloat($("tm-in-min").value);
  let target;
  if (at){
    const [h, m] = at.split(":").map(Number); const d = new Date(); d.setHours(h, m, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    target = d.getTime();
  } else if (mins > 0){ target = Date.now() + mins * 60000; }
  else { tmMsg("Pick minutes or a clock time first.", true); return; }
  setPreview(timerPayload(target)); tmMsg("Staged — press Show. It counts to the set time, so waiting to press Show is fine.");
};
$("tm-clock-btn").onclick = () => { setPreview({ kind:"timer", mode:"clock", title:$("tm-in-title").value.trim() }); tmMsg("Clock staged — press Show."); };
function sendLower(on){
  const name = $("lt-name").value.trim(), title = $("lt-title").value.trim();
  if (on && !name && !title){ $("lt-msg").textContent = "Enter a name or title first."; return; }
  lower = on ? { on:true, name, title } : null;
  send("lower", lower || { on:false });
  $("lt-msg").textContent = on ? "Banner is ON screen." : "Banner hidden.";
}
$("lt-show").onclick = () => sendLower(true);
$("lt-hide").onclick = () => sendLower(false);

// ---------- always-listening mic ----------
let lastHeard = { ref:"", at:0 };
const micMsg = (t, err) => { const m = $("mic-msg"); m.className = "msg " + (err ? "err" : "ok"); m.textContent = t; };
const micLog = [];
const KIND_LABEL = { ref:"Reference", verse:"Verse", next:"Next", prev:"Previous", quote:"Quoted", action:"Action" };
function logHeard(kind, ref, said){
  micLog.unshift({ kind, ref, said:said.trim().slice(-70), at:new Date() });
  if (micLog.length > 8) micLog.pop();
  $("mic-log").innerHTML = micLog.map(e =>
    `<div class="mic-row"><span class="mic-kind k-${e.kind}">${KIND_LABEL[e.kind]}</span>` +
    (e.kind === "action" ? `<b>${escapeHtml(e.ref)}</b>` : `<span class="chip" data-r="${escapeHtml(e.ref)}">${escapeHtml(e.ref)}</span>`) +
    `<span class="mic-said">“${escapeHtml(e.said)}”</span></div>`).join("");
}
$("mic-log").addEventListener("click", (e) => { const r = e.target.dataset.r; if (r) previewRef(r); });
let lastAct = { type:"", at:0 };
function doAction(a, said){
  if (a.type === lastAct.type && Date.now() - lastAct.at < 4000) return true;
  let label = "";
  if (a.type === "show"){
    if (!preview){ micMsg("Heard “show it” but nothing is staged.", true); return true; }
    label = "Showed " + payloadSummary(preview); go(preview);
  } else if (a.type === "blank"){ label = "Cleared the screen"; go({ kind:"blank" }); }
  else if (a.type === "countdown"){
    const mins = a.mins || parseFloat($("tm-in-min").value) || 10;
    $("tm-in-min").value = mins; $("tm-in-at").value = "";
    go(timerPayload(Date.now() + mins * 60000)); label = `Started ${mins} min countdown`;
  } else if (a.type === "clock"){ go({ kind:"timer", mode:"clock", title:$("tm-in-title").value.trim() }); label = "Showing the clock"; }
  else if (a.type === "banner-on"){
    if (!$("lt-name").value.trim()){ micMsg("Heard “show banner” but the name box is empty.", true); return true; }
    sendLower(true); label = "Banner on: " + $("lt-name").value.trim();
  } else if (a.type === "banner-off"){ sendLower(false); label = "Banner hidden"; }
  else if (a.type === "stop"){ logHeard("action", "Stopped listening", said); mic.stop(); return true; }
  else return false;
  lastAct = { type:a.type, at:Date.now() };
  logHeard("action", label, said); micMsg(label);
  return true;
}
function micPresent(r, kind, said, sure = true){
  if (r.ref === lastHeard.ref && Date.now() - lastHeard.at < 20000) return;
  if (live && live.kind === "scripture" && live.ref === r.ref) return;
  lastHeard = { ref:r.ref, at:Date.now(), book:r.book, chapter:r.chapter, v1:r.v1, v2:r.v2 };
  const p = { kind:"scripture", translation:trans(), ref:r.ref, book:r.book, chapter:r.chapter, v1:r.v1, v2:r.v2 };
  pushRecent(r.ref); $("ref").value = r.ref;
  logHeard(kind, r.ref, said);
  if ($("mic-auto").checked && sure){ go(p); micMsg("Heard & showed: " + r.ref); }
  else { setPreview(p); micMsg("Heard: " + r.ref + (kind === "quote" ? " (matched the words)" : "") + " — press Show."); }
}
const micRank = (t) => {
  const tr = trans();
  const f = findReference(t, listBooks(tr).map(b => b.name));
  if (f){ const r = lookup(`${f.book} ${f.chapter}${f.v1 ? ":" + (f.v1 + (f.v2 && f.v2 !== f.v1 ? "-" + f.v2 : "")) : ""}`, tr); return r.ok ? 10 : 4; }
  if (findCommand(t)) return 8;
  if ($("mic-act").checked && findAction(t)) return 8;
  if (findVerseOnly(t)) return 5;
  return 0;
};
const mic = speechSupported() ? createListener({
  lang: "en-NG",
  getLang: () => { const el = $("mic-lang"); return el ? el.value : "en-NG"; },
  rank: micRank,
  onInterim: (t) => micMsg("Hearing: " + t.slice(-80)),
  onFinal: (t) => {
    const tr = trans();
    const range = (a, b) => a + (b && b !== a ? "-" + b : "");
    const base = [live, preview].find(p => p && p.kind === "scripture") || (lastHeard.book ? lastHeard : null);

    const f = findReference(t, listBooks(tr).map(b => b.name));
    if (f){
      const r = lookup(`${f.book} ${f.chapter}${f.v1 ? ":" + range(f.v1, f.v2) : ""}`, tr);
      if (!r.ok){ micMsg("Heard “" + t.slice(-60) + "” but that verse doesn't exist.", true); return; }
      micPresent(r, "ref", t); return;
    }
    const cmd = findCommand(t);
    if (cmd && base){
      const r = step(base.book, base.chapter, cmd === "next" ? (base.v2 || base.v1) : base.v1, cmd === "next" ? 1 : -1, tr);
      if (r.ok){ micPresent(r, cmd === "next" ? "next" : "prev", t); return; }
    }
    const act = $("mic-act").checked ? findAction(t) : null;
    if (act && doAction(act, t)) return;
    const vo = findVerseOnly(t);
    if (vo && base){
      const r = lookup(`${base.book} ${base.chapter}:${range(vo.v1, vo.v2)}`, tr);
      if (r.ok){ micPresent(r, "verse", t); return; }
    }
    const q = matchQuote(t, tr);
    if (q){
      const r = lookup(`${q.book} ${q.chapter}:${q.v}`, tr);
      if (r.ok){ micPresent(r, "quote", t, q.sure); return; }
    }
    micMsg("Heard: " + t.slice(-80));
  },
  onState: (s) => {
    $("mic-btn").classList.toggle("gold", s === "on");
    $("mic-btn").textContent = s === "on" ? "🎙 Listening… (tap to stop)" : "🎙 Listen for verses";
    if (s === "denied") micMsg("Mic blocked — allow microphone for this site in the browser.", true);
    if (s === "error") micMsg("Speech recognition keeps failing. Check your internet and tap Listen again.", true);
  },
}) : null;
try { const ml = $("mic-lang"); if (ml){ ml.value = localStorage.getItem("bl-mic-lang") || "en-NG"; ml.onchange = () => { try { localStorage.setItem("bl-mic-lang", ml.value); } catch (_) {} if (mic && mic.on){ mic.stop(); setTimeout(() => mic.start(), 300); } }; } } catch (_) {}
$("mic-btn").onclick = () => {
  if (!mic){ micMsg("This browser can't do voice. Use Chrome on Android or desktop.", true); return; }
  if (mic.on) mic.stop(); else { micMsg("Listening…"); mic.start(); setTimeout(() => prepareQuotes(trans()), 50); }
};

// ---------- blank ----------
$("blank").onclick = () => go({ kind:"blank" });

// ---------- boot ----------
loadBible("KJV").then(() => {
  $("ref-msg").className = "msg ok"; $("ref-msg").textContent = "Bible loaded — ready.";
  renderMonitor(); renderPreview(); renderAnn(); renderPoints();
});
$("trans").innerHTML = TRANSLATIONS.map(t => `<option value="${t.code}">${t.code} — ${t.name}</option>`).join("");
$("trans").addEventListener("change", async () => {
  const tr = trans(), msg = $("ref-msg");
  msg.className = "msg ok"; msg.textContent = "Loading " + tr + "…";
  try { await loadBible(tr); } catch (_) { msg.className = "msg err"; msg.textContent = "Couldn't load " + tr + " — check your internet."; $("trans").value = "KJV"; return; }
  msg.textContent = tr + " ready.";
  if (scriptureMode === "pick") renderPick();
  const cur = preview && preview.kind === "scripture" ? preview : null;
  if (cur){ const r = lookup(cur.ref, tr); if (r.ok) setPreview({ ...cur, translation:tr, ref:r.ref, v1:r.v1, v2:r.v2 }); }
});
reloadSermons();
reloadGiving();
reloadSongs();
newSong();
renderSet();
