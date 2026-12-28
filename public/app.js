// DataBank front end. No framework, no build step.
const $ = (s, el = document) => el.querySelector(s);
const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'open', 'multiple', 'hidden']);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return el;
}
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const fmtPhone = (p) => (/^\d{10}$/.test(p) ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : p || '');
const fmtBytes = (b) => (b > 1 << 30 ? (b / (1 << 30)).toFixed(2) + ' GB' : b > 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : Math.ceil(b / 1024) + ' KB');
const fmtTime = (ms) => (ms ? new Date(ms).toLocaleString() : '');
const fmtDur = (ms) => (ms < 1000 ? '<1s' : ms < 60000 ? Math.round(ms / 1000) + 's' : Math.floor(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's');
const leadName = (r) => [r.first_name, r.last_name].filter(Boolean).join(' ') || fmtPhone(r.phone) || '(no name)';

let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), err ? 6000 : 3000);
}

// ---------- dialog ----------
const dlg = $('#dlg');
dlg.setAttribute('closedby', 'any');
function openDialog({ title, body, actions = [] }) {
  $('#dlg-title').textContent = title;
  $('#dlg-body').replaceChildren(body);
  $('#dlg-actions').replaceChildren(
    ...actions.map((a) => h('button', {
      type: 'button', class: a.primary ? 'btn primary' : 'btn',
      onclick: async (e) => {
        e.target.disabled = true;
        try { if ((await a.onClick?.()) !== false) dlg.close(); } catch (err) { toast(err.message, true); }
        e.target.disabled = false;
      },
    }, a.label)),
    h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, actions.length ? 'Cancel' : 'Close'),
  );
  dlg.showModal();
}
const confirmDialog = (title, text, label, onClick) => openDialog({ title, body: h('p', {}, text), actions: [{ label, primary: true, onClick }] });

// ---------- api ----------
async function api(path, body, method) {
  const res = await fetch(path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { await login(); return api(path, body, method); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
let loginPromise = null;
function login() {
  loginPromise ||= new Promise((resolve) => {
    const user = h('input', { type: 'text', autocomplete: 'username', value: 'admin' });
    const pw = h('input', { type: 'password', autocomplete: 'current-password' });
    let done = false;
    const submit = async () => {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user.value, password: pw.value }) });
      if (!r.ok) { toast((await r.json().catch(() => ({}))).error || 'Sign in failed', true); pw.select(); return false; }
      done = true;
      loginPromise = null;
      dlg.removeEventListener('close', reopen);
      dlg.close();
      resolve();
      showAccount(await r.json());
      return false;
    };
    const reopen = () => { if (!done) show(); };   // signing in is required: the box comes back if dismissed
    const show = () => {
      openDialog({ title: 'Sign In to DataBank', body: h('div', { class: 'formgrid', style: 'grid-template-columns:1fr' }, h('label', {}, 'User name', user), h('label', {}, 'Password', pw)), actions: [{ label: 'Sign In', primary: true, onClick: submit }] });
      pw.onkeydown = user.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit().catch((err) => toast(err.message, true)); } };
      pw.focus();
    };
    dlg.addEventListener('close', reopen);
    show();
  });
  return loginPromise;
}

function showAccount(me) {
  S.me = me;
  $('#acct-user').textContent = me.user;
  $('#lnk-users-wrap').hidden = me.role !== 'admin';
  $('#warn').hidden = !me.defaultPassword;
  if (me.defaultPassword && !dlg.open) passwordDialog(true);
}

function passwordDialog(first) {
  const cur = h('input', { type: 'password', autocomplete: 'current-password', value: first ? 'admin123' : '' });
  const n1 = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  const n2 = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  openDialog({
    title: 'Change Password',
    body: h('div', {},
      first ? h('p', { class: 'note' }, 'You are using the default password admin123. Anyone who knows this software knows it. Set your own now.') : null,
      h('div', { class: 'formgrid', style: 'grid-template-columns:1fr' }, h('label', {}, 'Current password', cur), h('label', {}, 'New password (8 characters or more)', n1), h('label', {}, 'New password again', n2))),
    actions: [{ label: 'Change Password', primary: true, onClick: async () => {
      if (n1.value !== n2.value) { toast('The two new passwords do not match.', true); return false; }
      await api('/api/password', { current: cur.value, next: n1.value });
      $('#warn').hidden = true;
      toast('Password changed. Other devices are signed out.');
    } }],
  });
  n1.focus();
}

// ---------- state ----------
const S = { fresh: true, meta: null, filters: [], quick: {}, sort: null, dir: 'asc', offset: 0, limit: 50, total: 0, uploads: [], stats: null };
const field = (k) => S.meta.fields.find((f) => f.key === k);
const OPS = {
  enum: [['in', 'is any of'], ['not_in', 'is none of'], ['empty', 'is blank'], ['not_empty', 'is filled']],
  number: [['between', 'from / to'], ['empty', 'is unknown'], ['not_empty', 'is known']],
  text: [['contains', 'contains'], ['starts', 'starts with'], ['eq', 'is exactly'], ['in', 'any of list'], ['empty', 'is blank'], ['not_empty', 'is filled']],
  date: [['between', 'from / to'], ['empty', 'is blank'], ['not_empty', 'is filled']],
};
const main = $('#main');

function describe(f) {
  const d = field(f.field);
  const v = (x) => (x === '' ? '(blank)' : x);
  switch (f.op) {
    case 'in': case 'not_in': {
      const vals = f.values || [];
      if (!vals.length) return null;
      const shown = vals.slice(0, 4).map(v).join(', ') + (vals.length > 4 ? ` +${vals.length - 4} more` : '');
      return `${d.label} ${f.op === 'in' ? 'is' : 'is not'} ${shown}`;
    }
    case 'between':
      if (f.from && f.to) return f.from === f.to ? `${d.label} is ${f.from}` : `${d.label} from ${f.from} to ${f.to}`;
      if (f.from) return `${d.label} from ${f.from}`;
      if (f.to) return `${d.label} up to ${f.to}`;
      return null;
    case 'contains': return f.value ? `${d.label} contains "${f.value}"` : null;
    case 'starts': return f.value ? `${d.label} starts with "${f.value}"` : null;
    case 'eq': return f.value ? `${d.label} is "${f.value}"` : null;
    case 'empty': return `${d.label} is blank`;
    case 'not_empty': return `${d.label} is filled`;
  }
  return null;
}

// ---------- sidebar ----------
async function refreshStats() {
  try {
    S.stats = await api('/api/stats');
    $('#side-status').replaceChildren(
      h('div', { class: 'stat-big' }, fmt(S.stats.total)),
      h('div', { class: 'muted' }, 'leads in bank'),
      S.stats.running ? h('div', { style: 'margin-top:.3rem' }, h('a', { href: '#import' }, `${S.stats.running} import${S.stats.running > 1 ? 's' : ''} running…`)) : '',
    );
  } catch (e) {
    $('#side-status').textContent = e.message;
  }
}
function renderRecent() {
  const list = JSON.parse(localStorage.getItem('db_recent') || '[]');
  $('#side-recent').replaceChildren(...(list.length ? list.map((r) => h('li', {}, h('a', { href: '#lead/' + r.id }, r.name))) : [h('li', { class: 'muted' }, 'Nothing yet')]));
}
function addRecent(r) {
  const list = JSON.parse(localStorage.getItem('db_recent') || '[]').filter((x) => x.id !== r.id);
  list.unshift({ id: r.id, name: leadName(r) });
  localStorage.setItem('db_recent', JSON.stringify(list.slice(0, 8)));
  renderRecent();
}
async function renderSaved() {
  const { saved } = await api('/api/saved');
  $('#side-saved').replaceChildren(...(saved.length ? saved.map((s) => h('li', {},
    h('button', { class: 'del', title: 'Remove list', 'aria-label': `Remove list ${s.name}`, onclick: () => confirmDialog('Remove List', `Remove the saved list "${s.name}"? Leads are not affected.`, 'Remove', async () => { await api('/api/saved/' + s.id, null, 'DELETE'); renderSaved(); }) }, '×'),
    h('a', { href: '#leads', onclick: () => { S.filters = structuredClone(s.filters || []); S.quick = { ...(s.quick || {}) }; S.offset = 0; if (location.hash === '#leads') route(); } }, s.name),
  )) : [h('li', { class: 'muted' }, 'Save a filter to see it here')]));
}
$('#side-search').addEventListener('submit', (e) => {
  e.preventDefault();
  S.quick = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  S.offset = 0;
  if (location.hash === '#leads') route(); else location.hash = '#leads';
});
for (const id of ['#side-new', '#lnk-new']) $(id).addEventListener('click', (e) => { e.preventDefault(); newLeadDialog(); });
$('#lnk-password').addEventListener('click', (e) => { e.preventDefault(); passwordDialog(false); });
$('#warn-change').addEventListener('click', (e) => { e.preventDefault(); passwordDialog(true); });
$('#lnk-logout').addEventListener('click', async (e) => { e.preventDefault(); await fetch('/api/logout', { method: 'POST' }); location.reload(); });
$('#lnk-refresh').addEventListener('click', (e) => { e.preventDefault(); refreshStats(); route(); });

