// gate.js — access-code lock for the controller. Only the hash is stored here; the code is remembered per device.
const HASH = "7d522ae4680faecad3f50b3c86bfcb8f8510ffd96decd8ff00eb4486fa8358b8";
const KEY = "wlbc-access";

async function sha(text){
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const get = () => { try { return localStorage.getItem(KEY); } catch (_) { return null; } };
const put = (v) => { try { localStorage.setItem(KEY, v); } catch (_) {} };

function ask(){
  return new Promise((resolve) => {
    const o = document.createElement("div");
    o.style.cssText = "position:fixed;inset:0;z-index:999;display:grid;place-items:center;padding:20px;background:radial-gradient(circle at 50% 30%,#2a220d,#0b0b0e 70%);font-family:Inter,system-ui,sans-serif;";
    o.innerHTML = `<form style="width:min(360px,100%);padding:26px;border-radius:26px;background:rgba(20,20,26,.85);border:1px solid rgba(212,175,55,.3);box-shadow:0 20px 60px rgba(0,0,0,.6);text-align:center;color:#f4ecd8">
      <div style="font-family:'EB Garamond',Georgia,serif;font-size:1.7rem;color:#e6c35c">Bethel Live</div>
      <div style="opacity:.6;font-size:.82rem;margin:4px 0 18px">Media team access</div>
      <input id="gate-in" type="password" inputmode="text" autocapitalize="off" autocomplete="off" placeholder="Access code" style="width:100%;box-sizing:border-box;padding:14px 16px;border-radius:16px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#fff;font-size:1.05rem;text-align:center;outline:none">
      <div id="gate-err" style="min-height:20px;margin:10px 0 4px;color:#ff8a8a;font-size:.82rem"></div>
      <button type="submit" style="width:100%;padding:14px;border:0;border-radius:16px;font-weight:700;font-size:1rem;color:#1a1405;background:linear-gradient(180deg,#f0d278,#d4af37);cursor:pointer">Unlock</button>
    </form>`;
    document.body.appendChild(o);
    const input = o.querySelector("#gate-in"), err = o.querySelector("#gate-err");
    input.focus();
    o.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const h = await sha(input.value.trim().toLowerCase());
      if (h === HASH){ put(h); o.remove(); resolve(); }
      else { err.textContent = "That code isn't right."; input.value = ""; input.focus(); }
    });
  });
}

if (get() !== HASH) await ask();
