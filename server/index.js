import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { rows, exec, stream } from './ch.js';
import * as auth from './auth.js';
import { migrate, DATA_COLS, DEDUPE_MODE } from './schema.js';
import { DelimParser, detectDelimiter } from './parser.js';
import { analyze, TARGETS, TARGET_SET } from './detect.js';
import { makeMapper } from './normalize.js';
import { FIELDS, compile } from './filters.js';
import { createRun, listRuns, downloadRun, runParts, releaseRun, rebuildExportedSet } from './exporter.js';
import { writeZip } from './zip.js';
import { addToList, removeList, removeNumber, listScrub, checkNumber, rebuildScrubSet } from './scrub.js';
import { enqueue, jobs, listImports, initImporter, ingestLines, undoImport, withLock } from './importer.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const UPLOADS = path.join(DATA_DIR, 'uploads');
const PORT = Number(process.env.PORT || 8080);

const SELECT_COLS = `hex(key) AS id, ${DATA_COLS.join(', ')}, source_file, import_id, toString(imported_at) AS imported_at`;
const SORTABLE = new Set([...DATA_COLS.filter((c) => c !== 'extra' && c !== 'comments'), 'imported_at', 'source_file']);
const READ = { max_execution_time: 120 };

const uploads = new Map(); // id -> {path, name, size}

// ---------- helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg, status = 400) => { throw new HttpError(status, msg); };

async function readBody(req, limit = 8 << 20) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) bad('Request too large', 413); chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}
async function readJson(req) {
  const t = await readBody(req);
  try { return t ? JSON.parse(t) : {}; } catch { bad('Invalid JSON'); }
}
const hexId = (s) => (/^[0-9A-Fa-f]{32}$/.test(s) ? s.toUpperCase() : bad('Bad lead id'));

async function analyzeUpload(up, opts = {}) {
  const fd = await fs.promises.open(up.path, 'r');
  const buf = Buffer.alloc(Math.min(up.size, 512 * 1024));
  await fd.read(buf, 0, buf.length, 0);
  await fd.close();
  let txt = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (up.size > buf.length) txt = txt.slice(0, txt.lastIndexOf('\n') + 1);
  const delimiter = opts.delimiter || detectDelimiter(txt);
  const parser = new DelimParser(delimiter);
  const out = [];
  parser.feed(txt, out);
  parser.end(out);
  const a = analyze(out.slice(0, 500), opts.hasHeader);
  return {
    uploadId: up.id, name: up.name, size: up.size, delimiter, hasHeader: a.hasHeader, columns: a.columns,
    preview: out.slice(a.hasHeader ? 1 : 0, (a.hasHeader ? 1 : 0) + 8),
  };
}

// ---------- API ----------
const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

const clientIp = (req) => req.socket.remoteAddress || '';
route('POST', '/api/login', async (req, res) => {
  const ip = clientIp(req);
  if (auth.blocked(ip)) bad('Too many wrong tries. Wait 15 minutes.', 429);
  const b = await readJson(req);
  const r = auth.login(b.username, b.password, ip);
  if (!r) { await new Promise((w) => setTimeout(w, 700)); bad('Wrong user name or password', 403); }
  send(res, 200, r.me, { 'Set-Cookie': r.cookie });
});
route('POST', '/api/logout', async (req, res) => send(res, 200, { ok: true }, { 'Set-Cookie': auth.logoutCookie }));
route('GET', '/api/me', async (req, res) => send(res, 200, req.user));
route('POST', '/api/password', async (req, res) => {
  const b = await readJson(req);
  send(res, 200, { ok: true }, { 'Set-Cookie': await auth.changePassword(req.user.user, b.current, b.next) });
});

// ----- users (admin only) -----
const adminOnly = (req) => { if (req.user.role !== 'admin') bad('Only an admin can manage users.', 403); };
route('GET', '/api/users', async (req, res) => { adminOnly(req); send(res, 200, { users: auth.listUsers() }); });
route('POST', '/api/users', async (req, res) => { adminOnly(req); const b = await readJson(req); await auth.addUser(b.username, b.password, b.role); send(res, 200, { ok: true }); });
route('POST', '/api/users/:name/password', async (req, res, p) => { adminOnly(req); const b = await readJson(req); await auth.resetPassword(decodeURIComponent(p.name), b.password); send(res, 200, { ok: true }); });
route('DELETE', '/api/users/:name', async (req, res, p) => { adminOnly(req); await auth.removeUser(decodeURIComponent(p.name), req.user.user); send(res, 200, { ok: true }); });

