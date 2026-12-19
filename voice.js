// voice.js — always-listening scripture detector (browser speech recognition, no server, no keys).

const ONES = { zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11,
  twelve:12, thirteen:13, fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19 };
const TENS = { twenty:20, thirty:30, forty:40, fifty:50, sixty:60, seventy:70, eighty:80, ninety:90 };
const ORD = { first:1, second:2, third:3 };
const ALIASES = { psalms:"Psalms", psalm:"Psalms", "song of songs":"Song of Solomon", "songs of solomon":"Song of Solomon",
  revelations:"Revelation" };

// Words the recogniser often gets wrong for scripture (accents, homophones). Whole-word, case-insensitive.
const FIX = [
  [/\b(?:mathew|matthews|mathews|matheo)\b/g, "matthew"], [/\b(?:marc|marcus)\b/g, "mark"], [/\b(?:luk|lucas|lucky)\b/g, "luke"],
  [/\b(?:jon|joan|jone|jhon)\b/g, "john"], [/\b(?:romance|roman|romas)\b/g, "romans"],
  [/\b(?:corinthian|corinthian's|corintians|corinthians's|colinthians|corinth ians|corinthia ns|currents ians)\b/g, "corinthians"],
  [/\b(?:galatian|gallatians|galations|galatians's|galacians|calatians)\b/g, "galatians"],
  [/\b(?:ephesian|ephesians's|efesians|ephesus|ephesions|ephysians)\b/g, "ephesians"],
  [/\b(?:philippian|philipians|philippines|filipians|phillipians|philippians's|philipines)\b/g, "philippians"],
  [/\b(?:colossian|colosians|colossus|colosions|colossions)\b/g, "colossians"],
  [/\b(?:thessalonian|thesalonians|tesalonians|thessolonians|thessalonia ns|thessalonicans)\b/g, "thessalonians"],
  [/\b(?:timoty|timothee|tim othy|timmothy)\b/g, "timothy"], [/\b(?:filemon|philemons|philemon's)\b/g, "philemon"],
  [/\b(?:hebrew|hebrews's|ebrews)\b/g, "hebrews"], [/\b(?:jame|jaymes|jams)\b/g, "james"], [/\b(?:pita|peters|peta)\b/g, "peter"],
  [/\b(?:revelations|revelashun|revalation|revelation's|revelatio)\b/g, "revelation"],
  [/\b(?:genesys|jenesis|genesis's|genisis|genesus)\b/g, "genesis"], [/\b(?:exodos|exodus's|exudus)\b/g, "exodus"],
  [/\b(?:levitical|levitikus|leviticuss|leviticus's)\b/g, "leviticus"], [/\b(?:number)\b(?=\s+(?:\d|chapter))/g, "numbers"],
  [/\b(?:deuteronomi|duteronomy|dutoronomy|deuteronomy's|deuteronomee|deuteronamy)\b/g, "deuteronomy"],
  [/\b(?:joshuah|joshuas|joshwa)\b/g, "joshua"], [/\b(?:judge)\b(?=\s+(?:\d|chapter))/g, "judges"], [/\b(?:root|ruthe)\b(?=\s+(?:\d|chapter))/g, "ruth"],
  [/\b(?:samual|samuell|samwell|samuels)\b/g, "samuel"], [/\b(?:king)\b(?=\s+(?:\d|chapter))/g, "kings"], [/\b(?:chronicle|cronicles|chronicals)\b/g, "chronicles"],
  [/\b(?:ezera|ezzra)\b/g, "ezra"], [/\b(?:nehemia|neemiah|nehemaiah|nehemier)\b/g, "nehemiah"], [/\b(?:ester|estar)\b/g, "esther"],
  [/\b(?:jobe|joab|jub)\b/g, "job"], [/\b(?:salm|psalm's|psalam|palms|sam)\b(?=\s+\d)/g, "psalms"], [/\b(?:proverb|provebs|proverbes)\b/g, "proverbs"],
  [/\b(?:eclesiastes|ecclesiasties|ecclesiastics|ecclesiastic)\b/g, "ecclesiastes"],
  [/\b(?:isaih|aisaiah|isiah|isaya|isaiha|isaiah's|isaac)\b(?=\s+\d)/g, "isaiah"], [/\b(?:jeremia|jeremiahs|jeramiah|jeremy)\b/g, "jeremiah"],
  [/\b(?:lamentation)\b/g, "lamentations"], [/\b(?:ezequiel|ezikiel|ezekial|ezeekiel)\b/g, "ezekiel"], [/\b(?:daniels|danial)\b/g, "daniel"],
  [/\b(?:hosia|hoshea|hozea)\b/g, "hosea"], [/\b(?:jowel|joelle)\b/g, "joel"], [/\b(?:obadia|obediah|abadiah)\b/g, "obadiah"],
  [/\b(?:jona|jonas)\b/g, "jonah"], [/\b(?:mica|maika|micha)\b/g, "micah"], [/\b(?:nahoum|naum)\b/g, "nahum"],
  [/\b(?:habakuk|habbakuk|habbakkuk|habacuc)\b/g, "habakkuk"], [/\b(?:zefaniah|zephania|zepheniah)\b/g, "zephaniah"],
  [/\b(?:hagai|haggi|hagay)\b/g, "haggai"], [/\b(?:zachariah|zakaria|zecharia|zachariah's|zekariah)\b/g, "zechariah"], [/\b(?:malaki|malachai|malakai)\b/g, "malachi"],
  [/\b(?:axe|acts's|act)\b(?=\s+\d)/g, "acts"],
  [/\b(?:versus|vs|vers|verse's)\b/g, "verse"], [/\b(?:chapters|chapta|chapa)\b/g, "chapter"], [/\bcolon\b/g, ":"],
  [/\b1st\b/g, "first"], [/\b2nd\b/g, "second"], [/\b3rd\b/g, "third"],
];
function fixHeard(t){ for (const [re, to] of FIX) t = t.replace(re, to); return t; }
// number homophones, only next to a number (so ordinary words like "for" and "to" stay as they are)
function fixNumbers(w){
  const isNum = (x) => x !== undefined && (/^\d+$/.test(x) || ONES[x] !== undefined || TENS[x] !== undefined);
  return w.map((t, i) => {
    const near = isNum(w[i-1]) || isNum(w[i+1]);
    if (t === "won" && near) return "one"; if (t === "ate" && near) return "eight"; if (t === "fore" && near) return "four";
    if (t === "for" && isNum(w[i-1]) && (isNum(w[i+1]) || w[i+1] === undefined)) return "four";
    if (t === "tree" && near) return "three"; if (t === "sex" && near) return "six"; if (t === "sieven" && near) return "seven";
    return t;
  });
}

// "john chapter three verse sixteen" -> "john 3 : 16"
export function normalize(text){
  let w = fixHeard(String(text).toLowerCase()).replace(/[.,;!?]/g, " ").replace(/\bverses\b|\bverse\b/g, " : ")
    .replace(/\bchapter\b/g, " ").replace(/\b(through|thru|to)\b/g, " - ").split(/\s+/).filter(Boolean);
  w = fixNumbers(w);
  const out = [];
  for (let i = 0; i < w.length; i++){
    const t = w[i];
    if (ORD[t] !== undefined && /^(corinthians|thessalonians|timothy|peter|john|kings|samuel|chronicles)$/.test(w[i+1] || "")){ out.push(String(ORD[t])); continue; }
    if (TENS[t] !== undefined){
      let n = TENS[t];
      if (ONES[w[i+1]] !== undefined && ONES[w[i+1]] > 0 && ONES[w[i+1]] < 10){ n += ONES[w[i+1]]; i++; }
      out.push(String(n)); continue;
    }
    if (t === "hundred"){ const prev = +out[out.length-1]; if (prev >= 1 && prev <= 9){ out[out.length-1] = String(prev * 100); } continue; }
    if (t === "and" && /^\d+$/.test(out[out.length-1] || "") && +out[out.length-1] % 100 === 0) continue;
    if (ONES[t] !== undefined){
      const prev = +out[out.length-1];
      if (prev >= 100 && prev % 100 === 0 && /^\d+$/.test(out[out.length-1]) && ONES[t] < 20 && ONES[t] > 0){ out[out.length-1] = String(prev + ONES[t]); continue; }
      out.push(String(ONES[t])); continue;
    }
    out.push(t);
  }
  return out.join(" ").replace(/\s*:\s*/g, " : ").replace(/\s*-\s*/g, " - ").replace(/(\d)\s*:\s*(\d)/g, "$1 : $2");
}

// returns { book, chapter, v1, v2 } | null — picks the LAST reference spoken in the text
export function findReference(text, bookNames){
  const t = normalize(text);
  const names = [...bookNames.map(n => n.toLowerCase()), ...Object.keys(ALIASES)]
    .sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`\\b(${names.join("|")})\\s+(\\d{1,3})(?:\\s*:\\s*(\\d{1,3})(?:\\s*-\\s*(\\d{1,3}))?|\\s+(\\d{1,3})(?!\\s*:))?`, "g");
  let m, last = null;
  while ((m = re.exec(t))){
    const key = m[1];
    const alias = ALIASES[key];
    const book = alias || bookNames.find(n => n.toLowerCase() === key);
    if (!book) continue;
    const v1 = m[3] || m[5];                               // "john 3 16" == "john 3:16"
    last = { book, chapter:+m[2], v1:v1 ? +v1 : null, v2:m[4] ? +m[4] : (v1 ? +v1 : null) };
  }
  return last;
}

// "verse sixteen" / "verses 16 to 18" with no book -> { v1, v2 } (caller supplies book + chapter)
export function findVerseOnly(text){
  const re = /(?:^|\s):\s*(\d{1,3})(?:\s*-\s*(\d{1,3}))?(?=\s|$)/g;
  const t = normalize(text);
  let m, last = null;
  while ((m = re.exec(t))) last = { v1:+m[1], v2:m[2] ? +m[2] : +m[1] };
  return last;
}

// "next verse" / "previous verse" -> "next" | "prev" | null
export function findCommand(text){
  const t = String(text).toLowerCase();
  if (/\bnext verse\b/.test(t)) return "next";
  if (/\b(previous|prior) verse\b|\bback one verse\b/.test(t)) return "prev";
  return null;
}

// Spoken actions -> { type, mins? } | null. Short phrases only, so ordinary sermon talk doesn't trigger them.
export function findAction(text){
  const t = normalize(text).replace(/[:\-]/g, " ").replace(/\s+/g, " ").trim();
  const n = t ? t.split(" ").length : 0;
  if (/\b(count ?down|timer)\b/.test(t) && /\b(start|begin|set|run|put)\b|\bminutes?\b|\bmins?\b/.test(t) && n <= 10){
    const m = t.match(/(\d{1,3}(?:\.\d)?)\s*(?:minutes?|mins?)\b/);
    return { type:"countdown", mins:m ? parseFloat(m[1]) : null };
  }
  if (n > 8) return null;
  if (/\b(show|put up|display|bring up)\b.*\b(clock|time)\b/.test(t)) return { type:"clock" };
  if (/\b(hide|remove|take down|clear)\b.*\b(banner|lower third|name tag)\b/.test(t)) return { type:"banner-off" };
  if (/\b(show|put up|display)\b.*\b(banner|lower third|name tag)\b/.test(t)) return { type:"banner-on" };
  if (/\b(clear|blank|black|empty)\b.*\bscreen\b|\bscreen (blank|black|off)\b|\btake (it|that) down\b/.test(t)) return { type:"blank" };
  if (n <= 6 && /^(?:ok |okay |now |please )?(show|display|put up|go live with|send)( it| that| this)( up| live| now)?$|^go live$|^put it up$/.test(t)) return { type:"show" };
  if (/\bstop listening\b|\bmic off\b|\bturn off (the )?mic\b/.test(t)) return { type:"stop" };
  return null;
}

export function speechSupported(){ return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }

export function createListener({ lang = "en-NG", getLang, rank, onFinal, onInterim, onState }){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, want = false, failStreak = 0;
  function start(){
    rec = new SR();
    rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 5; rec.lang = (getLang && getLang()) || lang;
    rec.onresult = (e) => {
      failStreak = 0;
      for (let i = e.resultIndex; i < e.results.length; i++){
        const r = e.results[i];
        let txt = r[0].transcript;
        if (r.isFinal && rank && r.length > 1){          // several guesses: keep the one that reads as a verse / command
          let best = -1;
          for (let k = 0; k < r.length; k++){
            let sc = 0; try { sc = rank(r[k].transcript) || 0; } catch (_) {}
            sc += (r[k].confidence || 0) * 0.5 - k * 0.01;     // tie-break: confidence, then order
            if (sc > best){ best = sc; txt = r[k].transcript; }
          }
        }
        if (r.isFinal) onFinal && onFinal(txt); else onInterim && onInterim(txt);
      }
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed"){ want = false; onState && onState("denied"); }
      else failStreak++;
    };
    rec.onend = () => {                       // browsers end sessions on silence: quietly restart
      if (!want){ onState && onState("off"); return; }
      if (failStreak > 8){ want = false; onState && onState("error"); return; }
      setTimeout(() => { if (want) try { start(); } catch (_) {} }, failStreak ? 800 : 150);
    };
    try { rec.start(); onState && onState("on"); } catch (_) {}
  }
  return {
    start(){ want = true; failStreak = 0; start(); },
    stop(){ want = false; try { rec && rec.stop(); } catch (_) {} onState && onState("off"); },
    get on(){ return want; },
  };
}