// ---------- home ----------
function goFilter(fieldKey, value) {
  const d = field(fieldKey);
  S.filters = [d.type === 'number' ? { field: fieldKey, op: 'between', from: String(value), to: String(value) } : { field: fieldKey, op: 'in', values: [value] }];
  S.quick = {};
  S.offset = 0;
  location.hash = '#leads';
}
function statTable(title, rows, fieldKey, colName) {
  const max = Math.max(1, ...rows.map((r) => r.c));
  return h('div', {},
    h('h2', { class: 'bar' }, title),
    h('div', { class: 'section' }, rows.length ? h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, colName), h('th', { scope: 'col', class: 'num' }, 'Leads'), h('th', { scope: 'col' }, ''))),
      h('tbody', {}, rows.map((r) => h('tr', {},
        h('td', {}, h('a', { href: '#leads', onclick: (e) => { e.preventDefault(); goFilter(fieldKey, r.v); } }, r.v)),
        h('td', { class: 'num' }, fmt(r.c)),
        h('td', { style: 'width:45%' }, h('span', { class: 'meter', style: `width:${Math.max(1, (r.c / max) * 100)}%` })),
      ))),
    ) : h('div', { class: 'empty' }, 'No data yet')),
  );
}
async function viewHome() {
  main.replaceChildren(h('div', { class: 'title' }, h('h1', {}, 'Lead Bank Home')), h('div', { class: 'empty' }, 'Loading…'));
  await refreshStats();
  const st = S.stats;
  if (!st) return;
  main.replaceChildren(
    h('div', { class: 'title' }, h('h1', {}, 'Lead Bank Home'), h('a', { href: '#leads' }, 'Go to Lead List'), h('a', { href: '#import' }, 'Import a File')),
    h('h2', { class: 'bar' }, 'Bank Summary'),
    h('div', { class: 'section' }, h('div', { class: 'kpis' },
      h('div', {}, h('b', {}, fmt(st.total)), 'Unique leads'),
      h('div', {}, h('b', {}, fmt(st.withVehicle)), 'With car year'),
      h('div', {}, h('b', {}, fmt(st.withAddress)), 'With address'),
      h('div', {}, h('b', {}, fmt(st.withEmail)), 'With email'),
      h('div', {}, h('b', {}, fmt(st.scrubbed)), h('a', { href: '#scrub' }, 'On scrub lists')),
      h('div', {}, h('b', {}, fmt(st.exportedLeads)), h('a', { href: '#exports' }, 'Already exported')),
    )),
    st.total === 0 ? h('div', { class: 'empty' }, 'The bank is empty. ', h('a', { href: '#import' }, 'Import your first file'), '.') : h('div', { class: 'cols' },
      statTable('Top States', st.states, 'state', 'State'),
      statTable('Top Car Makes', st.makes, 'vehicle_make', 'Make'),
      statTable('Car Years', st.years, 'vehicle_year', 'Year'),
    ),
    h('h2', { class: 'bar', style: 'margin-top:.8rem' }, 'Recent Imports'),
    h('div', { class: 'section' }, importsTable(st.imports, false)),
  );
}

// ---------- leads list ----------
let cards = [];
let refreshTimer;
let searchSeq = 0;
const resultsHost = h('div', {});
const activeHost = h('div', {});

function changed(source) {
  S.offset = 0;
  renderActive();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    loadResults();
    for (const c of cards) if (c !== source || c.always) c.reload?.();
  }, 250);
}

function renderActive() {
  const tags = [];
  for (const [k, v] of Object.entries(S.quick)) {
    tags.push(h('span', { class: 'tag' }, `Search ${k.replace('_', ' ')}: ${v}`, h('button', { 'aria-label': 'Remove', onclick: () => { delete S.quick[k]; changed(); } }, '×')));
  }
  S.filters.forEach((f) => {
    const t = describe(f);
    if (t) tags.push(h('span', { class: 'tag' }, t, h('button', { 'aria-label': `Remove filter: ${t}`, onclick: () => removeFilter(f) }, '×')));
  });
  activeHost.replaceChildren(tags.length ? h('div', { class: 'active' }, h('b', {}, 'Active filters:'), tags) : '');
}

function removeFilter(f) {
  S.filters = S.filters.filter((x) => x !== f);
  viewLeads();
}
function addFilter(key) {
  const d = field(key);
  const f = { field: key, op: OPS[d.type][0][0], values: [], value: '', from: '', to: '' };
  S.filters.push(f);
  viewLeads();
  document.getElementById('card-' + (S.filters.length - 1))?.querySelector('input, select')?.focus();
}

function filterCard(f, idx) {
  const d = field(f.field);
  const card = { reload: null };
  const body = h('div', { class: 'cbody' });
  const opSel = h('select', { 'aria-label': `${d.label} condition`, onchange: () => { f.op = opSel.value; draw(); changed(card); } },
    OPS[d.type].map(([v, l]) => h('option', { value: v, selected: v === f.op }, l)));

  function drawEnum() {
    const list = h('div', { class: 'vals' }, h('div', { class: 'empty' }, 'Loading…'));
    const search = h('input', { type: 'search', placeholder: `Find ${d.label.toLowerCase()}…`, 'aria-label': `Find ${d.label}` });
    let seq = 0;
    let t;
    card.reload = async () => {
      const my = ++seq;
      try {
        const { values } = await api('/api/facet', { field: f.field, filters: S.filters, quick: S.quick, fresh: S.fresh, search: search.value.trim() });
        if (my !== seq) return;
        const have = new Set(values.map((x) => x.v));
        const rowsList = [...f.values.filter((v) => !have.has(v)).map((v) => ({ v, c: null })), ...values];
        rowsList.sort((a, b) => f.values.includes(b.v) - f.values.includes(a.v));
        list.replaceChildren(...(rowsList.length ? rowsList.map((r) => {
          const on = f.values.includes(r.v);
          return h('label', { class: on ? 'on' : '' },
            h('input', { type: 'checkbox', checked: on, onchange: (e) => {
              if (e.target.checked) f.values.push(r.v); else f.values = f.values.filter((x) => x !== r.v);
              e.target.parentElement.className = e.target.checked ? 'on' : '';
              changed(card);
            } }),
            h('span', {}, r.v === '' ? '(blank)' : r.v), h('span', { class: 'n' }, r.c == null ? '' : fmt(r.c)));
        }) : [h('div', { class: 'empty' }, 'No values')]));
      } catch (e) { list.replaceChildren(h('div', { class: 'empty' }, e.message)); }
    };
    search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(card.reload, 250); });
    body.replaceChildren(search, list, h('div', { class: 'hint' }, 'Click values to pick them. Counts follow your other filters.'));
    card.reload();
  }

  function drawRange(type) {
    const mk = (prop, label) => h('input', {
      type, value: f[prop], 'aria-label': `${d.label} ${label}`, placeholder: type === 'number' ? 'any' : '',
      oninput: (e) => { f[prop] = e.target.value; paint?.(); changed(card); },
    });
    const from = mk('from', 'from');
    const to = mk('to', 'to');
    let paint = null;
    const kids = [h('div', { class: 'range' }, h('span', {}, 'From'), from, h('span', {}, 'To'), to)];
    if (d.facet) {
      const chips = h('div', { class: 'years' }, h('span', { class: 'muted' }, 'Loading…'));
      let buttons = [];
      paint = () => {
        const a = f.from === '' ? -Infinity : +f.from;
        const b = f.to === '' ? Infinity : +f.to;
        const any = f.from !== '' || f.to !== '';
        for (const [v, el] of buttons) el.setAttribute('aria-pressed', String(any && v >= a && v <= b));
      };
      const click = (v) => {
        const a = f.from === '' ? null : +f.from;
        const b = f.to === '' ? null : +f.to;
        if (a === v && b === v) { f.from = ''; f.to = ''; }            // click the only picked year: clear
        else if (a == null || b == null || a !== b) { f.from = String(v); f.to = String(v); } // start a new pick
        else { f.from = String(Math.min(a, v)); f.to = String(Math.max(b, v)); }             // second click: make a range
        from.value = f.from; to.value = f.to;
        paint();
        changed(card);
      };
      card.reload = async () => {
        try {
          const { values } = await api('/api/facet', { field: f.field, filters: S.filters, quick: S.quick, fresh: S.fresh });
          buttons = values.filter((x) => x.v > 0).map((x) => [x.v, h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: () => click(x.v) }, String(x.v), h('span', { class: 'n' }, fmt(x.c)))]);
          chips.replaceChildren(...(buttons.length ? buttons.map((b) => b[1]) : [h('span', { class: 'muted' }, 'No values')]));
          paint();
        } catch (e) { chips.replaceChildren(h('span', { class: 'muted' }, e.message)); }
      };
      kids.push(chips, h('div', { class: 'hint' }, 'Click one year, then another to select everything between. Click a single picked year again to clear.'));
      card.reload();
    } else {
      kids.push(h('div', { class: 'hint' }, 'Fill one side only for "from" or "up to".'));
    }
    body.replaceChildren(...kids);
  }

  function drawText() {
    if (f.op === 'in') {
      body.replaceChildren(
        h('textarea', { rows: 5, 'aria-label': `${d.label} list`, placeholder: 'One per line, or comma separated', value: f.values.join('\n'),
          oninput: (e) => { f.values = e.target.value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean); changed(card); } }),
        h('div', { class: 'hint' }, 'Paste a list, for example zip codes or phone numbers.'));
    } else {
      body.replaceChildren(h('input', { type: 'text', value: f.value, 'aria-label': `${d.label} value`, oninput: (e) => { f.value = e.target.value.trim(); changed(card); } }));
    }
  }

  function draw() {
    card.reload = null;
    card.always = false;
    if (f.op === 'empty' || f.op === 'not_empty') body.replaceChildren(h('div', { class: 'muted' }, 'No value needed.'));
    else if (d.type === 'enum') drawEnum();
    else if (d.type === 'number') drawRange('number');
    else if (d.type === 'date') drawRange('date');
    else drawText();
  }
  draw();

  card.el = h('section', { class: 'card' + (d.facet ? ' wide' : ''), id: 'card-' + idx, 'aria-label': `${d.label} filter` },
    h('header', {}, d.label, opSel, h('button', { class: 'x', title: 'Remove filter', 'aria-label': `Remove ${d.label} filter`, onclick: () => removeFilter(f) }, '×')),
    body);
  return card;
}

