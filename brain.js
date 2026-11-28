'use strict';
/*
 * Taste matching: what the room has been requesting -> recommendations, roulette picks
 * and the funny "up next" messages. Everything here is plain scoring over the local
 * channel index (catalog.js); nothing calls YouTube.
 *
 * "Taste" means artists, genres and channels of the songs requested in the last 48 hours.
 * Genres are only known when YouTube tags the video, so artist and channel matches
 * do most of the work.
 */

const HOUR = 3600 * 1000;

function buildTaste(reqs) {
  const t = { artists: new Map(), genres: new Map(), channels: new Map(), total: reqs.length };
  const bump = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
  for (const r of reqs) { bump(t.artists, r.artistKey); bump(t.genres, r.genre); bump(t.channels, r.channel); }
  return t;
}

function matchParts(e, taste) {
  return {
    artist: (e.artistKey && taste.artists.get(e.artistKey)) || 0,
    genre: (e.genre && taste.genres.get(e.genre)) || 0,
    channel: taste.channels.get(e.channel) || 0,
  };
}

function scoreEntry(e, taste) {
  const m = matchParts(e, taste);
  return m.artist * 3 + m.genre * 1.5 + Math.min(m.channel, 3) * 0.5 + Math.log10((e.views || 0) + 10) * 0.05;
}

const relevant = (e, taste) => {
  const m = matchParts(e, taste);
  return m.artist > 0 || m.genre > 0 || m.channel > 0;
};

