// Filter definitions and the JSON -> SQL compiler. Every value travels as a bound
// parameter and every column name comes from this whitelist.

export const FIELDS = {
  vehicle_year: { label: 'Car Year', type: 'number', group: 'Vehicle', facet: true, zeroIsEmpty: true },
  vehicle_make: { label: 'Car Make', type: 'enum', group: 'Vehicle' },
  vehicle_model: { label: 'Car Model', type: 'enum', group: 'Vehicle' },
  mileage: { label: 'Mileage', type: 'number', group: 'Vehicle', zeroIsEmpty: true },
  vin: { label: 'VIN', type: 'text', group: 'Vehicle' },

  state: { label: 'State', type: 'enum', group: 'Location' },
  city: { label: 'City', type: 'enum', group: 'Location' },
  zip: { label: 'Zip', type: 'text', group: 'Location' },
  area_code: { label: 'Area Code', type: 'enum', group: 'Location', expr: 'substring(phone, 1, 3)' },
  address1: { label: 'Address', type: 'text', group: 'Location' },

  first_name: { label: 'First Name', type: 'text', group: 'Person' },
  last_name: { label: 'Last Name', type: 'text', group: 'Person' },
  phone: { label: 'Phone', type: 'text', group: 'Person' },
  email: { label: 'Email', type: 'text', group: 'Person' },
  gender: { label: 'Gender', type: 'enum', group: 'Person' },
  dob: { label: 'Date of Birth', type: 'date', group: 'Person' },

  status: { label: 'Status', type: 'enum', group: 'Dialer' },
  list_id: { label: 'List ID', type: 'enum', group: 'Dialer' },
  called_count: { label: 'Called Count', type: 'number', group: 'Dialer' },
  entry_date: { label: 'Entry Date', type: 'date', group: 'Dialer' },
  last_call: { label: 'Last Call', type: 'date', group: 'Dialer' },
  agent: { label: 'Agent', type: 'enum', group: 'Dialer' },
  vendor_lead_code: { label: 'Vendor Lead Code', type: 'text', group: 'Dialer' },
  source_id: { label: 'Source ID', type: 'text', group: 'Dialer' },
  comments: { label: 'Comments', type: 'text', group: 'Dialer' },

  source_file: { label: 'Source File', type: 'enum', group: 'Bank' },
  imported_at: { label: 'Imported On', type: 'date', group: 'Bank' },
};
for (const [k, d] of Object.entries(FIELDS)) d.expr ||= k;

const likeEsc = (v) => String(v).replace(/[\\%_]/g, '\\$&');
const isDate = (v) => /^\d{4}-\d\d-\d\d$/.test(v);

/**
 * @param filters  [{field, op, values?, value?, from?, to?}] joined with AND
 * @param quick    sidebar quick search {phone, last_name, first_name, city, zip}
 * @param opts  { fresh: hide numbers already exported, includeScrubbed: do not hide scrub-list numbers }
 * @param skipField  leave out filters on this field (used so a facet list shows its own alternatives)
 */
export function compile(filters = [], quick = {}, skipField = null, opts = {}) {
  const conds = [];
  const params = {};
  let n = 0;
  const P = (v, type) => { const k = 'p' + n++; params[k] = v; return `{${k}:${type}}`; };

  for (const f of Array.isArray(filters) ? filters : []) {
    const d = FIELDS[f?.field];
    if (!d || f.field === skipField) continue;
    const e = d.expr;
    const emptyCond = d.type === 'date' ? `isNull(${e})` : d.type === 'number' ? `${e} = 0` : `${e} = ''`;
    switch (f.op) {
      case 'in':
      case 'not_in': {
        const raw = Array.isArray(f.values) ? f.values.slice(0, 50000) : [];
        if (!raw.length) break;
        const kw = f.op === 'in' ? 'IN' : 'NOT IN';
        if (d.type === 'number') {
          const nums = raw.map(Number).filter(Number.isFinite);
          if (nums.length) conds.push(`${e} ${kw} ${P(nums, 'Array(Int64)')}`);
        } else {
          let vals = raw.map((v) => String(v).trim());
          if (f.field === 'phone') vals = vals.map((v) => v.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''));
          conds.push(`${e} ${kw} ${P(vals, 'Array(String)')}`);
        }
        break;
      }
      case 'eq': if (f.value) conds.push(`${e} ILIKE ${P(likeEsc(f.value), 'String')}`); break;
      case 'contains': if (f.value) conds.push(`${e} ILIKE ${P('%' + likeEsc(f.value) + '%', 'String')}`); break;
      case 'starts': if (f.value) conds.push(`${e} ILIKE ${P(likeEsc(f.value) + '%', 'String')}`); break;
      case 'between': {
        if (d.type === 'date') {
          if (isDate(f.from)) conds.push(`toDate32(${e}) >= ${P(f.from, 'Date32')}`);
          if (isDate(f.to)) conds.push(`toDate32(${e}) <= ${P(f.to, 'Date32')}`);
        } else if (d.type === 'number') {
          const a = f.from === '' || f.from == null ? NaN : Number(f.from);
          const b = f.to === '' || f.to == null ? NaN : Number(f.to);
          if (Number.isFinite(a)) conds.push(`${e} >= ${P(Math.trunc(a), 'Int64')}`);
          if (Number.isFinite(b)) conds.push(`${e} <= ${P(Math.trunc(b), 'Int64')}`);
          if (Number.isFinite(b) && !Number.isFinite(a) && d.zeroIsEmpty) conds.push(`${e} > 0`);
        }
        break;
      }
      case 'empty': conds.push(emptyCond); break;
      case 'not_empty': conds.push(`NOT (${emptyCond})`); break;
    }
  }

  if (quick && typeof quick === 'object') {
    const ph = String(quick.phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    if (ph) conds.push(ph.length >= 10 ? `phone = ${P(ph, 'String')}` : `startsWith(phone, ${P(ph, 'String')})`);
    if (quick.last_name) conds.push(`last_name ILIKE ${P(likeEsc(quick.last_name) + '%', 'String')}`);
    if (quick.first_name) conds.push(`first_name ILIKE ${P(likeEsc(quick.first_name) + '%', 'String')}`);
    if (quick.city) conds.push(`city = ${P(String(quick.city).toUpperCase().trim(), 'String')}`);
    if (quick.zip) conds.push(`startsWith(zip, ${P(String(quick.zip).trim(), 'String')})`);
  }

  // Scrubbed numbers (DNC, blacklist, sold...) never show; `fresh` also hides numbers already exported.
  if (!opts.includeScrubbed) conds.push('phone_n NOT IN supp_set');
  if (opts.fresh) conds.push('phone_n NOT IN exported_set');

  return { where: conds.length ? 'WHERE ' + conds.join(' AND ') : '', params, conds };
}