route('GET', '/api/meta', async (req, res) => {
  send(res, 200, {
    fields: Object.entries(FIELDS).map(([key, d]) => ({ key, label: d.label, type: d.type, group: d.group, facet: !!d.facet })),
    targets: TARGETS, dedupeMode: DEDUPE_MODE,
  });
});

route('GET', '/api/stats', async (req, res) => {
  const top = (col, order = 'c DESC', where = `${col} != ''`, limit = 12) =>
    rows(`SELECT toString(${col}) AS v, count() AS c FROM leads WHERE ${where} GROUP BY ${col} ORDER BY ${order} LIMIT ${limit}`, {}, READ);
  const [tot, states, makes, years, imps] = await Promise.all([
    rows(`SELECT count() AS total, countIf(vehicle_year > 0) AS withVehicle, countIf(address1 != '') AS withAddress,
                 countIf(email != '') AS withEmail,
                 countIf(phone_n IN supp_set) AS scrubbed, countIf(phone_n IN exported_set) AS exportedLeads FROM leads`, {}, READ),
    top('state'), top('vehicle_make'), top('vehicle_year', 'vehicle_year DESC', 'vehicle_year > 0', 40),
    listImports(),
  ]);
  send(res, 200, { ...tot[0], states, makes, years, imports: imps.slice(0, 8), running: [...jobs.values()].filter((j) => j.status !== 'done' && j.status !== 'failed').length });
});

route('POST', '/api/leads/search', async (req, res) => {
  const b = await readJson(req);
  const { where, params } = compile(b.filters, b.quick, null, { fresh: !!b.fresh });
  const limit = Math.min(Math.max(parseInt(b.limit) || 50, 1), 500);
  const offset = Math.min(Math.max(parseInt(b.offset) || 0, 0), 5_000_000);
  const order = SORTABLE.has(b.sort)
    ? `ORDER BY ${b.sort} ${b.dir === 'desc' ? 'DESC' : 'ASC'}`
    : 'ORDER BY state, vehicle_make, vehicle_year, vehicle_model, zip';
  const [data, cnt] = await Promise.all([
    rows(`SELECT ${SELECT_COLS} FROM leads ${where} ${order} LIMIT ${limit} OFFSET ${offset}`, params, { ...READ, optimize_read_in_order: 1 }),
    rows(`SELECT count() AS c FROM leads ${where}`, params, READ),
  ]);
  send(res, 200, { rows: data, total: cnt[0].c });
});

route('POST', '/api/facet', async (req, res) => {
  const b = await readJson(req);
  const d = FIELDS[b.field];
  if (!d || (d.type !== 'enum' && !d.facet)) bad('Field has no value list');
  const { where, params } = compile(b.filters, b.quick, b.field, { fresh: !!b.fresh });
  let w = where;
  if (b.search) {
    params.fs = '%' + String(b.search).replace(/[\\%_]/g, '\\$&') + '%';
    w += (w ? ' AND ' : 'WHERE ') + `toString(${d.expr}) ILIKE {fs:String}`;
  }
  const order = d.type === 'number' ? 'v DESC' : 'c DESC, v ASC';
  const limit = d.type === 'number' ? 150 : 300;
  const data = await rows(`SELECT ${d.expr} AS v, count() AS c FROM leads ${w} GROUP BY v ORDER BY ${order} LIMIT ${limit}`, params, READ);
  send(res, 200, { values: data });
});

