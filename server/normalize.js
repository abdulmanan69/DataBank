// Turns one parsed row into a clean TabSeparated line for ClickHouse.
import { MAKES, MAKE_ALIASES, TWO_WORD_MAKES, STATES, STATE_BY_NAME } from './refdata.js';
import { DATA_COLS } from './schema.js';

const NOW_YEAR = new Date().getFullYear();
const EMPTY = new Set(['NULL', 'N/A', 'NA', 'NONE', '--', '-', 'UNKNOWN', '0000-00-00', '0000-00-00 00:00:00']);

function clean(v) {
  const n = v.length;
  let a = 0;
  let b = n;
  while (a < b && v.charCodeAt(a) <= 32) a++;
  while (b > a && v.charCodeAt(b - 1) <= 32) b--;
  if (b - a > 1 && v.charCodeAt(a) === 34 && v.charCodeAt(b - 1) === 34) {
    a++; b--;
    while (a < b && v.charCodeAt(a) <= 32) a++;
    while (b > a && v.charCodeAt(b - 1) <= 32) b--;
  }
  if (a === b) return '';
  if (a > 0 || b < n) v = v.slice(a, b);
  const c = v.charCodeAt(0) | 32; // n, u, '-' (45|32=45), '0' (48|32=48)
  if (v.length <= 19 && (c === 110 || c === 117 || c === 45 || c === 48) && EMPTY.has(v.toUpperCase())) return '';
  return v.indexOf('  ') >= 0 ? v.replace(/\s+/g, ' ') : v;
}

export function normPhone(v) {
  let d = v.replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length >= 7 && d.length <= 15 && !/^0+$/.test(d) ? d : '';
}

export function normState(v) {
  const u = v.toUpperCase().replace(/\./g, '');
  if (u.length === 2) return u;
  return STATE_BY_NAME[u] || u.slice(0, 20);
}

export function normZip(v) {
  const m = /^(\d{3,5})(?:-?\d{4})?$/.exec(v.replace(/\s/g, ''));
  if (m) return m[1].padStart(5, '0'); // Excel strips leading zeros
  return v.toUpperCase().slice(0, 10); // non-US postal code
}

export function normMake(v) {
  const u = v.toUpperCase().replace(/\s+/g, ' ');
  return MAKE_ALIASES[u] || u;
}

export function normYear(v) {
  const m = /^'?(\d{2}|\d{4})(?:\.0+)?$/.exec(v);
  if (!m) return 0;
  let y = +m[1];
  if (y < 100) y += y <= (NOW_YEAR + 2) % 100 ? 2000 : 1900;
  return y >= 1900 && y <= NOW_YEAR + 2 ? y : 0;
}

const p2 = (n) => String(n).padStart(2, '0');
/** Accepts ISO and US (m/d/y) dates, with or without a time. Returns [date, time] or null. */
function parseDate(v) {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  let y, mo, d, h = 0, mi = 0, s = 0;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; h = +(m[4] || 0); mi = +(m[5] || 0); s = +(m[6] || 0); }
  else {
    m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?)?/i.exec(v);
    if (!m) return null;
    mo = +m[1]; d = +m[2]; y = +m[3]; h = +(m[4] || 0); mi = +(m[5] || 0); s = +(m[6] || 0);
    if (y < 100) y += y <= (NOW_YEAR % 100) ? 2000 : 1900;
    if (m[7]) { const pm = m[7].toUpperCase() === 'PM'; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return [y, `${y}-${p2(mo)}-${p2(d)}`, `${p2(h)}:${p2(mi)}:${p2(s)}`];
}
const normDate = (v) => { const r = parseDate(v); return r && r[0] >= 1900 && r[0] <= NOW_YEAR ? r[1] : '\\N'; };
const normDateTime = (v) => { const r = parseDate(v); return r && r[0] >= 1971 && r[0] <= 2100 ? `${r[1]} ${r[2]}` : '\\N'; };
const normInt = (v) => { const n = parseInt(v.replace(/[,\s]/g, ''), 10); return n > 0 && n < 4e9 ? n : 0; };

