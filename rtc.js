// rtc.js — WebRTC engine shared by all pages.
// Signaling rides the Supabase broadcast channel (tiny messages); the actual
// video streams peer-to-peer between devices, NOT through Supabase.
//
// Includes a free public TURN relay as fallback — plain STUN often fails on
// mobile-network NAT (CGNAT) and on WiFi routers with client isolation, both
// common on Nigerian networks. TURN routes the video through a relay server
// instead of requiring a direct device-to-device path, which fixes both cases.
//
// Also includes automatic retry + connection status, since a lost signaling
// message (rare but possible over a websocket) would otherwise leave a
// viewer stuck on a blank screen with no recovery.

import { send, on } from "./sync.js";
import { ICE_SERVERS } from "./config.js";

export const peerId = Math.random().toString(36).slice(2, 10);

const ICE = { iceServers: ICE_SERVERS };
const TURN_CONFIGURED = ICE_SERVERS.some(s =>
  [].concat(s.urls || []).some(u => String(u).startsWith("turn")));

// what kinds of network paths THIS device has managed to gather, cumulatively:
// 'host' (local network), 'srflx' (via STUN), 'relay' (via TURN)
export const gathered = new Set();
export function iceReport(){
  return {
    host: gathered.has("host"),
    srflx: gathered.has("srflx"),
    relay: gathered.has("relay"),
    turnConfigured: TURN_CONFIGURED,
  };
}
function noteCand(c){ if (c && c.type) gathered.add(c.type); }

let provideStream = null;
export function setStreamProvider(fn){ provideStream = fn; }

const serving  = {};   // sid -> RTCPeerConnection   (we are source)
const watching = {};   // sid -> { pc, cb, statusCb, connected, attempts, retryTimer }
const pending  = {};   // sid -> [candidate]         (ICE that arrived early)

function queueIce(sid, pc, cand){
  if (pc && pc.remoteDescription && pc.remoteDescription.type) pc.addIceCandidate(cand).catch(() => {});
  else (pending[sid] ||= []).push(cand);
}
function flushIce(sid, pc){
  (pending[sid] || []).forEach(c => pc.addIceCandidate(c).catch(() => {}));
  delete pending[sid];
}

const connectedServing = new Set();   // sids that reached a REAL connected state (source side)

// ---- source side (answers requests for our stream) ----
on("rtc-request", async (m) => {
  if (m.to !== peerId || !provideStream) return;
  let stream = null;
  try { stream = await provideStream(m); } catch (_) {}
  if (!stream) return;
  serving[m.sid]?.close?.();
  delete pending[m.sid];
  connectedServing.delete(m.sid);
  const pc = serving[m.sid] = new RTCPeerConnection(ICE);
  stream.getTracks().forEach(t => pc.addTrack(t, stream));
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    noteCand(e.candidate);
    send("rtc-ice", { to:m.from, from:peerId, sid:m.sid, candidate:e.candidate });
  };
  const check = () => {
    const s = pc.connectionState || pc.iceConnectionState;
    if (s === "connected" || s === "completed") connectedServing.add(m.sid);
    else if (s === "disconnected"){
      connectedServing.delete(m.sid);       // transient — ICE often recovers; keep the pc alive
    }
    else if (s === "failed" || s === "closed"){
      connectedServing.delete(m.sid);
      stream.getTracks().forEach(t => t.stop());
      if (serving[m.sid] === pc) delete serving[m.sid];
    }
  };
  pc.onconnectionstatechange = check;
  pc.oniceconnectionstatechange = check;
  await pc.setLocalDescription(await pc.createOffer());
  send("rtc-offer", { to:m.from, from:peerId, sid:m.sid, sdp: pc.localDescription });
});
on("rtc-answer", async (m) => {
  if (m.to !== peerId) return;
  const pc = serving[m.sid]; if (!pc) return;
  await pc.setRemoteDescription(m.sdp).catch(() => {});
  flushIce(m.sid, pc);
});