const COLS = [
  ['last_name', 'Name'], ['phone', 'Phone'], ['vehicle_year', 'Year'], ['vehicle_make', 'Make'], ['vehicle_model', 'Model'],
  ['address1', 'Address'], ['city', 'City'], ['state', 'State'], ['zip', 'Zip'], ['status', 'Status'], ['list_id', 'List'], ['source_file', 'Source'],
];

async function loadResults() {
  const my = ++searchSeq;
  const countEl = $('#res-count');
  if (countEl) countEl.textContent = 'Searching…';
  try {
    const t0 = performance.now();
    const r = await api('/api/leads/search', { filters: S.filters, quick: S.quick, fresh: S.fresh, sort: S.sort, dir: S.dir, offset: S.offset, limit: S.limit });
    if (my !== searchSeq) return;
    S.total = r.total;
    const ms = Math.round(performance.now() - t0);
    if (countEl) countEl.textContent = `${fmt(r.total)} lead${r.total === 1 ? '' : 's'} match (${ms} ms)`;
    const first = r.total ? S.offset + 1 : 0;
    const last = S.offset + r.rows.length;
    $('#res-pager')?.replaceChildren(
      h('button', { type: 'button', disabled: S.offset === 0, onclick: () => { S.offset = Math.max(0, S.offset - S.limit); loadResults(); } }, '‹ Previous'),
      h('span', {}, `${fmt(first)} – ${fmt(last)} of ${fmt(r.total)}`),
      h('button', { type: 'button', disabled: last >= r.total, onclick: () => { S.offset += S.limit; loadResults(); } }, 'Next ›'),
    );
    const th = ([key, label]) => h('th', { scope: 'col', 'aria-sort': S.sort === key ? (S.dir === 'asc' ? 'ascending' : 'descending') : null },
      h('button', { type: 'button', onclick: () => { if (S.sort === key) { if (S.dir === 'asc') S.dir = 'desc'; else { S.sort = null; S.dir = 'asc'; } } else { S.sort = key; S.dir = 'asc'; } S.offset = 0; loadResults(); } },
        label, S.sort === key ? (S.dir === 'asc' ? ' ▲' : ' ▼') : ''));
    resultsHost.replaceChildren(r.rows.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, COLS.map(th))),
      h('tbody', {}, r.rows.map((x) => h('tr', {},
        h('td', {}, h('a', { href: '#lead/' + x.id }, leadName(x))),
        h('td', {}, fmtPhone(x.phone)),
        h('td', { class: 'num' }, x.vehicle_year || ''),
        h('td', {}, x.vehicle_make), h('td', {}, x.vehicle_model),
        h('td', {}, x.address1), h('td', {}, x.city), h('td', {}, x.state), h('td', {}, x.zip),
        h('td', {}, x.status), h('td', {}, x.list_id), h('td', {}, x.source_file),
      ))),
    )) : h('div', { class: 'empty' }, S.filters.length || Object.keys(S.quick).length ? 'No leads match these filters.' : 'The bank is empty. Import a file to begin.'));
  } catch (e) {
    if (my !== searchSeq) return;
    if (countEl) countEl.textContent = 'Search failed';
    resultsHost.replaceChildren(h('div', { class: 'empty' }, e.message));
  }
}

function viewLeads() {
  const groups = {};
  for (const f of S.meta.fields) (groups[f.group] ||= []).push(f);
  cards = S.filters.map((f, i) => filterCard(f, i));
  main.replaceChildren(
    h('div', { class: 'title' }, h('h1', {}, 'Lead List'), h('span', { class: 'muted' }, 'Add one or more filters, then export the result.')),
    activeHost,
    h('h2', { class: 'bar' }, 'Filters', h('span', { class: 'grow' }),
      h('button', { type: 'button', onclick: saveListDialog }, 'Save as Favorite List'),
      h('button', { type: 'button', onclick: () => { S.filters = []; S.quick = {}; $('#side-search').reset(); viewLeads(); } }, 'Clear All')),
    h('div', { class: 'section' }, h('div', { class: 'inner' },
      Object.entries(groups).map(([g, fs]) => h('div', { class: 'addrow' }, h('span', { class: 'grp' }, g),
        h('span', {}, fs.map((f) => h('button', { type: 'button', class: 'chip', title: `Add a ${f.label} filter`, onclick: () => addFilter(f.key) }, '+ ' + f.label))))),
      cards.length ? h('div', { class: 'cards' }, cards.map((c) => c.el)) : h('div', { class: 'hint' }, 'Click a field above to filter by it. Filters combine: every filter must match.'),
    )),
    h('h2', { class: 'bar' }, 'Leads', h('span', { class: 'count', id: 'res-count' }), h('span', { class: 'grow' }),
      h('label', { class: 'count', title: 'Numbers on scrub lists are always hidden' }, h('input', { type: 'checkbox', checked: S.fresh, onchange: (e) => { S.fresh = e.target.checked; changed(); } }), ' Hide numbers already exported'),
      h('span', { class: 'pager', id: 'res-pager' }),
      h('button', { type: 'button', onclick: exportDialog }, 'Export…')),
    h('div', { class: 'section' }, resultsHost),
  );
  renderActive();
  loadResults();
}

