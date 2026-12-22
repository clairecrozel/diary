// Reads two public Pinterest boards and writes pins.json:
// "pins" are the pictures for the journal, "food" the ones for the Food & Beauty sections.
const fs = require('fs');
const BOARDS = { pins: 'journal-inspo', food: 'journal-inspo-2' };
async function board(name) {
  const res = await fetch(`https://www.pinterest.com/crozel16/${name}.rss`, { headers: { 'User-Agent': 'feed-reader/1.0' } });
  if (!res.ok) throw new Error(name + ' feed ' + res.status);
  const xml = await res.text();
  const pins = [...new Set([...xml.matchAll(/https:\/\/i\.pinimg\.com\/236x\/([\w/]+\.(?:jpg|png|webp|gif))/g)].map((m) => 'https://i.pinimg.com/736x/' + m[1]))];
  if (!pins.length) throw new Error(name + ': no pins found');
  return pins;
}
(async () => {
  let old = {}; try { old = JSON.parse(fs.readFileSync('pins.json', 'utf8')); } catch {}
  const out = {};
  for (const [key, name] of Object.entries(BOARDS)) {
    let fresh = [];
    try { fresh = await board(name); } catch (e) { console.error(e.message); process.exitCode = 1; } // keep the pictures we have
    out[key] = [...new Set([...fresh, ...(old[key] || [])])].slice(0, 300);
    console.log(name, out[key].length + ' pins');
  }
  if (Object.values(out).some((l) => l.length)) fs.writeFileSync('pins.json', JSON.stringify(out, null, 1) + '\n');
})();
