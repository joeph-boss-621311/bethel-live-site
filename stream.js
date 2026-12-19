// stream.js — turn a pasted URL (YouTube, Facebook, direct HLS, or a plain
// embeddable link) into something the output page can play.
//
// The one that matters most for "relay whatever headquarters is
// broadcasting": a YouTube CHANNEL url (…/channel/UC…) embeds as
// embed/live_stream?channel=UC… — that always shows whatever is currently
// live on that channel, so the operator pastes it once and never has to
// grab a fresh video link before each broadcast. A plain video/live link
// works too, it just has to be re-pasted per broadcast.

const YT_CHANNEL = /youtube\.com\/channel\/(UC[\w-]{10,})/i;
const YT_VIDEO   = /(?:youtube\.com\/(?:watch\?v=|live\/|embed\/)|youtu\.be\/)([\w-]{6,})/i;
const FB         = /(?:facebook\.com|fb\.watch)\//i;
const HLS        = /\.m3u8(\?.*)?$/i;

export function parseStreamSource(raw){
  const url = (raw || "").trim();
  if (!url) return { ok:false, error:"Paste a link first." };

  let m;
  if ((m = url.match(YT_CHANNEL))){
    return { ok:true, provider:"youtube-channel", source:url,
      embedUrl:`https://www.youtube.com/embed/live_stream?channel=${m[1]}&autoplay=1&mute=1&playsinline=1` };
  }
  if ((m = url.match(YT_VIDEO))){
    return { ok:true, provider:"youtube-video", source:url,
      embedUrl:`https://www.youtube.com/embed/${m[1]}?autoplay=1&mute=1&playsinline=1` };
  }
  if (FB.test(url)){
    return { ok:true, provider:"facebook", source:url,
      embedUrl:`https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&autoplay=true&mute=true&show_text=false` };
  }
  if (HLS.test(url)){
    return { ok:true, provider:"hls", source:url, embedUrl:url };
  }
  if (/^https?:\/\//i.test(url)){
    return { ok:true, provider:"generic", source:url, embedUrl:url,
      warning:"Unrecognized link — trying it as a direct embed. Many sites block being framed like this; YouTube/Facebook links work best." };
  }
  return { ok:false, error:"That doesn't look like a link. Paste a full https:// URL." };
}

export function providerLabel(p){
  return {
    "youtube-channel": "YouTube · live channel",
    "youtube-video":   "YouTube",
    facebook:           "Facebook",
    hls:                 "HLS stream",
    generic:             "Embedded link",
  }[p] || p;
}

// reload-on-click is a real user gesture, which is what lets a browser
// allow audio afterwards — so "tap for sound" swaps the iframe src rather
// than trying to script an already-loaded cross-origin frame.
export function unmutedUrl(embedUrl, provider){
  if (provider === "youtube-channel" || provider === "youtube-video")
    return embedUrl.replace("mute=1", "mute=0");
  if (provider === "facebook")
    return embedUrl.replace("mute=true", "mute=false");
  return embedUrl;   // hls / generic: handled by the caller directly
}
