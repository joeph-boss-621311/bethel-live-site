// camera.js — turns THIS device into a camera source for Bethel Live.
// It announces itself on the shared channel and serves its video via WebRTC
// to whoever asks (the output screen, and control for preview).

import { connect, send, on } from "./sync.js";
import { peerId, setStreamProvider, servingCount, iceReport } from "./rtc.js";

const $ = (id) => document.getElementById(id);
let localStream = null;
let heartbeat = null;
let wakeLock = null;

connect((status) => {
  const ok = status === "SUBSCRIBED";
  $("conn").classList.toggle("live", ok);
  $("conn-t").textContent = ok ? "connected" : status.toLowerCase();
});

// list this device's cameras once we have permission (labels need permission)
async function fillPicker(){
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput");
  const pick = $("cam-pick");
  const cur = pick.value;
  pick.innerHTML = `<option value="">Default camera</option>` +
    devs.map((d, i) => `<option value="${d.deviceId}">${d.label || `Camera ${i+1}`}</option>`).join("");
  pick.value = cur;
}

function label(){ return ($("cam-name").value || "Phone camera").trim().slice(0, 30); }

async function goLive(){
  const deviceId = $("cam-pick").value;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment" },
      audio: false,
    });
  } catch (err) {
    $("cam-msg").className = "msg err";
    $("cam-msg").textContent = "Camera access failed — check permission and that the page is on https.";
    return;
  }
  $("self").srcObject = localStream;
  $("self-idle").style.display = "none";
  $("onair").hidden = false;
  $("go").hidden = true; $("stop").hidden = false;
  $("cam-msg").className = "msg ok";
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  $("cam-msg").textContent = "Live as “" + label() + "” — it now appears in the control page. Keep this page open" +
    (isIOS ? " and the screen unlocked — iPhone stops the camera the moment it sleeps or backgrounds." : ".");

  // serve my stream to any viewer that asks (clone so each peer gets its own tracks)
  setStreamProvider(async () => localStream ? localStream.clone() : null);

  // presence heartbeat so control/output know this source exists
  clearInterval(heartbeat);
  send("src-online", { id: peerId, label: label() });
  heartbeat = setInterval(() => send("src-online", { id: peerId, label: label() }), 3000);

  fillPicker();                               // labels now available
  try { wakeLock = await navigator.wakeLock?.request?.("screen"); } catch (_) {}

  $("viewers").hidden = false;
  clearInterval(viewerTimer);
  viewerTimer = setInterval(() => {
    const n = servingCount();
    const r = iceReport();
    const paths = [r.host && "local", r.srflx && "STUN", r.relay && "TURN"].filter(Boolean).join(" · ") || "gathering…";
    const turnNote = r.turnConfigured ? "" : "  ⚠ no TURN configured";
    $("viewers").textContent = (n === 1 ? "1 viewer" : n + " viewers") + "  |  paths: " + paths + turnNote;
    $("viewers").classList.toggle("has", n > 0);
  }, 1500);
}
let viewerTimer = null;

function stopLive(){
  clearInterval(heartbeat); heartbeat = null;
  clearInterval(viewerTimer); viewerTimer = null;
  $("viewers").hidden = true;
  send("src-offline", { id: peerId });
  setStreamProvider(null);
  if (localStream){ localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  $("self").srcObject = null;
  $("self-idle").style.display = "";
  $("onair").hidden = true;
  $("go").hidden = false; $("stop").hidden = true;
  $("cam-msg").className = "msg ok";
  $("cam-msg").textContent = "Stopped. Tap “Join as camera” to go live again.";
  try { wakeLock?.release?.(); } catch (_) {}
}

$("go").onclick = goLive;
$("stop").onclick = stopLive;
window.addEventListener("pagehide", () => { if (localStream) send("src-offline", { id: peerId }); });
fillPicker();
