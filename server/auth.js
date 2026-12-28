// Sign-in with several accounts. Accounts live in <DATA_DIR>/auth.json:
// scrypt password hashes, plus a secret used to sign session cookies.
// First start creates one admin: admin / admin123 (or APP_USER / APP_PASSWORD).
// Roles: "admin" can also manage users; "user" can do everything else.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DAYS_30 = 30 * 24 * 3600;
let file = '';
let A = null; // { secret, users: [{ user, role, salt, hash, isDefault }] }

const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
const eq = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const sign = (u, payload) => crypto.createHmac('sha256', A.secret + u.hash).update(payload).digest('hex');
const find = (name) => A.users.find((u) => u.user === String(name || '').trim().toLowerCase());
const pub = (u) => ({ user: u.user, role: u.role, defaultPassword: !!u.isDefault });

function makeUser(name, password, role, isDefault) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { user: name, role, salt, hash: hashPw(password, salt), isDefault };
}
function checkName(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(n)) throw err('User name: 2 to 32 letters, numbers, dot, dash or underscore.');
  return n;
}
function checkPassword(pw) {
  pw = String(pw ?? '');
  if (pw.length < 8) throw err('Password must be at least 8 characters.');
  if (pw === 'admin123') throw err('Choose a password other than the default.');
  return pw;
}

async function save() {
  const tmp = file + '.tmp';
  await fs.promises.writeFile(tmp, JSON.stringify(A), { mode: 0o600 });
  await fs.promises.rename(tmp, file);
}

export async function initAuth(dataDir) {
  file = path.join(dataDir, 'auth.json');
  try {
    const j = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    if (Array.isArray(j.users) && j.users.length && j.secret) A = j;
    else if (j.user && j.hash && j.salt && j.secret) { // older single-account file
      A = { secret: j.secret, users: [{ user: j.user.toLowerCase(), role: 'admin', salt: j.salt, hash: j.hash, isDefault: !!j.isDefault }] };
      await save();
    } else throw new Error('incomplete');
  } catch {
    const name = checkName(process.env.APP_USER || 'admin');
    A = { secret: crypto.randomBytes(32).toString('hex'), users: [makeUser(name, process.env.APP_PASSWORD || 'admin123', 'admin', !process.env.APP_PASSWORD)] };
    await save();
  }
  return A.users.some((u) => u.isDefault && u.role === 'admin');
}

// ----- brute-force guard: 10 wrong tries per address, then a 15 minute wait -----
const fails = new Map();
export function blocked(ip) {
  const f = fails.get(ip);
  return !!f && f.n >= 10 && Date.now() - f.t < 15 * 60_000;
}
function noteFail(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.t > 15 * 60_000) fails.set(ip, { n: 1, t: Date.now() });
  else f.n++;
  if (fails.size > 10_000) fails.clear();
}

function cookie(u) {
  const exp = Math.floor(Date.now() / 1000) + DAYS_30;
  const payload = `${u.user}.${exp}`;
  return `db_auth=${payload}.${sign(u, payload)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DAYS_30}`;
}
export const logoutCookie = 'db_auth=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';

/** Returns { cookie, me } on success, null on wrong credentials. */
export function login(name, password, ip) {
  const u = find(name);
  // Hash even when the user is unknown, so the response time does not reveal which names exist.
  const ok = eq(hashPw(password ?? '', u ? u.salt : '00'), u ? u.hash : 'x');
  if (!u || !ok) { noteFail(ip); return null; }
  fails.delete(ip);
  return { cookie: cookie(u), me: pub(u) };
}

/** The signed-in account for a request, or null. */
export function authed(req) {
  const m = /(?:^|;\s*)db_auth=([a-z0-9._-]{2,32})\.(\d+)\.([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m || Number(m[2]) <= Date.now() / 1000) return null;
  const u = find(m[1]);
  return u && eq(m[3], sign(u, `${m[1]}.${m[2]}`)) ? pub(u) : null;
}

/** Change your own password. Your other sessions are signed out; returns a fresh cookie. */
export async function changePassword(name, current, next) {
  const u = find(name) || (() => { throw err('Account not found.', 404); })();
  if (!eq(hashPw(current ?? '', u.salt), u.hash)) throw err('Current password is wrong.');
  next = checkPassword(next);
  u.salt = crypto.randomBytes(16).toString('hex');
  u.hash = hashPw(next, u.salt);
  u.isDefault = false;
  await save();
  return cookie(u);
}

// ----- user management (admin only; the routes check the role) -----
export const listUsers = () => A.users.map(pub);

export async function addUser(name, password, role) {
  const n = checkName(name);
  if (find(n)) throw err('That user name is already taken.');
  A.users.push(makeUser(n, checkPassword(password), role === 'admin' ? 'admin' : 'user', false));
  await save();
}

/** Admin sets a new password for someone. That person is signed out everywhere. */
export async function resetPassword(name, password) {
  const u = find(name) || (() => { throw err('User not found.', 404); })();
  const pw = checkPassword(password);
  u.salt = crypto.randomBytes(16).toString('hex');
  u.hash = hashPw(pw, u.salt);
  u.isDefault = false;
  await save();
}

export async function removeUser(name, actingUser) {
  const u = find(name) || (() => { throw err('User not found.', 404); })();
  if (u.user === actingUser) throw err('You cannot remove your own account.');
  if (u.role === 'admin' && A.users.filter((x) => x.role === 'admin').length <= 1) throw err('This is the only admin. Add another admin first.');
  A.users = A.users.filter((x) => x !== u);
  await save();
}