const EXPORT_COLS = [['phone', 'Phone'], ['alt_phone', 'Alt Phone'], ['title', 'Title'], ['first_name', 'First Name'], ['middle_initial', 'MI'], ['last_name', 'Last Name'],
  ['address1', 'Address'], ['address2', 'Address 2'], ['city', 'City'], ['state', 'State'], ['zip', 'Zip'], ['country', 'Country'], ['email', 'Email'], ['gender', 'Gender'], ['dob', 'DOB'],
  ['vehicle_year', 'Car Year'], ['vehicle_make', 'Car Make'], ['vehicle_model', 'Car Model'], ['vin', 'VIN'], ['mileage', 'Mileage'],
  ['status', 'Status'], ['list_id', 'List ID'], ['vendor_lead_code', 'Vendor Code'], ['source_id', 'Source ID'], ['called_count', 'Called Count'], ['entry_date', 'Entry Date'], ['last_call', 'Last Call'],
  ['owner', 'Owner'], ['agent', 'Agent'], ['comments', 'Comments'], ['extra', 'Extra Fields'], ['source_file', 'Source File'], ['imported_at', 'Imported On']];

function exportDialog() {
  if (!S.total) return toast('Nothing to export.', true);
  const name = h('input', { type: 'text', maxlength: 80, style: 'width:16rem', placeholder: 'optional, e.g. Monday TX batch' });
  const qty = h('input', { type: 'number', min: 1, style: 'width:9rem', placeholder: 'all' });
  const partsIn = h('input', { type: 'number', min: 1, max: 500, value: '1', style: 'width:5rem' });
  const partsHint = h('span', { class: 'muted' });
  const tplDialer = h('input', { type: 'radio', name: 'tpl', checked: true });
  const tplAll = h('input', { type: 'radio', name: 'tpl' });
  const boxes = EXPORT_COLS.map(([k]) => [k, h('input', { type: 'checkbox', checked: true })]);
  const colsBox = h('div', { class: 'formgrid', style: 'grid-template-columns:repeat(3,1fr)', hidden: true }, boxes.map(([, box], i) => h('label', {}, box, ' ', EXPORT_COLS[i][1])));
  tplAll.addEventListener('change', () => (colsBox.hidden = false));
  tplDialer.addEventListener('change', () => (colsBox.hidden = true));

  // ----- split: choose one field, type a percent next to its values -----
  const splitFields = ['status', 'vehicle_make', 'vehicle_model', 'vehicle_year', 'state', 'list_id', 'source_file'].map(field).filter(Boolean);
  let splitKey = null;
  let splitRows = [];   // { value, avail, input, out }
  const custom = [];    // combination rows
  const splitHost = h('div', {});
  const summary = h('div', { class: 'note' });
  const need = () => Math.floor(Number(qty.value) || 0);

  const update = () => {
    const q = need();
    const np = Math.floor(Number(partsIn.value) || 1);
    const total = q || S.total;
    partsHint.className = np > 500 || np > total ? 'short' : 'muted';
    partsHint.textContent = np <= 1 ? ' 1 = one file' : np > 500 ? ' 500 files at most' : np > total ? ' more files than numbers' : ` ${fmt(np)} files of ${total % np ? 'about ' : ''}${fmt(Math.floor(total / np))} numbers each, in one zip`;
    let sum = 0;
    for (const r of splitRows) {
      const p = Number(r.input.value) || 0;
      sum += p;
      const n = Math.round((q * p) / 100);
      const short = q > 0 && n > r.avail;
      r.out.className = short ? 'short' : '';
      r.out.textContent = !p ? '' : !q ? `${p}%` : `${fmt(n)} numbers` + (short ? ` (only ${fmt(r.avail)} available)` : '');
    }
    for (const c of custom) sum += Number(c.pct.value) || 0;
    const rest = Math.max(0, 100 - sum);
    summary.className = sum > 100 || (sum > 0 && !q) ? 'note short' : 'note';
    summary.textContent = !sum ? 'No split set: the numbers are picked at random from all matching leads.'
      : sum > 100 ? `You typed ${sum}% in total. Lower it to 100% or less.`
      : !q ? 'Type how many numbers you need at the top, then the split can be worked out.'
      : `Total ${sum}%.` + (rest ? ` The other ${rest}% (${fmt(Math.round((q * rest) / 100))} numbers) is picked at random from the remaining matching leads.` : ' The whole export follows your split.');
  };

  const chips = splitFields.map((f) => h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: () => choose(f.key) }, f.label));
  const noneChip = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'true', onclick: () => choose(null) }, 'No split');
  async function choose(key) {
    splitKey = key;
    splitRows = [];
    noneChip.setAttribute('aria-pressed', String(!key));
    chips.forEach((c, i) => c.setAttribute('aria-pressed', String(splitFields[i].key === key)));
    if (!key) { splitHost.replaceChildren(); update(); return; }
    const f = field(key);
    splitHost.replaceChildren(h('div', { class: 'muted' }, 'Loading…'));
    try {
      const { values } = await api('/api/facet', { field: key, filters: S.filters, quick: S.quick, fresh: S.fresh });
      if (splitKey !== key) return;
      splitRows = values.filter((x) => x.v !== '' && x.v !== 0).slice(0, 100).map((x) => ({
        value: String(x.v), avail: x.c,
        input: h('input', { type: 'number', min: 0, max: 100, style: 'width:4.5rem', 'aria-label': `Percent for ${x.v}`, oninput: update }),
        out: h('span', {}),
      }));
      splitHost.replaceChildren(splitRows.length ? h('div', { class: 'vals', style: 'max-height:14rem' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, f.label), h('th', { scope: 'col', class: 'num' }, 'Available'), h('th', { scope: 'col' }, 'Share'), h('th', { scope: 'col' }, 'You get'))),
        h('tbody', {}, splitRows.map((r) => h('tr', {}, h('td', {}, r.value), h('td', { class: 'num' }, fmt(r.avail)), h('td', {}, r.input, ' %'), h('td', {}, r.out)))),
      )) : h('div', { class: 'muted' }, `No ${f.label} values in the matching leads.`));
    } catch (e) { splitHost.replaceChildren(h('div', { class: 'short' }, e.message)); }
    update();
  }

  // ----- combination rows (make + model + year in one share) -----
  const comboFields = S.meta.fields.filter((f) => f.type === 'enum' || f.type === 'number');
  const comboHost = h('div', {});
  const addCombo = () => {
    const c = { pct: h('input', { type: 'number', min: 1, max: 100, 'aria-label': 'Percent', oninput: update }), conds: [] };
    const condsHost = h('span', {});
    const addCond = (key) => {
      const sel = h('select', { 'aria-label': 'Field' }, comboFields.map((f) => h('option', { value: f.key, selected: f.key === key }, f.label)));
      const val = h('input', { type: 'text', class: 'val', 'aria-label': 'Value' });
      const hint = () => (val.placeholder = field(sel.value).type === 'number' ? '2015-2019' : 'e.g. TOYOTA');
      sel.addEventListener('change', hint);
      hint();
      c.conds.push({ sel, val });
      condsHost.append(c.conds.length > 1 ? ' and ' : '', sel, ' is ', val);
    };
    ['vehicle_make', 'vehicle_model', 'vehicle_year'].forEach(addCond);
    c.el = h('div', { class: 'mixrow' }, c.pct, '% from ', condsHost,
      h('button', { type: 'button', class: 'btn', 'aria-label': 'Remove row', onclick: () => { custom.splice(custom.indexOf(c), 1); c.el.remove(); update(); } }, '×'));
    custom.push(c);
    comboHost.append(c.el);
    update();
    c.pct.focus();
  };
  qty.addEventListener('input', update);
  partsIn.addEventListener('input', update);
  update();

  const body = h('div', { class: 'stack' },
    h('div', { class: 'note' }, h('b', {}, fmt(S.total)), ' leads match. Numbers on scrub lists are always left out',
      S.fresh ? ', and so are numbers from earlier exports.' : '. Numbers from earlier exports are included because "Hide numbers already exported" is off.',
      ' Each phone number appears once in the file.'),
    h('label', {}, h('b', {}, '1. How many numbers do you need? '), qty, h('span', { class: 'muted' }, ' leave empty for all')),
    h('label', {}, h('b', {}, 'Into how many files? '), partsIn, partsHint),
    h('div', {}, h('b', {}, '2. Split the numbers (optional)'),
      h('div', { class: 'hint' }, 'Example: you need 10,000 numbers. Click Status, type 60 next to NEW and 40 next to NA. You get 6,000 NEW and 4,000 NA.'),
      h('div', { style: 'margin:.3rem 0' }, 'Split by: ', noneChip, chips),
      splitHost,
      h('details', { class: 'sub', style: 'border:0;margin-top:.3rem' }, h('summary', { style: 'padding-left:0;font-weight:400' }, 'A share for one exact car (make + model + year)'),
        comboHost,
        h('div', { class: 'hint' }, 'Leave a box empty to ignore it. Year can be one year or a range such as 2015-2019.'),
        h('button', { type: 'button', class: 'btn', onclick: addCombo }, '+ Add car row')),
      summary),
    h('div', {}, h('b', {}, '3. File layout'),
      h('label', { style: 'display:block' }, tplDialer, ' Dialer template: phone_number, first_name, middle_initial, last_name, address, make, model, city, state, Year, postal_code, date_of_birth, email'),
      h('label', { style: 'display:block' }, tplAll, ' All bank columns'), colsBox),
    h('label', {}, 'Name of this export ', name),
  );

  openDialog({ title: 'Export Leads', body, actions: [{ label: 'Create Export', primary: true, onClick: async () => {
    const f = splitKey ? field(splitKey) : null;
    const slices = splitRows.filter((r) => Number(r.input.value) > 0).map((r) => ({ pct: Number(r.input.value), label: `${f.label} ${r.value}`, conds: [{ field: splitKey, value: r.value }] }));
    for (const c of custom) {
      const conds = c.conds.map((x) => ({ field: x.sel.value, value: x.val.value.trim() })).filter((x) => x.value);
      const pct = Number(c.pct.value) || 0;
      if (!pct && !conds.length) continue;
      if (!pct || !conds.length) { toast('Each car row needs a percent and at least one value. Remove rows you do not use.', true); return false; }
      slices.push({ pct, conds, label: conds.map((x) => x.value).join(' ') });
    }
    const sum = slices.reduce((a, s) => a + s.pct, 0);
    if (sum > 100) { toast(`The split adds up to ${sum}%. Lower it to 100% or less.`, true); return false; }
    const np = Math.floor(Number(partsIn.value) || 1);
    if (np < 1 || np > 500 || np > (need() || S.total)) { toast('Number of files must be between 1 and 500, and not more than the numbers you export.', true); partsIn.focus(); return false; }
    if (slices.length && !need()) { toast('Type how many numbers you need first.', true); qty.focus(); return false; }
    const r = await api('/api/exports', {
      filters: S.filters, quick: S.quick, fresh: S.fresh, name: name.value, quantity: qty.value, parts: partsIn.value, fill: true, slices,
      template: tplAll.checked ? 'all' : 'dialer', columns: boxes.filter((b) => b[1].checked).map((b) => b[0]),
    });
    dlg.close();
    exportResult(r);
    refreshStats();
    if (location.hash === '#leads') loadResults();
    return false;
  } }] });
}