// Songs that fit the taste, never songs picked at random. Empty when there is no taste yet.
function recommend(entries, taste, { exclude = new Set(), limit = 10, perArtist = 2 } = {}) {
  if (!taste.total) return [];
  const scored = entries
    .filter((e) => e.isSong && !exclude.has(e.videoId) && relevant(e, taste))
    .map((e) => ({ e, s: scoreEntry(e, taste) }))
    .sort((a, b) => b.s - a.s || b.e.views - a.e.views);
  const out = [];
  const per = new Map();
  for (const { e } of scored) {
    const k = e.artistKey || e.videoId;
    if ((per.get(k) || 0) >= perArtist) continue;
    per.set(k, (per.get(k) || 0) + 1);
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}

// Next roulette song. Sources, in this order of preference when they have songs:
//   1. songs by the artists/genres/channels people requested in the last 48 hours
//   2. today's top songs (chart feed)
//   3. Billboard's 100 greatest karaoke songs
// isBlocked(e) rules out anything queued, playing, or already sung. With none of the sources
// available it falls back to the most-viewed songs of the all-time top genre.
function pickRoulette(entries, { taste, isBlocked = () => false, lists = {}, genre = null, random = Math.random }) {
  const pool = entries.filter((e) => e.isSong && !isBlocked(e));
  if (!pool.length) return null;
  const choose = (arr, n) => arr[Math.min(Math.min(n, arr.length) - 1, Math.floor(random() * Math.min(n, arr.length)))];
  const sources = [];
  if (taste && taste.total) {
    const fits = pool.filter((e) => relevant(e, taste)).map((e) => ({ e, s: scoreEntry(e, taste) })).sort((a, b) => b.s - a.s);
    if (fits.length) sources.push({ w: 0.5, pick: () => choose(fits, 8).e });
  }
  const chart = lists.chart ? pool.filter((e) => lists.chart.has(e.videoId)) : [];
  if (chart.length) sources.push({ w: 0.25, pick: () => choose(chart, chart.length) });
  const top100 = lists.top100 ? pool.filter((e) => lists.top100.has(e.videoId)) : [];
  if (top100.length) sources.push({ w: 0.25, pick: () => choose(top100, top100.length) });
  if (sources.length) {
    let roll = random() * sources.reduce((a, s) => a + s.w, 0);
    for (const s of sources) { if (roll < s.w) return s.pick(); roll -= s.w; }
    return sources[sources.length - 1].pick();
  }
  let base = genre ? pool.filter((e) => e.genre === genre) : pool;
  if (base.length < 3) base = pool;
  base = base.slice().sort((a, b) => b.views - a.views);
  return choose(base, 12);
}

// ---------- sassy "up next" messages ----------
// Rude on purpose (the host asked for it): cursing and roasting, but never slurs or jabs at
// anyone's body or background. Templates rotate so the same line doesn't show up twice in a row.
const HEADLINES = {
  singer: [
    "Up next: {singer} with “{title}”. Brace yourselves, this is happening.",
    "{singer}, get your ass up here. “{title}” isn't going to sing itself, and God knows you'll do it for us.",
    "Oh hell, it's {singer}'s turn. “{title}”. Somebody hide the glassware.",
    "{singer} is about to murder “{title}”. Pay your respects, then clap anyway.",
    "Ladies, gentlemen and whoever's drunk: {singer}. “{title}”. Try not to cry.",
    "Next victim: {singer}. Song choice: “{title}”. Confidence level: unreasonable.",
    "{singer}, you picked “{title}” knowing damn well what it does to the room. Get up here.",
    "Warning: {singer} has the mic and “{title}” is queued. The neighbors have been notified.",
    "Time for {singer} to ruin “{title}” for everybody. No pressure, just a room full of judging eyes.",
    "{singer}! You're up! Don't shit the bed on “{title}”. No, seriously. We're watching.",
    "Hold onto your drinks: {singer} is about to belt “{title}” like they're owed money.",
    "{singer}, your song's up: “{title}”. Fake it till you make it, because you sure as hell ain't making it.",
    "Next up is {singer}, and holy crap, they chose “{title}”. Bold. Stupid, but bold.",
    "Drumroll for {singer}. “{title}”. May God have mercy on our eardrums.",
    "{singer}, stop hiding at the snack table. “{title}” is on and the whole room is waiting.",
    "Lock the doors. {singer} is doing “{title}” and nobody leaves until it's over.",
    "{singer} wants to be a star tonight. Let's see if “{title}” agrees.",
    "It's {singer}'s turn and honestly we're all just here for the train wreck. “{title}”, go.",
    "Hey {singer}: “{title}.” You've got 3 minutes to impress us. You've got a long way to go, buddy.",
    "{singer} is up with “{title}”. Pretend you're surprised when it's mediocre but a little bit fun.",
  ],
  roulette: [
    "Nobody had the balls to grab the mic, so Roulette picked “{title}”. Somebody claim it, you cowards.",
    "🎲 Roulette rolled “{title}”. Claim it in the app or listen to the robot butcher it. Your call.",
    "Dead silence. Pathetic. Fine, Roulette's serving “{title}” and one of you is singing it.",
    "The queue's empty because you're all chickens. “{title}” is up for grabs. Claim it or shut up.",
    "No singers? Seriously? Roulette says “{title}”. Open the damn app and put your name on it.",
    "Roulette has spoken: “{title}”. First idiot with a phone gets the mic.",
    "Nobody's in the queue, so the wheel picked “{title}”. Go ahead, embarrass yourself. It's free.",
    "“{title}” is next, and it's yours if you quit being a wallflower and tap Claim.",
  ],
  open: [
    "“{title}” needs a singer and the host is out of patience. Claim it in the app, you lazy bastards.",
    "Up for grabs: “{title}”. Whoever claims it first gets the mic. Don't be shy, you've been loud all night.",
    "The host picked “{title}” and nobody's name is on it. Somebody step up, damn it.",
    "Free song! “{title}”. Claim it before I give it to the loudest drunk in the room.",
  ],
};
// {name} is someone who requested songs in the last 48 hours, {rec} is a song that fits their taste.
const TEASES = {
  rec: [
    "{name}, you're stuck on {artist} again. Try “{rec}”, or keep recycling the same shit, your choice.",
    "Hey {name}, your taste is predictable as hell. “{rec}” is right up your alley. Sing it, coward.",
    "{name} loves {artist}. Cool, we get it. “{rec}” is in the Recommended list. Do something new.",
    "If {name} has any guts left, “{rec}” is waiting. Probably not though.",
    "{name}, we found you another song: “{rec}”. Don't make it weird. (You will.)",
    "Dear {name}: “{rec}”. Love, the room that's tired of waiting for you to pick.",
    "{name}, “{rec}” fits your pattern. Tap it and ruin it for the rest of us.",
    "Psst, {name}. “{rec}”. Everyone's too polite to say it, but we're all hoping you'll try.",
  ],
  roast: [
    "{name}, you've sung {n} song(s) tonight and the room is still unconvinced.",
    "Shoutout to {name} for confidence that wildly outruns talent.",
    "{name}'s still here? Good. The room needed someone to make everybody else feel better about themselves.",
    "{name}, we love your energy. We just wish it came with pitch.",
    "{name}: the only person who sings like they're being paid, and paid in raw enthusiasm.",
    "If {name} sings one more song tonight, the neighbors are calling the cops. Do it anyway.",
    "{name}, your last song was so bad we almost sent you a bill. Come back for round two.",
    "Everyone remembers {name}'s last performance. Not in a good way, but they remember.",
    "{name} has been quiet for a while. Suspicious. Scared? Good.",
    "Somewhere {name} is Googling how to sing in tune. Don't bother, the room will cope.",
  ],
  generic: [
    "The queue has room and the crowd has beer. Add a song, you boring bastards.",
    "Nobody's too good for karaoke. Well, somebody's too bad, but we'll let you try anyway.",
    "Scan the QR code. Pick a song. Embarrass yourself. That's the whole game.",
    "Standing around with a drink isn't a personality. Add a song.",
    "Shy people: the mic doesn't bite. The crowd might. Add a song anyway.",
    "Your phone's got a camera, a calculator and a karaoke queue. One of them is more useful tonight. Add a song.",
    "Free entertainment tonight, and it's you. Scan, search, sing.",
    "If you're not in the queue, you're not complaining. Add a song or hush.",
  ],
};

function fill(tpl, vars) {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
}

// memory: a plain array the caller keeps between calls, so lines don't repeat back to back.
function composeMessage({ next, people = [], recFor = () => null, random = Math.random, memory = [] }) {
  const pick = (arr) => {
    const fresh = arr.filter((t) => !memory.includes(t));
    const list = fresh.length ? fresh : arr;
    const t = list[Math.min(list.length - 1, Math.floor(random() * list.length))];
    memory.push(t);
    if (memory.length > 30) memory.splice(0, memory.length - 30);
    return t;
  };

  let headline = null;
  if (next) headline = fill(pick(HEADLINES[next.kind] || HEADLINES.singer), { singer: next.singer, title: next.title });

  const others = people.filter((p) => !next || next.kind !== 'singer' || p.name.toLowerCase() !== String(next.singer).toLowerCase());
  const candidates = (others.length ? others : people).filter((p) => p.requests.length);
  let tease = null;
  let rec = null;
  let name = null;
  if (candidates.length) {
    const person = candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
    name = person.name;
    const entry = recFor(person.requests);
    if (entry) rec = { videoId: entry.videoId, title: entry.song || entry.title };
    const lastArtist = person.requests.slice().reverse().find((r) => r.artist);
    const vars = { name: person.name, rec: rec && rec.title, artist: lastArtist ? lastArtist.artist : 'the same old artist', n: person.requests.length };
    const useRec = rec && random() < 0.6;
    tease = fill(pick(useRec ? TEASES.rec : TEASES.roast), vars);
  }
  if (!tease) tease = pick(TEASES.generic);
  return { headline, tease, name, rec };
}

module.exports = { HOUR, buildTaste, scoreEntry, recommend, pickRoulette, composeMessage };
