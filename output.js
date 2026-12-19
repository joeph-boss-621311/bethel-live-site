import { loadBible, resolve, TRANSLATIONS } from "./bible.js";
import { connect, send, on } from "./sync.js";
import { peerId, setStreamProvider, watch, unwatch } from "./rtc.js";
import { unmutedUrl } from "./stream.js";

const TRANSLATION_NAME = Object.fromEntries(TRANSLATIONS.map(t => [t.code, t.name]));
const NAMES_KEY = "bethel-camera-names";   // deviceId -> friendly name, saved on THIS pc

const layers = {
  scripture: document.getElementById("scripture"),
  textslide: document.getElementById("textslide"),
  giving:    document.getElementById("giving"),
  song:      document.getElementById("song"),
  video:     document.getElementById("video"),
  stream:    document.getElementById("stream"),
  timer:     document.getElementById("timer"),
};
const scrim  = document.getElementById("scrim");
const dot    = document.getElementById("dot");
const enable = document.getElementById("enable");

function switchTo(name){
  scrim.classList.toggle("on", name === "scripture" || name === "textslide" || name === "giving" || name === "song" || name === "timer");
  if (name !== "timer") stopTimer();
  for (const [k, el] of Object.entries(layers)) el.classList.toggle("on", k === name);
  if (name !== "video") stopVideo();       // 'blank' => background shows
  if (name !== "stream") stopStream();
}

// ---------- renderers ----------
let wi = 0;
function wordsHtml(t){
  return escapeHtml(t).split(/\s+/).filter(Boolean).map(w => `<span class="w" style="--i:${wi++}">${w}</span>`).join(" ");
}
async function renderScripture(p){
  wi = 0;
  const tr = p.translation || "KJV";
  try { await loadBible(tr); } catch (_) { return; }
  const r = resolve({ book:p.book, chapter:p.chapter, v1:p.v1, v2:p.v2 }, tr);
  if (!r.ok) return;
  document.getElementById("s-ref").textContent = r.ref;
  document.getElementById("s-verse").innerHTML = r.verses
    .map(v => `<span class="vn">${v.n}</span>${wordsHtml(v.text)}`).join(" ");
  document.getElementById("s-trans").textContent =
    TRANSLATION_NAME[p.translation] || p.translation || "";
  switchTo("scripture");
  fitText(document.getElementById("s-verse"), document.querySelector("#scripture .wrap"));
}
function renderText(p){
  document.getElementById("t-title").textContent = p.title || "";
  document.getElementById("t-body").textContent  = p.body  || "";
  switchTo("textslide");
}
function renderGiving(p){
  document.getElementById("g-head").textContent = p.heading || "Tithes & Offerings";
  document.getElementById("g-accounts").innerHTML = (p.accounts || []).map((a, i) => `
    <div class="g-acct" style="--i:${i}">
      ${a.label ? `<div class="g-label">${escapeHtml(a.label)}</div>` : ""}
      <div class="g-name">${escapeHtml(a.account_name || "")}</div>
      <div class="g-bank">${escapeHtml(a.bank_name || "")}</div>
      <div class="g-num">${escapeHtml(a.account_number || "")}</div>
    </div>`).join("");
  const v = document.getElementById("g-verse");
  v.textContent = p.verse || ""; v.style.display = p.verse ? "" : "none";
  switchTo("giving");
}
function renderSong(p){
  const label = document.getElementById("song-label");
  label.textContent = p.label || ""; label.style.display = p.label ? "" : "none";
  document.getElementById("song-lines").innerHTML =
    (p.lines || []).map((l, i) => `<div class="song-line" style="--i:${i}">${escapeHtml(l)}</div>`).join("");
  const foot = document.getElementById("song-foot");
  foot.textContent = p.title || ""; foot.style.display = p.title ? "" : "none";
  switchTo("song");
  fitText(document.getElementById("song-lines"), document.querySelector("#song .wrap"));
}

// ---------- stream: external broadcast (YouTube / Facebook / HLS) relayed onto the projector ----------
const streamWrap = document.getElementById("stream-wrap");
const soundBtn = document.getElementById("sound");
let currentStream = null;    // the payload currently rendered
let streamMediaEl = null;    // the live <iframe> or <video>
let hlsInstance = null;
let hlsLoader = null;

