// Import pipeline: file -> parse -> normalize -> staging table -> de-duplicated insert.
// One writer at a time, so the duplicate check is exact.
import fs from 'node:fs';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { rows, exec, insert } from './ch.js';
import { DATA_COLS, createStaging } from './schema.js';

const CHUNK_ROWS = Number(process.env.IMPORT_CHUNK_ROWS || 500_000);
const WORKERS = Number(process.env.IMPORT_WORKERS) || Math.max(1, Math.min(Math.ceil(os.availableParallelism() / 2), 8));
const BLOCK = 4 << 20;
const ALL = [...DATA_COLS, 'import_id', 'source_file', 'key'].join(', ');

export const jobs = new Map(); // id -> live job state
let nextId = 1;
let lock = Promise.resolve();
/** Serialize everything that writes to the bank. */
export function withLock(fn) {
  const run = lock.then(fn, fn);
  lock = run.catch(() => {});
  return run;
}

/** Move new keys from a staging table into the bank. Returns how many rows were new. */
async function mergeStaging(stg) {
  // Single writer, so the growth of lead_keys is exactly what this batch added.
  const count = async () => (await rows('SELECT count() AS c FROM lead_keys'))[0].c;
  const before = await count();
  await exec(`INSERT INTO leads (${ALL})
    SELECT ${ALL} FROM ${stg}
    WHERE key NOT IN (SELECT key FROM lead_keys WHERE key IN (SELECT key FROM ${stg}))
    LIMIT 1 BY key`);
  await exec(`TRUNCATE TABLE ${stg}`);
  return (await count()) - before;
}

async function persist(job) {
  await exec(
    `INSERT INTO imports (id, filename, status, total, inserted, duplicates, invalid, error, started_at, finished_at, ver)
     VALUES ({id:UInt32}, {fn:String}, {st:String}, {t:UInt64}, {i:UInt64}, {d:UInt64}, {inv:UInt64}, {e:String},
             toDateTime({s:UInt32}), ${job.finishedAt ? 'toDateTime({f:UInt32})' : 'NULL'}, {v:UInt64})`,
    {
      id: job.id, fn: job.filename, st: job.status, t: job.total, i: job.inserted, d: job.duplicates, inv: job.invalid,
      e: job.error || '', s: Math.floor(job.startedAt / 1000), f: Math.floor((job.finishedAt || 0) / 1000), v: Date.now(),
    },
  );
}

/** Where to cut a block so it ends on a record boundary (never inside a quoted multi-line field). */
function findCut(buf, quotes) {
  let cut = buf.lastIndexOf(10);
  if (cut < 0 || !quotes) return cut + 1;
  const count = (from, to) => { let c = 0; for (let i = buf.indexOf(34, from); i >= 0 && i < to; i = buf.indexOf(34, i + 1)) c++; return c; };
  let odd = count(0, cut) & 1;
  const first = cut;
  for (let tries = 0; odd && tries < 500; tries++) {
    const prev = buf.lastIndexOf(10, cut - 1);
    if (prev < 0) return first + 1;
    odd ^= count(prev, cut) & 1;
    cut = prev;
  }
  return (odd ? first : cut) + 1;
}

async function run(job) {
  const stg = `stg_${job.id}`;
  job.status = 'running';
  job.startedAt = Date.now();
  await persist(job);
  await createStaging(stg, job.id, job.filename);

  const quotes = job.delimiter === ',' || job.delimiter === ';';
  const size = Math.min(WORKERS, Math.max(1, Math.ceil(job.size / BLOCK)));
  const pool = Array.from({ length: size }, () => new Worker(new URL('./worker.js', import.meta.url), { workerData: { mapping: job.mapping, delimiter: job.delimiter } }));
  const idle = [...pool];
  const waiters = [];
  let failure = null;
  const fail = (e) => { failure ||= e; while (waiters.length) waiters.shift()(); };
  const acquire = async () => {
    while (!idle.length && !failure) await new Promise((r) => waiters.push(r));
    if (failure) throw failure;
    return idle.pop();
  };

  let ins = null;
  let inChunk = 0;
  let valid = 0;
  const tm = { write: 0, merge: 0 };
  let chain = Promise.resolve(); // serializes writes to ClickHouse
  const flushChunk = async () => {
    if (!ins) return;
    let t = Date.now();
    await ins.end();
    ins = null;
    inChunk = 0;
    tm.write += Date.now() - t;
    job.phase = 'checking duplicates';
    t = Date.now();
    job.inserted += await mergeStaging(stg);
    tm.merge += Date.now() - t;
    job.duplicates = valid - job.inserted;
    job.phase = 'reading file';
  };
  const onResult = (w, r) => {
    chain = chain.then(async () => {
      job.total += r.total;
      job.invalid += r.invalid;
      valid += r.valid;
      if (r.data.length) {
        ins ||= insert(stg, DATA_COLS);
        const t = Date.now();
        const wait = ins.write(r.data);
        if (wait) await wait;
        tm.write += Date.now() - t;
        inChunk += r.valid;
        if (inChunk >= CHUNK_ROWS) await flushChunk();
      }
      idle.push(w);
      waiters.shift()?.();
    }).catch(fail);
  };
  for (const w of pool) {
    w.on('message', (r) => onResult(w, r));
    w.on('error', fail);
  }

  try {
    job.phase = 'reading file';
    let carry = null;
    let first = true;
    const dispatch = async (bytes) => {
      const block = new Uint8Array(bytes.length);
      block.set(bytes);
      const w = await acquire();
      w.postMessage({ block, skipFirst: first && job.hasHeader }, [block.buffer]);
      first = false;
    };
    for await (const chunk of fs.createReadStream(job.path, { highWaterMark: BLOCK })) {
      job.bytesRead += chunk.length;
      const buf = carry ? Buffer.concat([carry, chunk]) : chunk;
      const cut = findCut(buf, quotes);
      if (cut === 0) { carry = buf; continue; }
      carry = cut < buf.length ? Buffer.from(buf.subarray(cut)) : null;
      await dispatch(buf.subarray(0, cut));
      if (job.cancelled) throw new Error('Cancelled');
    }
    if (carry) await dispatch(carry);
    // wait for every worker to hand back its block
    while (idle.length < pool.length && !failure) await new Promise((r) => waiters.push(r));
    await chain;
    if (failure) throw failure;
    await flushChunk();
    job.duplicates = valid - job.inserted;
    console.log(`import ${job.id} ${job.filename}: ${job.total} rows in ${Date.now() - job.startedAt} ms (db write ${tm.write} ms, duplicate check + merge ${tm.merge} ms, ${pool.length} workers)`);
  } finally {
    for (const w of pool) w.terminate();
  }
}

