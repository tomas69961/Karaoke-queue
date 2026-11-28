'use strict';
// "Top songs today": Apple Music's free most-played chart (no key needed). Returns [[artist, song], ...].
async function fetchTopSongs(limit = 40) {
  const r = await fetch(`https://rss.applemarketingtools.com/api/v2/us/music/most-played/${Math.min(limit, 50)}/songs.json`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('chart feed answered ' + r.status);
  const j = await r.json();
  return ((j.feed && j.feed.results) || [])
    .slice(0, limit)
    .map((x) => [String(x.artistName || ''), String(x.name || '').replace(/\s*\((?:feat|with)\.?[^)]*\)/i, '')])
    .filter((x) => x[0] && x[1]);
}
module.exports = { fetchTopSongs };