function loadHlsJs(){
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsLoader) return hlsLoader;
  hlsLoader = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js";
    s.onload = () => resolve(window.Hls);
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return hlsLoader;
}
async function startHls(video, url){
  try {
    const Hls = await loadHlsJs();
    if (Hls && Hls.isSupported()){
      hlsInstance = new Hls();
      hlsInstance.loadSource(url);
      hlsInstance.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")){
      video.src = url;                     // Safari plays HLS natively
    }
    video.play?.().catch(() => {});
  } catch (_) { /* background stays visible if the player never loads */ }
}
function renderStream(p){
  currentStream = p;
  streamWrap.innerHTML = "";
  hlsInstance?.destroy?.(); hlsInstance = null;

  if (p.provider === "hls"){
    const v = document.createElement("video");
    v.autoplay = true; v.muted = true; v.playsInline = true; v.controls = false;
    streamWrap.appendChild(v);
    streamMediaEl = v;
    startHls(v, p.embedUrl);
  } else {
    const f = document.createElement("iframe");
    f.src = p.embedUrl;
    f.allow = "autoplay; encrypted-media; picture-in-picture";
    f.allowFullscreen = true;
    f.referrerPolicy = "strict-origin-when-cross-origin";
    streamWrap.appendChild(f);
    streamMediaEl = f;
  }
  soundBtn.hidden = false;
  soundBtn.classList.remove("on");
  soundBtn.querySelector("span").textContent = "Tap for sound";
  switchTo("stream");
}
function stopStream(){
  hlsInstance?.destroy?.(); hlsInstance = null;
  streamWrap.innerHTML = "";
  streamMediaEl = null;
  currentStream = null;
  soundBtn.hidden = true;
}
soundBtn.onclick = () => {
  if (!currentStream || !streamMediaEl) return;
  if (currentStream.provider === "hls"){
    streamMediaEl.muted = false;
    streamMediaEl.play?.().catch(() => {});
  } else {
    streamMediaEl.src = unmutedUrl(currentStream.embedUrl, currentStream.provider);
  }
  soundBtn.classList.add("on");
  soundBtn.querySelector("span").textContent = "Sound on";
  setTimeout(() => { soundBtn.hidden = true; }, 1500);
};

// ---------- video: local cams, screen share, remote (phone) cameras — 1 to 4 at once ----------
// The branded background IS the placeholder: while a feed is connecting, nothing
// covers the background (no black screen, no "connecting…" text). The background
// only disappears once real video is actually playing. If a feed genuinely fails,
// a small "Can't connect" card appears over the background instead.
let feeds = [];                 // [{ item, tile, stream, sid, live, failed }]
let currentVideoKey = null;     // which exact video source-set is active (avoids needless restarts)
const vGrid = document.getElementById("v-grid");
const videoLayer = document.getElementById("video");
const feedStatus = document.getElementById("feed-status");

function keyOf(item){
  if (item.source === "screen") return "screen";
  if (item.source === "remote") return "remote:" + item.sourceId;
  return "local:" + (item.deviceId || "default");
}
// accepts both the new multi payload ({items:[…]}) and the old single-camera payload
function itemsOf(p){
  if (Array.isArray(p.items) && p.items.length) return p.items;
  return [{ source: p.source || "camera", deviceId: p.deviceId, sourceId: p.sourceId, label: p.label }];
}

function updateFeedUI(){
  const anyLive = feeds.some(f => f.live);
  videoLayer.classList.toggle("has-live", anyLive);   // opaque black only once real video plays

  // discreet operator status (only visible on mouse move / tap — projector stays clean)
  const parts = feeds.map(f =>
    `${f.item.source === "screen" ? "Screen" : (f.item.label || "Camera")}: ${f.live ? "live" : f.failed ? "can't connect" : "connecting…"}`);
  feedStatus.textContent = parts.join("   ·   ");
  feedStatus.classList.toggle("show", feeds.length > 0 && feeds.some(f => !f.live));
}