const SUFFIX = /^(JR|SR|II|III|IV)\.?$/i;
export function splitName(v) {
  if (v.includes(',')) {
    const [last, rest = ''] = v.split(',', 2).map((s) => s.trim());
    const t = rest.split(' ').filter(Boolean);
    const mi = t.length > 1 && t[t.length - 1].replace('.', '').length === 1 ? t.pop().replace('.', '') : '';
    return { first: t.join(' '), mi, last };
  }
  const t = v.split(' ').filter(Boolean);
  if (t.length === 1) return { first: '', mi: '', last: t[0] };
  let last = t.pop();
  if (SUFFIX.test(last) && t.length > 1) last = t.pop() + ' ' + last;
  const first = t.shift();
  let mi = '';
  let extraFirst = '';
  if (t.length === 1 && t[0].replace('.', '').length === 1) mi = t[0].replace('.', '');
  else if (t.length) extraFirst = ' ' + t.join(' ');
  return { first: first + extraFirst, mi, last };
}

export function splitVehicle(v) {
  const u = v.toUpperCase();
  let m = /^'?(\d{4}|\d{2})\s+(.+)$/.exec(u);
  let year = 0;
  let rest = u;
  if (m && normYear(m[1])) { year = normYear(m[1]); rest = m[2]; }
  else if ((m = /^(.+?)\s+((?:19|20)\d{2})$/.exec(u))) { year = normYear(m[2]); rest = m[1]; }
  rest = rest.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  for (const tw of TWO_WORD_MAKES) {
    if (rest.startsWith(tw)) return { year, make: normMake(tw), model: rest.slice(tw.length).trim() };
  }
  const sp = rest.indexOf(' ');
  const first = sp < 0 ? rest : rest.slice(0, sp);
  const make = normMake(first);
  if (!year && !MAKES.has(make)) return { year: 0, make: '', model: '' };
  return { year, make, model: sp < 0 ? '' : rest.slice(sp + 1).trim() };
}

export function splitAddress(v) {
  // "123 Main St, Apt 4, Dallas, TX 75001"
  const m = /^(.*?)[,\s]+([A-Za-z]{2})[,\s]+(\d{5})(?:-\d{4})?\s*$/.exec(v);
  if (!m) return { address1: v, city: '', state: '', zip: '' };
  const parts = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  const state = m[2].toUpperCase();
  if (!(state in STATES)) return { address1: v, city: '', state: '', zip: '' };
  if (parts.length >= 2) {
    const city = parts.pop();
    return { address1: parts[0], address2: parts.slice(1).join(', '), city, state, zip: m[3] };
  }
  return { address1: parts[0] || '', city: '', state, zip: m[3] };
}

const esc = (s) => (/[\\\t\n\r]/.test(s) ? s.replace(/\\/g, '\\\\').replace(/\t/g, ' ').replace(/[\r\n]+/g, ' ') : s);

/**
 * @param mapping [{index, field, header}]
 * @returns (cells) => TSV line, or null when the row has nothing to identify a lead
 */
