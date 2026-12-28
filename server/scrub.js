// Scrub lists (DNC, blacklist, sold...): numbers on any list are hidden from
// lead lists and never exported. Membership is held in an in-memory ClickHouse
// Set table, so the check costs nothing per query.
import { rows, exec, insert } from './ch.js';

const PHONE_RE = /(?<!\d)(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}(?!\d)/g;

export function cleanListName(name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!n || !/^[\w .\-]+$/.test(n)) throw Object.assign(new Error('List name may use letters, numbers, spaces, dots and dashes.'), { status: 400 });
  return n;
}

function phonesIn(text, list, lines) {
  for (const m of text.matchAll(PHONE_RE)) {
    let d = m[0].replace(/\D/g, '');
    if (d.length === 11) d = d.slice(1);
    lines.push(`${list}\t${d}\n`);
  }
}

/** Read any text stream, pull out every phone number, add them to a list. */
export async function addToList(listName, source) {
  const list = cleanListName(listName);
  const ins = insert('suppressed', ['list', 'phone_n']);
  const dec = new TextDecoder('utf-8');
  let tail = '';
  let found = 0;
  const feed = async (text, last) => {
    let s = tail + text;
    if (!last) {
      const cut = Math.max(s.lastIndexOf('\n'), s.length - 64);
      tail = s.slice(cut + 1);
      s = s.slice(0, cut + 1);
    }
    const lines = [];
    phonesIn(s, list, lines);
    found += lines.length;
    if (lines.length) { const w = ins.write(lines.join('')); if (w) await w; }
  };
  if (typeof source === 'string') await feed(source, true);
  else {
    for await (const chunk of source) await feed(dec.decode(chunk, { stream: true }), false);
    await feed(dec.decode(), true);
  }
  await ins.end();
  if (found) await exec(`INSERT INTO supp_set SELECT phone_n FROM suppressed WHERE list = {l:String}`, { l: list });
  return { list, found };
}

export async function rebuildScrubSet() {
  await exec(`TRUNCATE TABLE supp_set`);
  await exec(`INSERT INTO supp_set SELECT DISTINCT phone_n FROM suppressed`);
}

export async function removeList(listName) {
  await exec(`DELETE FROM suppressed WHERE list = {l:String}`, { l: String(listName) });
  await rebuildScrubSet();
}

export async function removeNumber(phone) {
  const d = String(phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (!d) return;
  await exec(`DELETE FROM suppressed WHERE phone_n = {p:UInt64}`, { p: d });
  await rebuildScrubSet();
}

export const listScrub = () => rows(`SELECT list, uniqExact(phone_n) AS numbers, toString(max(added)) AS updated FROM suppressed GROUP BY list ORDER BY list`);

export async function checkNumber(phone) {
  const d = String(phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (!d || d.length > 15) return { phone: d, lists: [], inBank: 0, exported: 0 };
  const [lists, bank, exp] = await Promise.all([
    rows(`SELECT DISTINCT list FROM suppressed WHERE phone_n = {p:UInt64}`, { p: d }),
    rows(`SELECT count() AS c FROM leads WHERE phone = {p:String}`, { p: d }),
    rows(`SELECT count() AS c FROM exported WHERE phone_n = {p:UInt64}`, { p: d }),
  ]);
  return { phone: d, lists: lists.map((l) => l.list), inBank: bank[0].c, exported: exp[0].c };
}