// ---- viewer side ----
on("rtc-offer", async (m) => {
  if (m.to !== peerId) return;
  const w = watching[m.sid]; if (!w) return;
  w.pc?.close?.();
  delete pending[m.sid];
  w.pendingStream = null;
  const pc = w.pc = new RTCPeerConnection(ICE);
  w.pcCreatedAt = Date.now();
  // Track existing is NOT proof of a working connection — some networks let a
  // track attach while real media never flows. Only trust the connection once
  // ICE genuinely reaches 'connected' below; that's what
  // flips status to 'live' and stops retries. The track is still attached
  // immediately so video is ready to render the moment frames do arrive.
  pc.ontrack = (e) => { w.pendingStream = e.streams[0]; };
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    noteCand(e.candidate);
    send("rtc-ice", { to:m.from, from:peerId, sid:m.sid, candidate:e.candidate });
    const t = e.candidate.type;
    if (t){ w.candTypes.add(t); if (t === "relay") w.everRelay = true; }
  };
  const markLive = () => {
    if (w.connected || !w.pendingStream) return;
    w.connected = true;
    w.statusCb?.("live");
    w.cb(w.pendingStream);
  };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === "connected") markLive();
    else if (s === "failed" || s === "closed"){
      if (!watching[m.sid]) return;
      w.connected = false;
      w.statusCb?.("failed");             // the periodic checkAndRetry will recover it
    }
    // 'disconnected' is transient — ICE frequently recovers on its own; don't tear down
  };
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") markLive();
  };
  await pc.setRemoteDescription(m.sdp);
  flushIce(m.sid, pc);
  await pc.setLocalDescription(await pc.createAnswer());
  send("rtc-answer", { to:m.from, from:peerId, sid:m.sid, sdp: pc.localDescription });
});

on("rtc-ice", (m) => {
  if (m.to !== peerId) return;
  const pc = serving[m.sid] || watching[m.sid]?.pc;
  queueIce(m.sid, pc, m.candidate);
});

// ---- retry: only resets a stuck/failed attempt, never a healthy in-progress one ----
function checkAndRetry(sid){
  const w = watching[sid]; if (!w || w.connected) return;
  const now = Date.now();
  const noOfferYet = !w.pc && (now - w.lastRequestAt > 4000);
  const state = w.pc && (w.pc.connectionState || w.pc.iceConnectionState);
  const pcBad = state === "failed" || state === "closed";
  const stuckTooLong = w.pc && w.pcCreatedAt && (now - w.pcCreatedAt > 12000);

  if (noOfferYet || pcBad || stuckTooLong){
    w.pc?.close?.(); w.pc = null; w.pcCreatedAt = null; w.pendingStream = null;
    delete pending[sid];
    w.attempts++;

    if (w.attempts >= 5){
      // stop hammering; give a definitive, actionable diagnosis and slow way down
      const r = iceReport();
      let diag;
      if (!r.turnConfigured)
        diag = "No TURN relay is configured — devices on mobile data or isolated WiFi cannot connect without one. Add free TURN servers in config.js (see README).";
      else if (w.everRelay)
        diag = "Reached the relay server but the link keeps dropping — may be a weak connection on one side.";
      else
        diag = "Could not reach the TURN relay — check the credentials in config.js and that both devices have real internet access.";
      w.statusCb?.("failed", diag);
      if (!w.slowMode){
        w.slowMode = true;
        clearInterval(w.retryTimer);
        w.retryTimer = setInterval(() => checkAndRetry(sid), 20000);  // keep trying quietly
      }
    } else {
      w.statusCb?.(w.attempts === 1 ? "connecting" : "retrying");
    }
    w.candTypes = new Set();   // per-attempt; everRelay stays cumulative across attempts
    send("rtc-request", { to: w.sourceId, from: peerId, sid, ...w.opts });
    w.lastRequestAt = now;
  }
}

// watch(sourceId, opts, onStream, onStatus?) -> sid
// onStatus receives (status, diag?): status = 'connecting'|'live'|'retrying'|'failed'
export function watch(sourceId, opts, cb, statusCb){
  const sid = Math.random().toString(36).slice(2, 10);
  watching[sid] = {
    pc:null, cb, statusCb, sourceId, opts,
    connected:false, attempts:0, lastRequestAt: Date.now(), pcCreatedAt:null,
    candTypes: new Set(), everRelay:false, slowMode:false,
    retryTimer: setInterval(() => checkAndRetry(sid), 3000),
  };
  send("rtc-request", { to: sourceId, from: peerId, sid, ...opts });
  statusCb?.("connecting");
  return sid;
}
export function unwatch(sid){
  clearInterval(watching[sid]?.retryTimer);
  watching[sid]?.pc?.close?.();
  delete watching[sid]; delete pending[sid];
}

// how many viewers this source is genuinely connected to (diagnostic, for camera.html)
export function servingCount(){ return connectedServing.size; }