function makeTile(item, multi){
  const tile = document.createElement("div");
  tile.className = "v-tile connecting";
  tile.innerHTML = `
    <video autoplay playsinline webkit-playsinline muted></video>
    <div class="v-fail">
      <div class="v-fail-icon">▣</div>
      <div class="v-fail-text">Can't connect${item.label ? " — " + escapeHtml(item.label) : ""}</div>
    </div>
    ${multi && item.label && item.source !== "screen" ? `<div class="v-name">${escapeHtml(item.label)}</div>` : ""}
    ${item.source !== "screen" ? `<button class="v-fs" title="Fullscreen this feed">⛶</button>` : ""}`;
  vGrid.appendChild(tile);
  return tile;
}

// ---- per-feed fullscreen: fills the whole screen with ONE feed (solo) ----
// In multiview it doubles as a "solo this camera" button; tap again to return
// to the grid. Entering also takes the browser fullscreen (and exits it again
// only if this button was what turned it on).
let soloEnteredFs = false;
function setSolo(f, on){
  vGrid.classList.toggle("solo", on);
  for (const x of feeds){
    x.tile.classList.toggle("solo", on && x === f);
    const b = x.tile.querySelector(".v-fs");
    if (b) b.textContent = (on && x === f) ? "⤢" : "⛶";
  }
  if (on && !document.fullscreenElement && !document.webkitFullscreenElement){
    soloEnteredFs = true;
    toggleFullscreen();
  } else if (!on && soloEnteredFs){
    soloEnteredFs = false;
    if (document.fullscreenElement || document.webkitFullscreenElement) toggleFullscreen();
  }
  updateFeedUI();
}
function wireTileFs(f){
  const b = f.tile.querySelector(".v-fs");
  if (b) b.onclick = (e) => { e.stopPropagation(); setSolo(f, !f.tile.classList.contains("solo")); };
}
function feedLive(f, mediaStream){
  f.stream = mediaStream; f.live = true; f.failed = false;
  f.tile.classList.remove("connecting", "failed"); f.tile.classList.add("live");
  const v = f.tile.querySelector("video");
  v.muted = true; v.playsInline = true;
  v.srcObject = mediaStream; v.play?.().catch(() => {});
  updateFeedUI();
}
function feedFail(f, diag){
  f.live = false; f.failed = true;
  f.tile.classList.remove("connecting", "live"); f.tile.classList.add("failed");
  if (diag) f.tile.querySelector(".v-fail-text").title = diag;
  if (f.tile.classList.contains("solo")) setSolo(f, false);   // don't stay fullscreen on a dead feed
  updateFeedUI();
}
function feedConnecting(f){
  f.live = false; f.failed = false;
  f.tile.classList.remove("failed", "live"); f.tile.classList.add("connecting");
  updateFeedUI();
}

function startVideo(p){
  stopVideo();
  const items = itemsOf(p).slice(0, 4);
  const isScreen = items.length === 1 && items[0].source === "screen";
  videoLayer.classList.toggle("screen", isScreen);
  vGrid.dataset.count = items.length;

  for (const item of items){
    const f = { item, tile: makeTile(item, items.length > 1), stream: null, sid: null, live: false, failed: false };
    feeds.push(f);
    wireTileFs(f);

    if (item.source === "screen"){
      navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        .then(s => feedLive(f, s))
        .catch(() => showTap(f));
    } else if (item.source === "remote"){
      f.sid = watch(item.sourceId, {}, (s) => feedLive(f, s), (status, diag) => {
        if (status === "live") return;                 // feedLive handles it via the stream callback
        if (status === "failed") feedFail(f, diag);
        else feedConnecting(f);                        // connecting / retrying → background stays visible
      });
    } else {
      navigator.mediaDevices.getUserMedia({
        video: item.deviceId ? { deviceId: { exact: item.deviceId } } : true,
        audio: false,
      }).then(s => feedLive(f, s))
        .catch(err => { console.warn("camera failed", err); feedFail(f); });
    }
  }
  switchTo("video");
  updateFeedUI();
}