function breakdownTable(list) {
  return h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Split'), h('th', { scope: 'col', class: 'num' }, 'Share'), h('th', { scope: 'col', class: 'num' }, 'Wanted'), h('th', { scope: 'col', class: 'num' }, 'Got'))),
    h('tbody', {}, list.map((b) => h('tr', {}, h('td', {}, b.label), h('td', { class: 'num' }, b.pct == null ? '' : b.pct + '%'), h('td', { class: 'num' }, fmt(b.wanted)),
      h('td', { class: 'num' + (b.got < b.wanted ? ' short' : '') }, fmt(b.got))))));
}

function startDownload(id, template, zip) {
  const a = h('a', { href: `/api/exports/${id}/${zip ? 'zip' : 'download'}` + (template ? `?template=${template}` : ''), download: '' });
  document.body.append(a);
  a.click();
  a.remove();
}

function exportResult(r) {
  const zip = r.parts > 1;
  startDownload(r.id, null, zip);
  openDialog({ title: `Export #${r.id} Created`, body: h('div', { class: 'stack' },
    h('p', {}, h('b', {}, fmt(r.exported)), ` numbers exported`, r.exported < r.requested ? h('span', { class: 'short' }, ` (you asked for ${fmt(r.requested)}; that is all that was available)`) : '', zip ? ` in ${fmt(r.parts)} files of ${r.exported % r.parts ? 'about ' : ''}${fmt(Math.floor(r.exported / r.parts))} numbers each` : '', zip ? '. The zip download has started.' : '. The download has started.'),
    r.breakdown.length ? breakdownTable(r.breakdown) : null,
    h('p', { class: 'muted' }, 'These numbers stay in the bank, marked as used, so future exports skip them. To use them again, open the Exports tab and press "Make exportable again".'),
    h('p', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); startDownload(r.id, null, zip); } }, 'Download again')),
  ) });
}

function saveListDialog() {
  const name = h('input', { type: 'text', style: 'width:100%', maxlength: 80 });
  openDialog({ title: 'Save as Favorite List', body: h('label', {}, 'List name', name), actions: [{ label: 'Save', primary: true, onClick: async () => {
    if (!name.value.trim()) { toast('Enter a name.', true); return false; }
    await api('/api/saved', { name: name.value, filters: S.filters, quick: S.quick });
    renderSaved();
    toast('List saved.');
  } }] });
}

// ---------- lead detail ----------
function fieldsBlock(pairs) {
  return h('div', { class: 'fields' }, pairs.map(([l, v]) => h('div', { class: 'f' }, h('span', {}, l), h('span', {}, v ?? ''))));
}
async function viewLead(id) {
  main.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
  let r;
  try { r = await api('/api/leads/' + id); } catch (e) { return main.replaceChildren(h('div', { class: 'title' }, h('h1', {}, 'Lead not found'), h('a', { href: '#leads' }, 'Back to Lead List')), h('div', { class: 'empty' }, e.message)); }
  addRecent(r);
  let extra = {};
  try { extra = r.extra ? JSON.parse(r.extra) : {}; } catch { /* keep empty */ }
  const sec = (title, pairs, open = true) => h('details', { class: 'sub', open }, h('summary', {}, title + ':'), fieldsBlock(pairs));
  main.replaceChildren(
    h('div', { class: 'title' }, h('h1', {}, 'Lead Detail: ' + leadName(r)), h('a', { href: '#leads' }, 'Back to Lead List')),
    h('h2', { class: 'bar' }, 'Lead Details',
      h('button', { type: 'button', onclick: () => newLeadDialog(r) }, 'Copy'),
      h('button', { type: 'button', onclick: () => navigator.clipboard?.writeText(r.phone).then(() => toast('Phone copied.')) }, 'Copy Phone'),
      r.phone ? ['DNC', 'Sold', 'Blacklist'].map((l) => h('button', { type: 'button', onclick: async () => { await api('/api/scrub/add', { list: l, numbers: r.phone }); toast(`${fmtPhone(r.phone)} added to ${l}. It will no longer show or export.`); refreshStats(); location.hash = '#leads'; } }, l === 'Sold' ? 'Mark Sold' : 'Add to ' + l)) : null,
      h('button', { type: 'button', onclick: () => confirmDialog('Delete Lead', `Delete ${leadName(r)} from the bank? This cannot be undone.`, 'Delete', async () => { await api('/api/leads/' + id, null, 'DELETE'); toast('Lead deleted.'); refreshStats(); location.hash = '#leads'; }) }, 'Delete')),
    r.scrubLists?.length ? h('div', { class: 'note' }, `This number is on scrub list: ${r.scrubLists.join(', ')}. It is hidden from lists and exports.`) : null,
    h('div', { class: 'section' },
      sec('Key Lead Information', [
        ['Mr./Ms.', r.title], ['Phone #', fmtPhone(r.phone)],
        ['First Name', r.first_name], ['Alt Phone #', fmtPhone(r.alt_phone)],
        ['Middle Initial', r.middle_initial], ['Email', r.email],
        ['Last Name', r.last_name], ['Gender', r.gender],
        ['Date of Birth', r.dob], ['Country', r.country],
      ]),
      sec('Address', [['Number/Street', r.address1], ['City', r.city], ['Address 2', r.address2], ['State', r.state], ['', ''], ['Zip', r.zip]]),
      sec('Vehicle Information', [['Car Year', r.vehicle_year || ''], ['VIN', r.vin], ['Car Make', r.vehicle_make], ['Mileage', r.mileage ? fmt(r.mileage) : ''], ['Car Model', r.vehicle_model], ['', '']]),
      sec('Dialer Information', [
        ['Status', r.status], ['List ID', r.list_id], ['Called Count', r.called_count], ['Vendor Lead Code', r.vendor_lead_code],
        ['Entry Date', r.entry_date], ['Source ID', r.source_id], ['Last Call', r.last_call], ['Agent', r.agent], ['Owner', r.owner], ['Comments', r.comments],
      ]),
      Object.keys(extra).length ? sec('Other Fields From File', Object.entries(extra)) : null,
      sec('Bank Record', [['Source File', r.source_file], ['Imported On', r.imported_at], ['Import #', r.import_id || 'Manual'], ['Record ID', r.id], ['Exported Before', r.exportedBefore ? 'Yes' : 'No'], ['Scrub Lists', (r.scrubLists || []).join(', ')]], false),
    ),
  );
}

