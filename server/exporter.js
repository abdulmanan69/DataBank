// Export runs. Each run picks one lead per phone number, records the numbers, and
// later runs skip them, so no number is handed out twice unless a run is released.
import { rows, exec, stream } from './ch.js';
import { DATA_COLS } from './schema.js';
import { FIELDS, compile } from './filters.js';
import { withLock } from './importer.js';

// Dialer upload template: make and model travel in the address2 / address3 slots.
const DIALER = [
  'phone AS phone_number', 'first_name', 'middle_initial', 'last_name', 'address1 AS address',
  'vehicle_make AS make', 'vehicle_model AS model', 'city', 'state',
  "if(vehicle_year = 0, '', toString(vehicle_year)) AS Year", 'zip AS postal_code',
  "ifNull(toString(dob), '') AS date_of_birth", 'email',
];
const ALL_COLS = [...DATA_COLS, 'source_file', 'imported_at'];
const bad = (msg) => { throw Object.assign(new Error(msg), { status: 400 }); };

function sliceConds(slice, i, params) {
  const out = [];
  (Array.isArray(slice.conds) ? slice.conds : []).forEach((c, j) => {
    const d = FIELDS[c?.field];
    const raw = String(c?.value ?? '').trim();
    if (!d || !raw || d.type === 'date') return;
    const k = `s${i}_${j}`;
    if (d.type === 'number') {
      const m = /^(\d+)\s*(?:-|to)\s*(\d+)$/i.exec(raw);
      if (m) {
        params[k + 'a'] = Math.min(+m[1], +m[2]);
        params[k + 'b'] = Math.max(+m[1], +m[2]);
        out.push(`${d.expr} BETWEEN {${k}a:Int64} AND {${k}b:Int64}`);
      } else {
        const nums = raw.split(/[,\s]+/).map(Number).filter(Number.isFinite);
        if (nums.length) { params[k] = nums; out.push(`${d.expr} IN {${k}:Array(Int64)}`); }
      }
    } else {
      params[k] = raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
      out.push(`upper(${d.expr}) IN {${k}:Array(String)}`);
    }
  });
  return out;
}

/**
 * body: { filters, quick, fresh, name, quantity, slices:[{pct, label, conds:[{field, value}]}], fill, template, columns }
 */
export function createRun(body) {
  const quantity = body.quantity === '' || body.quantity == null ? 0 : Math.floor(Number(body.quantity));
  if (!Number.isFinite(quantity) || quantity < 0) bad('Quantity must be a positive number.');
  const slices = (Array.isArray(body.slices) ? body.slices : []).filter((s) => Number(s?.pct) > 0);
  if (slices.length && !quantity) bad('Enter how many numbers you need before setting percentages.');
  if (slices.length > 50) bad('Too many mix rows.');
  const pctSum = slices.reduce((a, s) => a + Number(s.pct), 0);
  if (pctSum > 100.0001) bad(`Percentages add up to ${pctSum}%. They must total 100% or less.`);
  const partsWanted = Math.min(500, Math.max(1, Math.floor(Number(body.parts)) || 1));
  const template = body.template === 'all' ? 'all' : 'dialer';
  const columns = (Array.isArray(body.columns) ? body.columns : []).filter((c) => ALL_COLS.includes(c));

  return withLock(async () => {
    const { conds, params } = compile(body.filters, body.quick, null, { fresh: body.fresh !== false });
    conds.push('phone_n != 0');
    const [mx] = await rows(`SELECT max(id) AS m FROM export_runs`);
    const run = (mx?.m || 0) + 1;
    const seed = Math.floor(Math.random() * 2 ** 31);
    const notInRun = `phone_n NOT IN (SELECT phone_n FROM exported WHERE run_id = ${run})`;
    const count = async () => (await rows(`SELECT count() AS c FROM exported WHERE run_id = ${run}`))[0].c;

    const take = async (extra, sliceNo, limit, p) => {
      if (limit <= 0) return;
      const where = [...conds, ...extra, notInRun].join(' AND ');
      // Random pick. Over-read a little, then keep one lead per phone.
      await exec(
        `INSERT INTO exported (run_id, phone_n, key, slice)
         SELECT ${run}, phone_n, key, ${sliceNo} FROM (
           SELECT phone_n, key FROM leads WHERE ${where}
           ORDER BY cityHash64(key, ${seed}) LIMIT ${Math.ceil(limit * 1.5) + 1000}
         ) LIMIT 1 BY phone_n LIMIT ${limit}`,
        p,
      );
    };

    const breakdown = [];
    try {
      if (!quantity) {
        await exec(`INSERT INTO exported (run_id, phone_n, key, slice) SELECT ${run}, phone_n, key, 0 FROM leads WHERE ${[...conds].join(' AND ')} LIMIT 1 BY phone_n`, params);
      } else {
        for (let i = 0; i < slices.length; i++) {
          const p = { ...params };
          const extra = sliceConds(slices[i], i, p);
          if (!extra.length) bad(`Mix row ${i + 1} needs a field and a value.`);
          const want = Math.round((quantity * Number(slices[i].pct)) / 100);
          const before = await count();
          await take(extra, i + 1, Math.min(want, quantity - before), p);
          breakdown.push({ label: String(slices[i].label || `Row ${i + 1}`).slice(0, 120), pct: Number(slices[i].pct), wanted: want, got: (await count()) - before });
        }
        const have = await count();
        if (have < quantity && (body.fill !== false || !slices.length)) {
          await take([], 0, quantity - have, params);
          const got = (await count()) - have;
          if (slices.length) breakdown.push({ label: 'Other matching leads', pct: null, wanted: quantity - have, got });
        }
      }
      const exported = await count();
      if (!exported) bad('No numbers are available for these filters. They may be scrubbed or already exported.');
      await exec(`INSERT INTO exported_set SELECT phone_n FROM exported WHERE run_id = ${run}`);
      const parts = Math.min(partsWanted, exported);
      const payload = { template, columns, breakdown, parts, fresh: body.fresh !== false };
      await exec(
        `INSERT INTO export_runs VALUES ({id:UInt32}, now(), {n:String}, {r:UInt64}, {e:UInt64}, 'done', {p:String}, {v:UInt64})`,
        { id: run, n: String(body.name || '').trim().slice(0, 80), r: quantity || exported, e: exported, p: JSON.stringify(payload), v: Date.now() },
      );
      return { id: run, requested: quantity || exported, exported, breakdown, parts };
    } catch (e) {
      await exec(`DELETE FROM exported WHERE run_id = ${run}`).catch(() => {});
      throw e;
    }
  });
}

