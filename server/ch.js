// Minimal ClickHouse HTTP client (no dependencies).
import http from 'node:http';

const base = new URL(process.env.CLICKHOUSE_URL || 'http://127.0.0.1:8123');
export const DB = process.env.CLICKHOUSE_DB || 'databank';
const auth = {
  'X-ClickHouse-User': process.env.CLICKHOUSE_USER || 'default',
  'X-ClickHouse-Key': process.env.CLICKHOUSE_PASSWORD || '',
};
const agent = new http.Agent({ keepAlive: true, maxSockets: 32 });

const escStr = (s) => String(s).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r');

function escParam(v) {
  if (Array.isArray(v)) {
    return '[' + v.map((x) => (typeof x === 'number' ? String(x) : "'" + escStr(x).replace(/'/g, "\\'") + "'")).join(',') + ']';
  }
  return escStr(v);
}

function open(query, { params = {}, settings = {}, queryInUrl = false, noDb = false } = {}) {
  const u = new URL(base);
  if (!noDb) u.searchParams.set('database', DB);
  for (const [k, v] of Object.entries(params)) u.searchParams.set('param_' + k, escParam(v));
  for (const [k, v] of Object.entries(settings)) u.searchParams.set(k, String(v));
  if (queryInUrl) u.searchParams.set('query', query);
  const req = http.request(u, { method: 'POST', agent, headers: auth });
  const done = new Promise((resolve, reject) => {
    req.on('error', reject);
    req.on('response', (res) => {
      if (res.statusCode === 200) return resolve(res);
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (b += d));
      res.on('end', () => reject(new Error('ClickHouse: ' + b.slice(0, 1500))));
    });
  });
  return { req, done };
}

/** Run a query, resolve with the raw response stream. */
export function stream(query, opts) {
  const { req, done } = open(query, opts);
  req.end(query);
  return done;
}

export async function text(query, opts) {
  const res = await stream(query, opts);
  res.setEncoding('utf8');
  let b = '';
  for await (const d of res) b += d;
  return b;
}

/** Run a SELECT, resolve with an array of row objects. */
export async function rows(query, params = {}, settings = {}) {
  const t = await text(query + ' FORMAT JSON', {
    params,
    settings: { output_format_json_quote_64bit_integers: 0, ...settings },
  });
  return JSON.parse(t).data;
}

export const exec = (query, params = {}, settings = {}, extra = {}) => text(query, { params, settings, ...extra });

/** Streaming TabSeparated insert. write() resolves when it is safe to write more. */
export function insert(table, columns) {
  const { req, done } = open(`INSERT INTO ${table} (${columns.join(',')}) FORMAT TabSeparated`, { queryInUrl: true });
  let failed = null;
  done.catch((e) => (failed = e));
  return {
    write(s) {
      if (failed) throw failed;
      if (req.write(s)) return null;
      return Promise.race([new Promise((r) => req.once('drain', r)), done.then(() => {})]);
    },
    async end() {
      req.end();
      const res = await done;
      res.resume();
    },
  };
}