function newLeadDialog(copy) {
  const F = [['first_name', 'First Name'], ['last_name', 'Last Name'], ['phone', 'Phone #'], ['alt_phone', 'Alt Phone #'], ['email', 'Email'], ['address1', 'Address'],
    ['city', 'City'], ['state', 'State'], ['zip', 'Zip'], ['vehicle_year', 'Car Year'], ['vehicle_make', 'Car Make'], ['vehicle_model', 'Car Model'], ['vin', 'VIN'], ['mileage', 'Mileage'], ['status', 'Status'], ['list_id', 'List ID']];
  const inputs = F.map(([k, l]) => [k, h('input', { type: 'text', name: k, value: copy && copy[k] ? String(copy[k]) : '', autocomplete: 'off' }), l]);
  openDialog({
    title: copy ? 'Copy Lead' : 'New Lead',
    body: h('div', {}, h('div', { class: 'formgrid' }, inputs.map(([, el, l]) => h('label', {}, l, el))),
      h('p', { class: 'hint' }, 'A lead needs a phone number, or a last name plus an address. Duplicates are refused.')),
    actions: [{ label: 'Save', primary: true, onClick: async () => {
      const data = Object.fromEntries(inputs.map(([k, el]) => [k, el.value.trim()]).filter(([, v]) => v));
      const r = await api('/api/leads', data);
      if (r.duplicate) { toast('This lead is already in the bank. Nothing was added.', true); return false; }
      toast('Lead added.');
      refreshStats();
      if (location.hash === '#leads') loadResults();
    } }],
  });
}

// ---------- import ----------
let pollTimer;
const DELIMS = [['\t', 'Tab'], [',', 'Comma'], ['|', 'Pipe |'], [';', 'Semicolon']];

function uploadFile(file) {
  const u = { name: file.name, size: file.size, progress: 0, analysis: null, error: null };
  S.uploads.push(u);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/uploads?name=' + encodeURIComponent(file.name));
  xhr.upload.onprogress = (e) => { u.progress = e.loaded / e.total; drawUploads(); };
  xhr.onload = () => {
    try {
      const data = JSON.parse(xhr.responseText);
      if (xhr.status !== 200) throw new Error(data.error || 'Upload failed');
      u.analysis = data;
    } catch (e) { u.error = e.message; }
    drawUploads();
  };
  xhr.onerror = () => { u.error = 'Upload failed. Check the connection.'; drawUploads(); };
  xhr.send(file);
  drawUploads();
}

const uploadsHost = h('div', {});
const jobsHost = h('div', {});

function mappingSection(u) {
  const a = u.analysis;
  const selects = a.columns.map((c) => h('select', { 'aria-label': `Field for column ${c.header}`, onchange: (e) => { c.field = e.target.value; c.by = 'you'; e.target.closest('tr').className = rowClass(c); } },
    S.meta.targets.map(([v, l]) => h('option', { value: v, selected: v === c.field }, l))));
  const rowClass = (c) => (c.field === 'ignore' ? 'skip' : c.field === 'extra' ? '' : 'mapped');
  const reanalyze = async (opts) => {
    try { u.analysis = await api(`/api/uploads/${a.uploadId}/analyze`, opts); drawUploads(); } catch (e) { toast(e.message, true); }
  };
  const start = async () => {
    try {
      await api('/api/imports', { uploadId: a.uploadId, mapping: a.columns.map((c) => ({ index: c.index, field: c.field, header: c.header })), hasHeader: a.hasHeader, delimiter: a.delimiter });
      S.uploads = S.uploads.filter((x) => x !== u);
      drawUploads();
      pollJobs();
    } catch (e) { toast(e.message, true); }
  };
  const discard = async () => { await api('/api/uploads/' + a.uploadId, null, 'DELETE').catch(() => {}); S.uploads = S.uploads.filter((x) => x !== u); drawUploads(); };
  const mapped = a.columns.filter((c) => c.field !== 'ignore' && c.field !== 'extra').length;
  return h('div', { style: 'margin-bottom:.8rem' },
    h('h2', { class: 'bar' }, `Review columns: ${a.name}`, h('span', { class: 'count' }, `${fmtBytes(a.size)}, ${a.columns.length} columns, ${mapped} recognised`), h('span', { class: 'grow' }),
      h('button', { type: 'button', onclick: start }, 'Start Import'), h('button', { type: 'button', onclick: discard }, 'Discard')),
    h('div', { class: 'section' },
      h('div', { class: 'opts' },
        h('label', {}, 'Separator: ', h('select', { onchange: (e) => reanalyze({ delimiter: e.target.value }) }, DELIMS.map(([v, l]) => h('option', { value: v, selected: v === a.delimiter }, l)))),
        h('label', {}, h('input', { type: 'checkbox', checked: a.hasHeader, onchange: (e) => reanalyze({ delimiter: a.delimiter, hasHeader: e.target.checked }) }), ' First row is a header'),
        h('span', { class: 'muted' }, 'Check the "Goes into" column. Anything marked "Keep as extra field" is stored with the lead.')),
      h('div', { class: 'tablewrap' }, h('table', { class: 'grid map' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, '#'), h('th', { scope: 'col' }, 'Column in file'), h('th', { scope: 'col' }, 'Sample values'), h('th', { scope: 'col' }, 'Goes into'))),
        h('tbody', {}, a.columns.map((c, i) => h('tr', { class: rowClass(c) },
          h('td', {}, i + 1), h('td', {}, c.header), h('td', { class: 'wrap' }, c.samples.join('  |  ') || h('span', { class: 'muted' }, '(empty)')),
          h('td', {}, selects[i], c.by ? h('span', { class: 'by' }, c.by === 'header' ? 'matched by name' : c.by === 'layout' ? 'VICIdial layout' : c.by === 'content' ? 'detected from values' : '') : null),
        ))),
      )),
    ),
  );
}

function drawUploads() {
  const pending = S.uploads.filter((u) => !u.analysis);
  uploadsHost.replaceChildren(
    pending.length ? h('div', { class: 'section', style: 'border-top:1px solid var(--line)' }, h('table', { class: 'grid' }, h('tbody', {}, pending.map((u) => h('tr', {},
      h('td', {}, u.name), h('td', { class: 'num' }, fmtBytes(u.size)),
      h('td', {}, u.error ? h('span', { class: 'st-failed' }, u.error) : h('div', { class: 'progress' }, h('i', { style: `width:${Math.round(u.progress * 100)}%` }))),
      h('td', {}, u.error ? h('button', { class: 'btn', onclick: () => { S.uploads = S.uploads.filter((x) => x !== u); drawUploads(); } }, 'Dismiss') : u.progress >= 1 ? 'Reading columns…' : `Uploading ${Math.round(u.progress * 100)}%`),
    ))))) : '',
    ...S.uploads.filter((u) => u.analysis).map(mappingSection),
  );
}

