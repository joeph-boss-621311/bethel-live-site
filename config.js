// ─────────────────────────────────────────────────────────────
//  Bethel Live — connection settings
// ─────────────────────────────────────────────────────────────
//  SUPABASE_KEY here is the PUBLISHABLE key — it's meant to be
//  public and safe to ship in frontend code. NEVER put the
//  "secret" key (sb_secret_...) in these files.
//  CHANNEL is any shared word; control + output must match.
// ─────────────────────────────────────────────────────────────

export const SUPABASE_URL = "https://inrmjpttxslshrstykmj.supabase.co";
export const SUPABASE_KEY = "sb_publishable_A_UKiFL3u3PrHfz8aY-yKQ_QZ2NdKiQ";
export const CHANNEL      = "wlbc-bethel-live";

// ─────────────────────────────────────────────────────────────
//  ICE_SERVERS — how devices find a path for camera video.
//  STUN works when devices can reach each other directly.
//  A TURN relay is REQUIRED as fallback for phones on mobile data
//  or WiFi with client isolation (very common).
//
//  GET FREE TURN (5 min, once):
//   1. Sign up free at  https://www.metered.ca/stun-turn
//   2. Dashboard → your app → "ICE servers" — it shows an array
//      in EXACTLY this format.
//   3. Paste those entries below, replacing the placeholder lines.
//  Free plan = 50GB/month relay, more than enough for this use.
// ─────────────────────────────────────────────────────────────
export const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.relay.metered.ca:80" },
  { urls: "turn:global.relay.metered.ca:80",                  username: "b9102e31de1843dbf2d3a179", credential: "9763uMffZXv6dDZx" },
  { urls: "turn:global.relay.metered.ca:80?transport=tcp",     username: "b9102e31de1843dbf2d3a179", credential: "9763uMffZXv6dDZx" },
  { urls: "turn:global.relay.metered.ca:443",                  username: "b9102e31de1843dbf2d3a179", credential: "9763uMffZXv6dDZx" },
  { urls: "turns:global.relay.metered.ca:443?transport=tcp",   username: "b9102e31de1843dbf2d3a179", credential: "9763uMffZXv6dDZx" },
];