export function enqueue({ upload, mapping, hasHeader, delimiter }) {
  const job = {
    id: nextId++, filename: upload.name, path: upload.path, size: upload.size, mapping, hasHeader, delimiter,
    status: 'queued', phase: 'waiting', bytesRead: 0, total: 0, inserted: 0, duplicates: 0, invalid: 0,
    error: '', startedAt: Date.now(), finishedAt: null,
  };
  jobs.set(job.id, job);
  withLock(async () => {
    try {
      await run(job);
      job.status = 'done';
    } catch (e) {
      job.status = 'failed';
      job.error = String(e.message || e).slice(0, 500);
    }
    job.phase = '';
    job.finishedAt = Date.now();
    await exec(`DROP TABLE IF EXISTS stg_${job.id}`).catch(() => {});
    await persist(job).catch(() => {});
    fs.promises.unlink(job.path).catch(() => {});
    setTimeout(() => jobs.delete(job.id), 60_000);
  });
  return job;
}

/** Insert hand-entered leads. Returns the number that were new. */
export function ingestLines(lines, source) {
  return withLock(async () => {
    const stg = 'stg_manual';
    await createStaging(stg, 0, source);
    const ins = insert(stg, DATA_COLS);
    const w = ins.write(lines.join(''));
    if (w) await w;
    await ins.end();
    const fresh = await mergeStaging(stg);
    await exec(`DROP TABLE IF EXISTS ${stg}`);
    return fresh;
  });
}

/** Remove everything a given import added. */
export function undoImport(id) {
  return withLock(async () => {
    await exec(`DELETE FROM lead_keys WHERE key IN (SELECT key FROM leads WHERE import_id = {id:UInt32})`, { id });
    await exec(`DELETE FROM leads WHERE import_id = {id:UInt32}`, { id });
    const [r] = await rows(`SELECT * FROM imports FINAL WHERE id = {id:UInt32}`, { id });
    if (r) {
      await exec(
        `INSERT INTO imports SELECT id, filename, 'removed', total, 0, duplicates, invalid, error, started_at, finished_at, {v:UInt64}
         FROM imports FINAL WHERE id = {id:UInt32}`,
        { id, v: Date.now() },
      );
    }
  });
}

export async function listImports() {
  const saved = await rows(
    `SELECT id, filename, status, total, inserted, duplicates, invalid, error,
            toUnixTimestamp(started_at) * 1000 AS startedAt, toUnixTimestamp(finished_at) * 1000 AS finishedAt
     FROM imports FINAL ORDER BY id DESC LIMIT 500`,
  );
  const live = [...jobs.values()];
  const liveIds = new Set(live.map((j) => j.id));
  const pub = (j) => ({
    id: j.id, filename: j.filename, status: j.status, phase: j.phase, total: j.total, inserted: j.inserted,
    duplicates: j.duplicates, invalid: j.invalid, error: j.error, startedAt: j.startedAt, finishedAt: j.finishedAt,
    progress: j.size ? Math.min(1, j.bytesRead / j.size) : 0,
  });
  return [...live.map(pub), ...saved.filter((s) => !liveIds.has(s.id))].sort((a, b) => b.id - a.id);
}

export async function initImporter() {
  const [m] = await rows(`SELECT max(id) AS m FROM imports`);
  nextId = (m?.m || 0) + 1;
  // Anything still "running" died with the previous process.
  const stale = await rows(`SELECT id FROM imports FINAL WHERE status IN ('running', 'queued')`);
  for (const s of stale) {
    await exec(
      `INSERT INTO imports SELECT id, filename, 'interrupted', total, inserted, duplicates, invalid,
         'Server restarted during import. Rows already added are kept; re-upload the file to finish (duplicates are skipped).',
         started_at, now(), {v:UInt64} FROM imports FINAL WHERE id = {id:UInt32}`,
      { id: s.id, v: Date.now() },
    );
    await exec(`DROP TABLE IF EXISTS stg_${Number(s.id)}`);
  }
}