// ----- exports -----
route('POST', '/api/exports', async (req, res) => send(res, 200, await createRun(await readJson(req))));
route('GET', '/api/exports', async (req, res) => send(res, 200, { runs: await listRuns() }));
const tplParam = (url) => { const t = url.searchParams.get('template'); return t === 'all' || t === 'dialer' ? t : null; };
route('GET', '/api/exports/:id/download', async (req, res, p, url) => {
  const { stream: out, filename } = await downloadRun(parseInt(p.id), tplParam(url), parseInt(url.searchParams.get('part')) || 0);
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
  await pipeline(out, res);
});
route('GET', '/api/exports/:id/zip', async (req, res, p, url) => {
  const { filename, files } = await runParts(parseInt(p.id), tplParam(url));
  res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
  await writeZip(res, files);
});
route('DELETE', '/api/exports/:id', async (req, res, p) => { await releaseRun(parseInt(p.id)); send(res, 200, { ok: true }); });

// ----- scrub lists -----
route('GET', '/api/scrub', async (req, res) => send(res, 200, { lists: await listScrub() }));
route('GET', '/api/scrub/check', async (req, res, p, url) => send(res, 200, await checkNumber(url.searchParams.get('phone'))));
route('POST', '/api/scrub/upload', async (req, res, p, url) => send(res, 200, await addToList(url.searchParams.get('list'), req)));
route('POST', '/api/scrub/add', async (req, res) => { const b = await readJson(req); send(res, 200, await addToList(b.list, String(b.numbers || ''))); });
route('POST', '/api/scrub/remove-number', async (req, res) => { const b = await readJson(req); await removeNumber(b.phone); send(res, 200, { ok: true }); });
route('DELETE', '/api/scrub/:list', async (req, res, p) => { await removeList(decodeURIComponent(p.list)); send(res, 200, { ok: true }); });

route('GET', '/api/leads/:id', async (req, res, p) => {
  const [r] = await rows(`SELECT ${SELECT_COLS} FROM leads WHERE key = unhex({id:String}) LIMIT 1`, { id: hexId(p.id) }, READ);
  if (!r) bad('Lead not found', 404);
  const c = await checkNumber(r.phone);
  send(res, 200, { ...r, scrubLists: c.lists, exportedBefore: c.exported > 0 });
});

route('POST', '/api/leads', async (req, res) => {
  const b = await readJson(req);
  const keys = Object.keys(b).filter((k) => TARGET_SET.has(k) && k !== 'extra' && k !== 'ignore');
  const line = makeMapper(keys.map((k, i) => ({ index: i, field: k })))(keys.map((k) => String(b[k] ?? '')));
  if (!line) bad('A lead needs a phone number, or a last name plus an address.');
  const added = await ingestLines([line], 'Manual entry');
  send(res, 200, { added, duplicate: added === 0 });
});

route('DELETE', '/api/leads/:id', async (req, res, p) => {
  const id = hexId(p.id);
  await withLock(async () => {
    await exec(`DELETE FROM lead_keys WHERE key = unhex({id:String})`, { id });
    await exec(`DELETE FROM leads WHERE key = unhex({id:String})`, { id });
  });
  send(res, 200, { ok: true });
});

route('POST', '/api/uploads', async (req, res, p, url) => {
  const id = crypto.randomUUID();
  const up = { id, path: path.join(UPLOADS, id + '.dat'), name: (url.searchParams.get('name') || 'upload').replace(/[\\/]/g, '_').slice(0, 200), size: 0 };
  try {
    await pipeline(req, fs.createWriteStream(up.path));
  } catch (e) {
    fs.promises.unlink(up.path).catch(() => {});
    throw e;
  }
  up.size = (await fs.promises.stat(up.path)).size;
  if (!up.size) { fs.promises.unlink(up.path).catch(() => {}); bad('File is empty'); }
  uploads.set(id, up);
  send(res, 200, await analyzeUpload(up));
});

route('POST', '/api/uploads/:id/analyze', async (req, res, p) => {
  const up = uploads.get(p.id) || bad('Upload not found', 404);
  const b = await readJson(req);
  const delimiter = ['\t', ',', '|', ';'].includes(b.delimiter) ? b.delimiter : undefined;
  send(res, 200, await analyzeUpload(up, { delimiter, hasHeader: typeof b.hasHeader === 'boolean' ? b.hasHeader : undefined }));
});

route('DELETE', '/api/uploads/:id', async (req, res, p) => {
  const up = uploads.get(p.id);
  if (up) { uploads.delete(p.id); fs.promises.unlink(up.path).catch(() => {}); }
  send(res, 200, { ok: true });
});