function stopVideo(){
  for (const f of feeds){
    if (f.sid) unwatch(f.sid);
    f.stream?.getTracks?.().forEach(t => t.stop());
  }
  feeds = [];
  vGrid.innerHTML = "";
  vGrid.classList.remove("solo");
  soloEnteredFs = false;
  videoLayer.classList.remove("has-live", "screen");
  document.getElementById("tap")?.remove();
  feedStatus.classList.remove("show");
  currentVideoKey = null;      // allow the same source to be re-shown fresh
}
function showTap(f){
  document.getElementById("tap")?.remove();
  const ov = document.createElement("div");
  ov.className = "tap-start"; ov.id = "tap";
  ov.innerHTML = `<b>Tap to start screen share</b>
                  <span>one tap on this screen, then choose the source</span>`;
  ov.onclick = () => {
    navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      .then(s => { feedLive(f, s); ov.remove(); })
      .catch(() => {});
  };
  layers.video.appendChild(ov);
}

// ---------- serve THIS PC's local cameras to control (for real preview) ----------
setStreamProvider(async (m) => {
  if (!m.deviceId) return null;
  // if that camera is already live here, hand out a clone instead of re-opening it
  const f = feeds.find(x => x.stream && x.item.source !== "remote" &&
    x.stream.getVideoTracks?.()[0]?.getSettings?.().deviceId === m.deviceId);
  if (f) return f.stream.clone();
  return navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: m.deviceId } }, audio:false });
});

// ---------- local camera list handshake ----------
function loadNames(){ try { return JSON.parse(localStorage.getItem(NAMES_KEY)) || {}; } catch { return {}; } }
function saveNames(n){ localStorage.setItem(NAMES_KEY, JSON.stringify(n)); }

async function publishCameras(){
  let devices = await navigator.mediaDevices.enumerateDevices();
  let cams = devices.filter(d => d.kind === "videoinput");

  if (cams.length && !cams[0].label){
    enable.classList.add("needed");                // hidden until the operator hovers
    return;
  }
  enable.classList.remove("needed");

  const names = loadNames();
  const list = cams.map((c, i) => ({
    deviceId: c.deviceId,
    label: names[c.deviceId] || c.label || `Camera ${i + 1}`,
  }));
  send("cameras", { list, ownerId: peerId });      // ownerId lets control request previews
}

async function requestPermission(){
  try{
    const s = await navigator.mediaDevices.getUserMedia({ video: true });
    s.getTracks().forEach(t => t.stop());
    await publishCameras();
  }catch(err){ console.warn("permission denied", err); }
}
enable.onclick = requestPermission;
navigator.mediaDevices?.addEventListener?.("devicechange", publishCameras);

// hover-reveal: keep the projector clean
let revealTimer;
function reveal(){
  document.body.classList.add("reveal");
  clearTimeout(revealTimer);
  revealTimer = setTimeout(() => document.body.classList.remove("reveal"), 2500);
}
window.addEventListener("mousemove", reveal);
window.addEventListener("touchstart", reveal, { passive: true });

