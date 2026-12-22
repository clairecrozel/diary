// Finds the author and cover of a book from its title, using two free public catalogues:
// Apple Books first, then Open Library. Only the title and author are sent, nothing else.
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const bare = (s) => plain(s).replace(/^(the|a|an|le|la|les|l|un|une|et|el|il) (?=.)/, '');

// "Title: subtitle" counts as the title. "Title - Someone" only when that someone wrote it:
// otherwise it is a book about the book.
function sameTitle(want, got, author) {
  const a = bare(want), [head, tail] = String(got).split(/ [-–—] /);
  return !!a && (bare(got) === a || bare(String(got).split(':')[0]) === a || (!!tail && bare(head) === a && sameAuthor(author, tail)));
}
function sameAuthor(want, got) {
  const g = plain(got).split(' ');
  return plain(want).split(' ').filter((w) => w.length > 2).some((w) => g.includes(w));
}

const GUIDE = /fiches? de lecture|fichesdelecture|lepetitlitteraire|study guide|sparknotes|shmoop|bookrags|cliffsnotes|bright ?summaries|book analysis|analyse|summary of|resume/;

// The most popular author among the books with this title, then that author's best cover.
function choose(list, title, author) {
  const ok = list.filter((x) => x.author && !GUIDE.test(`${String(x.title).normalize('NFD').replace(/[\u0300-\u036f]/g, '')} ${x.author}`.toLowerCase()) && sameTitle(title, x.title, x.author) && (!author || sameAuthor(author, x.author)));
  const score = new Map();
  for (const x of ok) score.set(plain(x.author), (score.get(plain(x.author)) || 0) + x.weight + 1);
  const total = (x) => score.get(plain(x.author));
  return ok.sort((a, b) => total(b) - total(a) || !!b.cover - !!a.cover || b.weight - a.weight)[0];
}

async function json(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('catalogue ' + res.status);
  return res.json();
}
async function apple(title, author, country) {
  const q = new URLSearchParams({ term: `${title} ${author}`.trim(), media: 'ebook', limit: 15, country });
  const { results } = await json('https://itunes.apple.com/search?' + q);
  return results.map((r) => ({ title: r.trackName, author: r.artistName, weight: r.userRatingCount || 0, cover: r.artworkUrl100?.replace(/\/[^/]*$/, '/600x900bb.jpg') }));
}
async function openLibrary(title, author) {
  const q = new URLSearchParams({ q: `${title.replace(/^et /i, '')} ${author}`.trim(), fields: 'title,author_name,cover_i,edition_count', limit: 15 });
  const { docs } = await json('https://openlibrary.org/search.json?' + q);
  return docs.map((d) => ({ title: d.title, author: d.author_name?.[0], weight: d.edition_count || 0, cover: d.cover_i && `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` }));
}

// Returns { author, cover (a picture file, if there is one) }, or null when no catalogue has the book.
// Throws when a catalogue could not be reached, so the search can be tried again later.
export async function findBook(title, author = '', wantCover = true) {
  let failed, name = '';
  for (const search of [(a) => apple(title, a, 'US'), (a) => apple(title, a, 'FR'), (a) => openLibrary(title, a)]) {
    try {
      const hit = choose(await search(author || name), title, author || name);
      if (!hit) continue;
      name ||= hit.author;
      if (!wantCover) return { author: name };
      if (!hit.cover) continue;
      const res = await fetch(hit.cover, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('cover ' + res.status);
      const cover = await res.blob();
      if (cover.size > 1500) return { author: name, cover }; // smaller is an empty placeholder
    } catch (e) { failed = e; }
  }
  if (failed) throw failed;
  return name ? { author: name } : null;
}