export function makeMapper(mapping) {
  const src = {};
  const extras = [];
  for (const m of mapping) {
    if (!m.field || m.field === 'ignore') continue;
    if (m.field === 'extra') extras.push([m.index, m.header || `col_${m.index + 1}`]);
    else (src[m.field] ||= []).push(m.index);
  }
  const get = (cells, f) => {
    const a = src[f];
    if (!a) return '';
    for (let k = 0; k < a.length; k++) {
      const raw = cells[a[k]];
      if (raw) { const v = clean(raw); if (v) return v; }
    }
    return '';
  };
  // Dialer codes such as NA (no answer) are real values, not "empty" words.
  const getRaw = (cells, f) => {
    const a = src[f];
    if (!a) return '';
    for (let k = 0; k < a.length; k++) { const v = (cells[a[k]] || '').trim().replace(/^"(.*)"$/, '$1').trim(); if (v) return v; }
    return '';
  };
  const has = (f) => f in src;
  const out = new Array(DATA_COLS.length);

  return function mapRow(cells) {
    let phone = normPhone(get(cells, 'phone'));
    let alt = normPhone(get(cells, 'alt_phone'));
    if (!phone && alt) { phone = alt; alt = ''; }

    let first = get(cells, 'first_name');
    let last = get(cells, 'last_name');
    let mi = get(cells, 'middle_initial');
    if (has('full_name') && !first && !last) {
      const full = get(cells, 'full_name');
      if (full) { const n = splitName(full); first = n.first; last = n.last; mi ||= n.mi; }
    }

    let address1 = get(cells, 'address1');
    let address2 = get(cells, 'address2');
    let city = get(cells, 'city');
    let state = get(cells, 'state');
    let zip = get(cells, 'zip');
    if (has('full_address')) {
      const fa = get(cells, 'full_address');
      if (fa) {
        const a = splitAddress(fa);
        address1 ||= a.address1; address2 ||= a.address2 || ''; city ||= a.city; state ||= a.state; zip ||= a.zip;
      }
    }

    let year = normYear(get(cells, 'vehicle_year'));
    let make = get(cells, 'vehicle_make');
    let model = get(cells, 'vehicle_model');
    if (has('vehicle')) {
      const vv = get(cells, 'vehicle');
      if (vv) { const s = splitVehicle(vv); year ||= s.year; make ||= s.make; model ||= s.model; }
    }

    if (!phone && !(last && address1)) return null;

    const gender = get(cells, 'gender').toUpperCase();
    let extra = '';
    if (extras.length) {
      let o = null;
      for (const [i, name] of extras) {
        const raw = cells[i];
        if (raw) { const v = clean(raw); if (v) (o ||= {})[name] = v; }
      }
      if (o) extra = JSON.stringify(o);
    }

    let k = 0;
    out[k++] = phone;
    out[k++] = alt;
    out[k++] = esc(get(cells, 'title'));
    out[k++] = esc(first);
    out[k++] = esc(mi).slice(0, 2);
    out[k++] = esc(last);
    out[k++] = esc(address1);
    out[k++] = esc(address2);
    out[k++] = esc(city.toUpperCase());
    out[k++] = esc(state && normState(state));
    out[k++] = esc(zip && normZip(zip));
    out[k++] = esc(get(cells, 'country').toUpperCase());
    out[k++] = esc(get(cells, 'email').toLowerCase());
    out[k++] = gender ? (gender[0] === 'M' ? 'M' : gender[0] === 'F' ? 'F' : 'U') : '';
    out[k++] = has('dob') ? normDate(get(cells, 'dob')) : '\\N';
    out[k++] = year;
    out[k++] = esc(make && normMake(make));
    out[k++] = esc(model.toUpperCase());
    out[k++] = esc(get(cells, 'vin').toUpperCase());
    out[k++] = has('mileage') ? normInt(get(cells, 'mileage')) : 0;
    out[k++] = esc(getRaw(cells, 'status').toUpperCase());
    out[k++] = esc(get(cells, 'list_id'));
    out[k++] = esc(get(cells, 'vendor_lead_code'));
    out[k++] = esc(get(cells, 'source_id'));
    out[k++] = has('called_count') ? normInt(get(cells, 'called_count')) : 0;
    out[k++] = has('entry_date') ? normDateTime(get(cells, 'entry_date')) : '\\N';
    out[k++] = has('last_call') ? normDateTime(get(cells, 'last_call')) : '\\N';
    out[k++] = esc(get(cells, 'owner'));
    out[k++] = esc(get(cells, 'agent'));
    out[k++] = esc(get(cells, 'comments'));
    out[k++] = esc(extra);
    return out.join('\t') + '\n';
  };
}