function importsTable(list, actions) {
  if (!list.length) return h('div', { class: 'empty' }, 'No imports yet.');
  const active = (i) => i.status === 'running' || i.status === 'queued';
  return h('div', { class: 'tablewrap' }, h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, ['#', 'File', 'Status'].map((t) => h('th', { scope: 'col' }, t)),
      ['Rows read', 'Added', 'Duplicates skipped', 'Unusable rows'].map((t) => h('th', { scope: 'col', class: 'num' }, t)),
      h('th', { scope: 'col' }, 'Started'), h('th', { scope: 'col' }, 'Took'), actions ? h('th', { scope: 'col' }, '') : null)),
    h('tbody', {}, list.map((i) => h('tr', {},
      h('td', {}, i.id), h('td', {}, i.filename),
      h('td', { class: i.error ? 'wrap' : '' }, h('span', { class: 'st-' + i.status }, i.status),
        active(i) ? [' ', h('div', { class: 'progress', style: 'display:inline-block;vertical-align:middle' }, h('i', { style: `width:${Math.round((i.progress || 0) * 100)}%` })), ` ${Math.round((i.progress || 0) * 100)}% ${i.phase || ''}`] : null,
        i.error ? h('div', { class: 'muted' }, i.error) : null),
      h('td', { class: 'num' }, fmt(i.total)), h('td', { class: 'num' }, fmt(i.inserted)), h('td', { class: 'num' }, fmt(i.duplicates)), h('td', { class: 'num' }, fmt(i.invalid)),
      h('td', {}, fmtTime(i.startedAt)), h('td', {}, i.finishedAt ? fmtDur(i.finishedAt - i.startedAt) : ''),
      actions ? h('td', {}, active(i)
        ? h('button', { class: 'btn', onclick: () => confirmDialog('Cancel Import', `Stop importing ${i.filename}? Leads already added stay in the bank.`, 'Stop Import', async () => { await api('/api/imports/' + i.id, null, 'DELETE'); }) }, 'Cancel')
        : i.inserted > 0 && i.status !== 'removed' ? h('button', { class: 'btn', onclick: () => confirmDialog('Remove Imported Leads', `Remove the ${fmt(i.inserted)} leads that "${i.filename}" added? This cannot be undone.`, 'Remove Leads', async () => { await api('/api/imports/' + i.id, null, 'DELETE'); toast('Leads removed.'); refreshStats(); route(); }) }, 'Remove leads') : null) : null,
    ))),
  ));
}

async function pollJobs() {
  clearTimeout(pollTimer);
  const tab = location.hash.slice(1).split('/')[0];
  if (tab !== 'import' && tab !== 'history') return;
  try {
    const { imports } = await api('/api/imports');
    const live = imports.filter((i) => i.status === 'running' || i.status === 'queued');
    const hadLive = jobsHost.dataset.live === '1';
    jobsHost.dataset.live = live.length ? '1' : '0';
    jobsHost.replaceChildren(importsTable(tab === 'import' ? imports.slice(0, 10) : imports, true));
    if (hadLive && !live.length) refreshStats();
    if (live.length) pollTimer = setTimeout(pollJobs, 1500);
  } catch (e) { jobsHost.replaceChildren(h('div', { class: 'empty' }, e.message)); }
}

function viewImport() {
  const input = h('input', { type: 'file', multiple: true, hidden: true, accept: '.csv,.txt,.tsv,.tab,.dat,text/*', onchange: (e) => { [...e.target.files].forEach(uploadFile); e.target.value = ''; } });
  const drop = h('div', { class: 'drop', role: 'button', tabindex: 0, 'aria-label': 'Choose files to import',
    onclick: () => input.click(),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } },
    ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); [...e.dataTransfer.files].forEach(uploadFile); },
  }, h('b', {}, 'Drop VICIdial export files here, or click to choose'), h('div', { class: 'muted' }, 'Text exports: tab, comma or pipe separated, with or without a header row. Several files at once is fine.'));
  main.replaceChildren(
    h('div', { class: 'title' }, h('h1', {}, 'Import Leads'), h('span', { class: 'muted' }, S.meta.dedupeMode === 'phone' ? 'Duplicate rule: same phone number.' : 'Duplicate rule: same phone number and same car (year, make, model).')),
    h('h2', { class: 'bar' }, 'Upload Files'),
    h('div', { class: 'section' }, h('div', { class: 'inner' }, drop, input)),
    uploadsHost,
    h('h2', { class: 'bar' }, 'Imports', h('span', { class: 'grow' }), h('button', { type: 'button', onclick: () => (location.hash = '#history') }, 'Full History')),
    h('div', { class: 'section' }, jobsHost),
  );
  drawUploads();
  pollJobs();
}
function viewHistory() {
  main.replaceChildren(h('div', { class: 'title' }, h('h1', {}, 'Import History'), h('a', { href: '#import' }, 'Import a File')), h('h2', { class: 'bar' }, 'All Imports'), h('div', { class: 'section' }, jobsHost));
  pollJobs();
}

// ---------- exports ----------
async function viewExports() {
  main.replaceChildren(h('div', { class: 'title' }, h('h1', {}, 'Exports'), h('a', { href: '#leads' }, 'Create one from the Lead List')), h('div', { class: 'empty' }, 'Loading…'));
  let runs;
  try { ({ runs } = await api('/api/exports')); } catch (e) { return main.lastChild.replaceChildren(e.message); }
  main.replaceChildren(
    h('div', { class: 'title' }, h('h1', {}, 'Exports'), h('a', { href: '#leads' }, 'Create one from the Lead List'),
),
    h('div', { class: 'note', style: 'margin-bottom:.5rem' }, 'Exported numbers are not removed from the bank. They are only marked as used, so the next export skips them. ',
      h('b', {}, 'Make exportable again'), ' removes that mark for one export: its numbers show in the Lead List again and can go into a new export. Nothing is deleted.'),
    h('h2', { class: 'bar' }, 'Export Runs'),
    h('div', { class: 'section' }, runs.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, ['#', 'Created', 'Name'].map((t) => h('th', { scope: 'col' }, t)), ['Asked for', 'Exported', 'Files'].map((t) => h('th', { scope: 'col', class: 'num' }, t)),
        ['Mix', 'Status', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, runs.map((r) => h('tr', {},
        h('td', {}, r.id), h('td', {}, fmtTime(r.at)), h('td', {}, r.name),
        h('td', { class: 'num' }, fmt(r.requested)), h('td', { class: 'num' + (r.exported < r.requested ? ' short' : '') }, fmt(r.exported)),
        h('td', { class: 'num' }, r.parts),
        h('td', { class: 'wrap' }, r.breakdown.length ? r.breakdown.map((b) => h('div', {}, `${b.label}: ${fmt(b.got)}` + (b.pct == null ? '' : ` of ${fmt(b.wanted)} (${b.pct}%)`))) : h('span', { class: 'muted' }, 'random')),
        h('td', {}, h('span', { class: 'st-' + r.status }, r.status === 'done' ? 'marked as used' : 'exportable again')),
        h('td', {}, r.status === 'done' ? [
          h('button', { class: 'btn', onclick: () => startDownload(r.id, 'dialer', r.parts > 1) }, r.parts > 1 ? `Download ${r.parts} files (zip)` : 'Download'), ' ',
          h('button', { class: 'btn', onclick: () => startDownload(r.id, 'all', r.parts > 1) }, 'All columns'), ' ',
          h('button', { class: 'btn', onclick: () => confirmDialog('Make Exportable Again', `Remove the "used" mark from the ${fmt(r.exported)} numbers of export #${r.id}? They stay in the bank, show in the Lead List again, and can go into a new export. This export's file can no longer be downloaded here.`, 'Make Exportable Again', async () => { await api('/api/exports/' + r.id, null, 'DELETE'); toast('Numbers can be exported again.'); refreshStats(); viewExports(); }) }, 'Make exportable again'),
        ] : null),
      ))),
    )) : h('div', { class: 'empty' }, 'No exports yet. Filter the Lead List, then press Export.')),
  );
}