export async function listRuns() {
  const list = await rows(`SELECT id, toUnixTimestamp(at) * 1000 AS at, name, requested, exported, status, payload FROM export_runs FINAL ORDER BY id DESC LIMIT 500`);
  return list.map((r) => { let p = {}; try { p = JSON.parse(r.payload); } catch { /* ignore */ } return { ...r, payload: undefined, template: p.template, breakdown: p.breakdown || [], parts: p.parts || 1 }; });
}

async function loadRun(id) {
  const [r] = await rows(`SELECT id, name, exported, payload FROM export_runs FINAL WHERE id = {id:UInt32} AND status = 'done'`, { id });
  if (!r) throw Object.assign(new Error('Export not found, or its numbers were made exportable again.'), { status: 404 });
  let p = {};
  try { p = JSON.parse(r.payload); } catch { /* ignore */ }
  const slug = (r.name || 'export').replace(/[^\w\-]+/g, '-').slice(0, 40) || 'export';
  return { ...r, p, parts: p.parts || 1, base: `databank-${id}-${slug}` };
}

/** CSV stream of a whole run, or of one part (1-based) when the run was split into files. */
function runStream(r, template, part) {
  const t = template || r.p.template;
  const cols = t === 'all' ? (r.p.columns?.length ? r.p.columns : ALL_COLS) : DIALER;
  // Parts are cut from a fixed shuffled order, so every part is an even mix and each number lands in exactly one file.
  const keys = part
    ? `SELECT key FROM (SELECT key, row_number() OVER (ORDER BY cityHash64(key), key) AS rn FROM exported WHERE run_id = {id:UInt32})
       WHERE intDiv((rn - 1) * ${r.parts}, ${Number(r.exported)}) = ${part - 1}`
    : `SELECT key FROM exported WHERE run_id = {id:UInt32}`;
  return stream(`SELECT ${cols.join(', ')} FROM leads WHERE key IN (${keys}) FORMAT CSVWithNames`, { params: { id: r.id }, settings: { max_execution_time: 3600 } });
}
const partName = (r, k) => `${r.base}-part-${String(k).padStart(String(r.parts).length, '0')}-of-${r.parts}.csv`;

/** One CSV: the whole run, or a single part. Resolves with { stream, filename }. */
export async function downloadRun(id, templateOverride, part) {
  const r = await loadRun(id);
  if (part && (part < 1 || part > r.parts)) throw Object.assign(new Error('No such part.'), { status: 404 });
  const k = r.parts > 1 ? part : 0;
  return { stream: await runStream(r, templateOverride, k), filename: k ? partName(r, k) : `${r.base}.csv` };
}

/** All parts of a run, for the ZIP download. Resolves with { filename, files } (files is an async generator). */
export async function runParts(id, templateOverride) {
  const r = await loadRun(id);
  async function* files() {
    for (let k = 1; k <= r.parts; k++) yield { name: partName(r, k), stream: await runStream(r, templateOverride, k) };
  }
  return { filename: `${r.base}-${r.parts}-files.zip`, files: files() };
}

/** Make a run's numbers exportable again. */
export function releaseRun(id) {
  return withLock(async () => {
    await exec(`DELETE FROM exported WHERE run_id = {id:UInt32}`, { id });
    await rebuildExportedSet();
    await exec(`INSERT INTO export_runs SELECT id, at, name, requested, exported, 'released', payload, {v:UInt64} FROM export_runs FINAL WHERE id = {id:UInt32}`, { id, v: Date.now() });
  });
}

export async function rebuildExportedSet() {
  await exec(`TRUNCATE TABLE exported_set`);
  await exec(`INSERT INTO exported_set SELECT DISTINCT phone_n FROM exported`);
}