// ---------- countdown / service timer ----------
let tmTick = null;
function stopTimer(){ clearInterval(tmTick); tmTick = null; }
function fmtClock(ms){
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`;
}
function setClock(clock, str){
  if (clock.dataset.v === str) return;
  const prev = clock.dataset.v || "";
  clock.dataset.v = str;
  clock.innerHTML = [...str].map((ch, i) => {
    const changed = prev.length === str.length && prev[i] !== ch;
    return `<span class="d${changed ? " tick" : ""}${ch === ":" ? " colon" : ""}">${ch}</span>`;
  }).join("");
}
function renderTimer(p){
  const tl = document.getElementById("timer");
  const clock = document.getElementById("tm-clock"), msg = document.getElementById("tm-msg");
  const prog = document.getElementById("tm-prog"), ring = document.getElementById("tm-ring");
  document.getElementById("tm-title").textContent = p.title || "";
  msg.textContent = ""; clock.dataset.v = "";
  tl.classList.remove("final", "done", "isclock");
  stopTimer();
  const C = 2 * Math.PI * 92;
  prog.style.strokeDasharray = C;
  const total = p.total || (p.target - Date.now()) || 1;
  const draw = () => {
    if (p.mode === "clock"){
      tl.classList.add("isclock");
      setClock(clock, new Date().toLocaleTimeString([], { hour:"numeric", minute:"2-digit" }));
      return;
    }
    const left = p.target - Date.now();
    prog.style.strokeDashoffset = C * (1 - Math.max(0, Math.min(1, left / total)));
    if (left <= 0){
      setClock(clock, "00:00");
      tl.classList.remove("final"); tl.classList.add("done");
      msg.textContent = p.endText || "We are starting";
      clearInterval(tmTick); tmTick = null; return;
    }
    tl.classList.toggle("final", left <= 10000);
    setClock(clock, fmtClock(left));
  };
  draw(); if (p.mode === "clock" || p.target > Date.now()) tmTick = setInterval(draw, 250);
  switchTo("timer");
}

// ---------- lower-third banner ----------
function showLower(p){
  const el = document.getElementById("lower");
  if (!p || !p.on){ el.classList.remove("on"); return; }
  document.getElementById("lower-name").textContent = p.name || "";
  document.getElementById("lower-title").textContent = p.title || "";
  el.classList.add("on");
}

// ---------- message handling ----------
function videoKeyFor(p){
  return itemsOf(p).map(keyOf).sort().join("|");
}
function handle(p){
  if (!p || !p.kind) return;
  if (p.kind !== "video") currentVideoKey = null;   // leaving video resets the guard

  if      (p.kind === "scripture") renderScripture(p);
  else if (p.kind === "text")      renderText(p);
  else if (p.kind === "giving")    renderGiving(p);
  else if (p.kind === "song")      renderSong(p);
  else if (p.kind === "video"){
    const key = videoKeyFor(p);
    // identical source set already showing — don't restart it…
    // …unless a feed has failed: re-Showing then forces a fresh attempt.
    if (key === currentVideoKey && feeds.length && !feeds.some(f => f.failed)) return;
    startVideo(p);
    currentVideoKey = key;
  }
  else if (p.kind === "timer")     renderTimer(p);
  else if (p.kind === "stream")    renderStream(p);
  else if (p.kind === "blank")     switchTo("blank");
}

function escapeHtml(s){ return s.replace(/[&<>]/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;" }[c])); }
let lastFit = null;   // re-run on rotate / resize so text refits portrait ⇄ landscape
function fitText(el, box){
  lastFit = [el, box];
  el.style.fontSize = "";
  let size = parseFloat(getComputedStyle(el).fontSize), guard = 40;
  const limit = window.innerHeight * 0.80;
  while (box.scrollHeight > limit && size > 20 && guard-- > 0){ size *= 0.94; el.style.fontSize = size + "px"; }
}
let resizeT;
window.addEventListener("resize", () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { if (lastFit) fitText(lastFit[0], lastFit[1]); }, 150);
});

// ---------- fullscreen toggle: portrait "normal view" ⇄ landscape "full-screen view" ----------
const fsBtn = document.getElementById("fs");
async function toggleFullscreen(){
  if (document.fullscreenElement || document.webkitFullscreenElement){
    (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
  } else {
    const el = document.documentElement;
    try { await (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el); } catch (_) {}
    // on phones, going fullscreen also rotates the view to landscape (like a video player)
    try { await screen.orientation?.lock?.("landscape"); } catch (_) {}
  }
}
fsBtn.onclick = toggleFullscreen;
document.addEventListener("fullscreenchange", () => {
  const on = !!document.fullscreenElement;
  fsBtn.innerHTML = on ? "⤢ <span>Exit fullscreen</span>" : "⛶ <span>Fullscreen</span>";
  if (!on){ try { screen.orientation?.unlock?.(); } catch (_) {} }
  if (lastFit) fitText(lastFit[0], lastFit[1]);
});

// ---------- boot ----------
(async () => {
  await loadBible("KJV");
  on("show", handle);
  on("lower", showLower);
  on("sync",   () => publishCameras());
  on("rename", ({ deviceId, name }) => {
    const names = loadNames(); names[deviceId] = name; saveNames(names); publishCameras();
  });
  connect((status) => {
    const live = status === "SUBSCRIBED";
    dot.classList.toggle("live", live);
    if (live){ publishCameras(); send("sync"); }
  });
})();