// ---------- scrub lists ----------
async function viewScrub() {
  let lists = [];
  try { ({ lists } = await api('/api/scrub')); } catch (e) { toast(e.message, true); }
  const listName = h('input', { type: 'text', list: 'scrub-names', value: 'DNC', maxlength: 40, style: 'width:12rem' });
  const file = h('input', { type: 'file', accept: '.csv,.txt,.tsv,text/*' });
  const paste = h('textarea', { rows: 5, placeholder: 'Paste numbers here, any format, one per line or separated by commas' });
  const status = h('span', { class: 'muted' });
  const done = (r) => { toast(`${fmt(r.found)} numbers added to ${r.list}.`); refreshStats(); viewScrub(); };
  const upload = () => {
    const f = file.files[0];
    if (!f) return toast('Choose a file first.', true);
    if (!listName.value.trim()) return toast('Enter a list name.', true);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/scrub/upload?list=' + encodeURIComponent(listName.value.trim()));
    xhr.upload.onprogress = (e) => (status.textContent = e.loaded < e.total ? `Uploading ${Math.round((e.loaded / e.total) * 100)}%` : 'Reading numbers…');
    xhr.onload = () => { try { const r = JSON.parse(xhr.responseText); if (xhr.status !== 200) throw new Error(r.error); done(r); } catch (e) { status.textContent = ''; toast(e.message || 'Upload failed', true); } };
    xhr.onerror = () => { status.textContent = ''; toast('Upload failed.', true); };
    xhr.send(f);
  };
  const addPasted = async () => {
    if (!paste.value.trim()) return toast('Paste some numbers first.', true);
    try { done(await api('/api/scrub/add', { list: listName.value.trim(), numbers: paste.value })); } catch (e) { toast(e.message, true); }
  };

  const checkIn = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'phone number', style: 'width:12rem' });
  const checkOut = h('div', {});
  const check = async (e) => {
    e?.preventDefault();
    try {
      const r = await api('/api/scrub/check?phone=' + encodeURIComponent(checkIn.value));
      checkOut.replaceChildren(
        h('p', {}, h('b', {}, fmtPhone(r.phone) || '(no number)'), ': ',
          r.lists.length ? h('span', { class: 'short' }, `on scrub list ${r.lists.join(', ')}`) : 'not on any scrub list', '; ',
          r.inBank ? `${r.inBank} lead${r.inBank > 1 ? 's' : ''} in the bank` : 'not in the bank', '; ',
          r.exported ? 'already exported' : 'never exported', '.'),
        r.lists.length ? h('button', { class: 'btn', onclick: async () => { await api('/api/scrub/remove-number', { phone: r.phone }); toast('Number removed from all scrub lists.'); refreshStats(); viewScrub(); } }, 'Remove from scrub lists') : '',
      );
    } catch (err) { toast(err.message, true); }
  };

  main.replaceChildren(
    h('div', { class: 'title' }, h('h1', {}, 'Scrub Lists'), h('span', { class: 'muted' }, 'Numbers on any list here are hidden from the Lead List and are never exported.')),
    h('h2', { class: 'bar' }, 'Lists'),
    h('div', { class: 'section' }, lists.length ? h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'List'), h('th', { scope: 'col', class: 'num' }, 'Numbers'), h('th', { scope: 'col' }, 'Last added'), h('th', { scope: 'col' }, ''))),
      h('tbody', {}, lists.map((l) => h('tr', {}, h('td', {}, l.list), h('td', { class: 'num' }, fmt(l.numbers)), h('td', {}, l.updated),
        h('td', {}, h('button', { class: 'btn', onclick: () => confirmDialog('Delete Scrub List', `Delete the list "${l.list}" with ${fmt(l.numbers)} numbers? Those numbers become visible and exportable again.`, 'Delete List', async () => { await api('/api/scrub/' + encodeURIComponent(l.list), null, 'DELETE'); toast('List deleted.'); refreshStats(); viewScrub(); }) }, 'Delete list'))))),
    ) : h('div', { class: 'empty' }, 'No scrub lists yet. Add DNC, blacklist or sold numbers below.')),
    h('h2', { class: 'bar' }, 'Add Numbers'),
    h('div', { class: 'section' }, h('div', { class: 'inner stack' },
      h('label', {}, 'List name ', listName, h('datalist', { id: 'scrub-names' }, [...new Set(['DNC', 'Blacklist', 'Sold', ...lists.map((l) => l.list)])].map((n) => h('option', { value: n }))),
        h('span', { class: 'muted' }, ' pick DNC, Blacklist, Sold, or type a new name')),
      h('div', {}, h('b', {}, 'From a file: '), file, ' ', h('button', { class: 'btn', type: 'button', onclick: upload }, 'Upload'), ' ', status,
        h('div', { class: 'hint' }, 'Any text or CSV file. Every phone number found anywhere in the file is added.')),
      h('div', {}, h('b', {}, 'Or paste: '), paste, h('button', { class: 'btn', type: 'button', onclick: addPasted }, 'Add pasted numbers')),
    )),
    h('h2', { class: 'bar' }, 'Check a Number'),
    h('div', { class: 'section' }, h('form', { class: 'inner', onsubmit: check }, checkIn, ' ', h('button', { class: 'btn', type: 'submit' }, 'Check'), checkOut)),
  );
}

// ---------- users ----------
async function viewUsers() {
  let users;
  try { ({ users } = await api('/api/users')); } catch (e) { return main.replaceChildren(h('div', { class: 'title' }, h('h1', {}, 'Users')), h('div', { class: 'empty' }, e.message)); }
  const name = h('input', { type: 'text', autocomplete: 'off', maxlength: 32 });
  const pw = h('input', { type: 'text', autocomplete: 'off', minlength: 8 });
  const role = h('select', {}, h('option', { value: 'user' }, 'User: everything except managing users'), h('option', { value: 'admin' }, 'Admin: everything, including users'));
  const add = async (e) => {
    e.preventDefault();
    try { await api('/api/users', { username: name.value, password: pw.value, role: role.value }); toast(`User ${name.value.trim().toLowerCase()} added.`); viewUsers(); } catch (err) { toast(err.message, true); }
  };
  const reset = (u) => {
    const np = h('input', { type: 'text', autocomplete: 'off', style: 'width:100%' });
    openDialog({ title: `New Password for ${u.user}`, body: h('label', {}, 'New password (8 characters or more)', np), actions: [{ label: 'Set Password', primary: true, onClick: async () => {
      await api(`/api/users/${encodeURIComponent(u.user)}/password`, { password: np.value });
      toast(`Password set. ${u.user} is signed out everywhere.`);
      viewUsers();
    } }] });
    np.focus();
  };
  main.replaceChildren(
    h('div', { class: 'title' }, h('h1', {}, 'Users'), h('span', { class: 'muted' }, 'Each person signs in with their own user name and password.')),
    h('h2', { class: 'bar' }, 'Accounts'),
    h('div', { class: 'section' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, ['User name', 'Role', 'Password', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, users.map((u) => h('tr', {},
        h('td', {}, u.user, u.user === S.me?.user ? h('span', { class: 'muted' }, ' (you)') : ''),
        h('td', {}, u.role === 'admin' ? 'Admin' : 'User'),
        h('td', {}, u.defaultPassword ? h('span', { class: 'short' }, 'still admin123') : 'set'),
        h('td', {}, u.user === S.me?.user
          ? h('button', { class: 'btn', onclick: () => passwordDialog(false) }, 'Change my password')
          : [h('button', { class: 'btn', onclick: () => reset(u) }, 'Set new password'), ' ',
            h('button', { class: 'btn', onclick: () => confirmDialog('Remove User', `Remove the account "${u.user}"? That person can no longer sign in. Leads and exports are not affected.`, 'Remove User', async () => { await api('/api/users/' + encodeURIComponent(u.user), null, 'DELETE'); toast('User removed.'); viewUsers(); }) }, 'Remove')]),
      ))),
    )),
    h('h2', { class: 'bar' }, 'Add a User'),
    h('div', { class: 'section' }, h('form', { class: 'inner', onsubmit: add },
      h('div', { class: 'formgrid', style: 'max-width:44rem' },
        h('label', {}, 'User name', name), h('label', {}, 'Password (8 characters or more)', pw), h('label', { class: 'full' }, 'Role', role)),
      h('p', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Add User')),
      h('p', { class: 'hint' }, 'Give the person their user name and password. They can change the password after signing in (Change Password, top right).'))),
  );
}

// ---------- router ----------
function route() {
  const [tab, arg] = (location.hash.slice(1) || 'home').split('/');
  const current = tab === 'lead' ? 'leads' : tab;
  for (const a of document.querySelectorAll('#tabs a')) {
    if (a.dataset.tab === current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  clearTimeout(pollTimer);
  if (tab === 'leads') viewLeads();
  else if (tab === 'lead' && arg) viewLead(arg);
  else if (tab === 'import') viewImport();
  else if (tab === 'history') viewHistory();
  else if (tab === 'exports') viewExports();
  else if (tab === 'scrub') viewScrub();
  else if (tab === 'users') viewUsers();
  else viewHome();
}

(async function init() {
  try {
    S.meta = await api('/api/meta');
  } catch (e) {
    main.replaceChildren(h('div', { class: 'empty' }, 'Cannot reach the server: ' + e.message));
    return;
  }
  api('/api/me').then(showAccount).catch(() => {});
  renderRecent();
  renderSaved().catch(() => {});
  window.addEventListener('hashchange', route);
  route();
  if ((location.hash.slice(1) || 'home') !== 'home') refreshStats();
  setInterval(refreshStats, 30000);
})();
