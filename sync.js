// sync.js — the pipe between all pages, over Supabase Realtime broadcast.
// Signaling + control messages ride this channel (tiny). Video does NOT.
//
// We register an explicit listener per event BEFORE subscribing (Supabase
// requires listeners to exist before .subscribe(), and its "*" wildcard is
// unreliable across versions — so we list the app's events explicitly).

import { supabase } from "./db.js";
import { CHANNEL } from "./config.js";

const KNOWN_EVENTS = [
  "show", "sync", "cameras", "rename",
  "src-online", "src-offline",
  "rtc-request", "rtc-offer", "rtc-answer", "rtc-ice",
  "lower",
];

let channel;
const handlers = {};

export function connect(onStatus) {
  channel = supabase.channel(CHANNEL, { config: { broadcast: { self: false } } });
  for (const ev of KNOWN_EVENTS) {
    channel.on("broadcast", { event: ev }, ({ payload }) => {
      (handlers[ev] || []).forEach((f) => f(payload));
    });
  }
  channel.subscribe((status) => onStatus && onStatus(status)); // 'SUBSCRIBED' = live
  return channel;
}

export function send(event, payload = {}) {
  channel?.send({ type: "broadcast", event, payload });
}

export function on(event, fn) {
  (handlers[event] ||= []).push(fn);
}
