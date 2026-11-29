// Reads the public Pinterest board feed and writes pins.json (the pictures the journal can use).
const fs = require('fs');
(async () => {
  const res = await fetch('https://www.pinterest.com/crozel16/journal-inspo.rss', { headers: { 'User-Agent': 'feed-reader/1.0' } });
  if (!res.ok) throw new Error('feed ' + res.status);
  const xml = await res.text();
  const pins = [...new Set([...xml.matchAll(/https:\/\/i\.pinimg\.com\/236x\/([\w/]+\.(?:jpg|png|webp|gif))/g)].map((m) => 'https://i.pinimg.com/736x/' + m[1]))];
  if (!pins.length) throw new Error('no pins found');
  let old = []; try { old = JSON.parse(fs.readFileSync('pins.json', 'utf8')).pins; } catch {}
  const all = [...new Set([...pins, ...old])].slice(0, 300);
  fs.writeFileSync('pins.json', JSON.stringify({ pins: all }, null, 1) + '\n');
  console.log(all.length + ' pins');
})();