route('POST', '/api/imports', async (req, res) => {
  const b = await readJson(req);
  const up = uploads.get(b.uploadId) || bad('Upload not found (it may already be importing)', 404);
  if (!Array.isArray(b.mapping)) bad('Missing column mapping');
  const mapping = b.mapping
    .filter((m) => Number.isInteger(m.index) && m.index >= 0 && TARGET_SET.has(m.field))
    .map((m) => ({ index: m.index, field: m.field, header: String(m.header || '').slice(0, 80) }));
  const fields = new Set(mapping.map((m) => m.field));
  if (!fields.has('phone') && !fields.has('alt_phone') && !((fields.has('last_name') || fields.has('full_name')) && (fields.has('address1') || fields.has('full_address')))) {
    bad('Map a Phone column, or a name plus an address, so duplicates can be detected.');
  }
  const delimiter = ['\t', ',', '|', ';'].includes(b.delimiter) ? b.delimiter : ',';
  uploads.delete(up.id);
  const job = enqueue({ upload: up, mapping, hasHeader: !!b.hasHeader, delimiter });
  send(res, 200, { id: job.id });
});

route('GET', '/api/imports', async (req, res) => send(res, 200, { imports: await listImports() }));

route('DELETE', '/api/imports/:id', async (req, res, p) => {
  const id = parseInt(p.id);
  const live = jobs.get(id);
  if (live && (live.status === 'running' || live.status === 'queued')) { live.cancelled = true; return send(res, 200, { ok: true, cancelled: true }); }
  await undoImport(id);
  send(res, 200, { ok: true });
});

route('GET', '/api/saved', async (req, res) => {
  const list = await rows(`SELECT toString(id) AS id, name, payload FROM saved_filters FINAL WHERE deleted = 0 ORDER BY name`);
  send(res, 200, { saved: list.map((s) => ({ id: s.id, name: s.name, ...JSON.parse(s.payload) })) });
});
route('POST', '/api/saved', async (req, res) => {
  const b = await readJson(req);
  const name = String(b.name || '').trim().slice(0, 80) || bad('Name required');
  const id = String(Date.now());
  await exec(`INSERT INTO saved_filters VALUES ({id:UInt64}, {n:String}, {p:String}, 0, {v:UInt64})`,
    { id, n: name, p: JSON.stringify({ filters: b.filters || [], quick: b.quick || {} }), v: Date.now() });
  send(res, 200, { id });
});
route('DELETE', '/api/saved/:id', async (req, res, p) => {
  if (!/^\d+$/.test(p.id)) bad('Bad id');
  await exec(`INSERT INTO saved_filters VALUES ({id:UInt64}, '', '{}', 1, {v:UInt64})`, { id: p.id, v: Date.now() });
  send(res, 200, { ok: true });
});

// ---------- server ----------
async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  try {
    const data = await fs.promises.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    send(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return await serveStatic(req, res, url.pathname);
    }
    req.user = auth.authed(req);
    if (url.pathname !== '/api/login' && !req.user) return send(res, 401, { error: 'Login required' });
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (m) return await r.fn(req, res, m.groups || {}, url);
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(req.method, url.pathname, e.message);
    if (res.headersSent) return res.destroy();
    send(res, e.status || 500, { error: e.message || 'Server error' });
  }
});
server.requestTimeout = 0; // multi-gigabyte uploads
server.headersTimeout = 60_000;

async function start() {
  await fs.promises.mkdir(UPLOADS, { recursive: true });
  for (const f of await fs.promises.readdir(UPLOADS)) await fs.promises.unlink(path.join(UPLOADS, f)).catch(() => {});
  for (let i = 0; ; i++) {
    try { await migrate(); break; } catch (e) {
      if (i >= 30) throw e;
      console.log('Waiting for ClickHouse...', e.message.slice(0, 80));
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const isDefault = await auth.initAuth(DATA_DIR);
  await initImporter();
  await rebuildScrubSet();
  await rebuildExportedSet();
  server.listen(PORT, () => console.log(`DataBank on http://localhost:${PORT}  (dedupe: ${DEDUPE_MODE})${isDefault ? '  Sign in with admin / admin123 and change the password.' : ''}`));
}
start().catch((e) => { console.error(e); process.exit(1); });
