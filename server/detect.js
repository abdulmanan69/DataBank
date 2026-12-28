// Works out what each column of an uploaded file holds: by header name first,
// then by the standard VICIdial export layout, then by looking at the values.
import { MAKES, MAKE_ALIASES, STATES, STATE_BY_NAME, FIRST_NAMES } from './refdata.js';

// Target fields the mapping screen offers. full_name / vehicle / full_address are
// combined columns that get split apart on import.
export const TARGETS = [
  ['phone', 'Phone'], ['alt_phone', 'Alt Phone'],
  ['first_name', 'First Name'], ['last_name', 'Last Name'], ['middle_initial', 'Middle Initial'], ['title', 'Title (Mr/Ms)'],
  ['full_name', 'Full Name (split)'],
  ['address1', 'Address'], ['address2', 'Address 2'], ['city', 'City'], ['state', 'State'], ['zip', 'Zip'], ['country', 'Country'],
  ['full_address', 'Full Address (split)'],
  ['vehicle_year', 'Car Year'], ['vehicle_make', 'Car Make'], ['vehicle_model', 'Car Model'],
  ['vehicle', 'Car Year+Make+Model (split)'], ['vin', 'VIN'], ['mileage', 'Mileage'],
  ['email', 'Email'], ['gender', 'Gender'], ['dob', 'Date of Birth'],
  ['status', 'Status'], ['list_id', 'List ID'], ['vendor_lead_code', 'Vendor Lead Code'], ['source_id', 'Source ID'],
  ['called_count', 'Called Count'], ['entry_date', 'Entry Date'], ['last_call', 'Last Call Time'],
  ['owner', 'Owner'], ['agent', 'Agent / User'], ['comments', 'Comments'],
  ['extra', 'Keep as extra field'], ['ignore', 'Ignore'],
];
export const TARGET_SET = new Set(TARGETS.map((t) => t[0]));

const A = (field, ...names) => names.map((n) => [n, field]);
const ALIASES = new Map([
  ...A('phone', 'phone', 'phone_number', 'phonenumber', 'phone1', 'phone_1', 'primary_phone', 'home_phone', 'cell', 'cell_phone', 'cellphone', 'mobile', 'mobile_phone', 'telephone', 'tel', 'number', 'phone_number_dialed', 'contact_number'),
  ...A('alt_phone', 'alt_phone', 'altphone', 'phone2', 'phone_2', 'alternate_phone', 'secondary_phone', 'work_phone', 'other_phone'),
  ...A('first_name', 'first_name', 'firstname', 'first', 'fname', 'given_name'),
  ...A('last_name', 'last_name', 'lastname', 'last', 'lname', 'surname', 'family_name'),
  ...A('middle_initial', 'middle_initial', 'middle', 'mi', 'middle_name', 'middlename'),
  ...A('title', 'title', 'salutation', 'prefix', 'mr_ms'),
  ...A('full_name', 'name', 'full_name', 'fullname', 'customer_name', 'customer', 'owner_name', 'contact_name', 'lead_name'),
  ...A('address1', 'address', 'address1', 'address_1', 'addr', 'addr1', 'street', 'street_address', 'street1', 'number_street', 'mailing_address'),
  ...A('address2', 'address2', 'address_2', 'addr2', 'apt', 'unit', 'suite', 'street2'),
  ...A('city', 'city', 'town'),
  ...A('state', 'state', 'st', 'state_code', 'region'),
  ...A('zip', 'zip', 'zipcode', 'zip_code', 'postal', 'postal_code', 'postalcode', 'zip5'),
  ...A('country', 'country', 'country_code'),
  ...A('full_address', 'full_address', 'fulladdress', 'complete_address'),
  ...A('vehicle_year', 'year', 'car_year', 'vehicle_year', 'veh_year', 'auto_year', 'yr', 'model_year', 'vehicleyear', 'caryear'),
  ...A('vehicle_make', 'make', 'car_make', 'vehicle_make', 'veh_make', 'auto_make', 'vehiclemake', 'carmake', 'manufacturer'),
  ...A('vehicle_model', 'model', 'car_model', 'vehicle_model', 'veh_model', 'auto_model', 'vehiclemodel', 'carmodel'),
  ...A('vehicle', 'vehicle', 'car', 'auto', 'year_make_model', 'ymm', 'vehicle_info', 'car_info'),
  ...A('vin', 'vin', 'vin_number', 'vehicle_vin'),
  ...A('mileage', 'mileage', 'miles', 'odometer', 'vehicle_mileage', 'current_mileage'),
  ...A('email', 'email', 'e_mail', 'email_address', 'emailaddress'),
  ...A('gender', 'gender', 'sex'),
  ...A('dob', 'dob', 'date_of_birth', 'birthdate', 'birth_date', 'birthday'),
  ...A('status', 'status', 'disposition', 'dispo', 'lead_status'),
  ...A('list_id', 'list_id', 'listid', 'list'),
  ...A('vendor_lead_code', 'vendor_lead_code', 'vendor_id', 'vendor_code'),
  ...A('source_id', 'source_id', 'source', 'lead_source'),
  ...A('called_count', 'called_count', 'call_count', 'calls', 'attempts'),
  ...A('entry_date', 'entry_date', 'created', 'created_at', 'date_added', 'create_date'),
  ...A('last_call', 'last_local_call_time', 'last_call', 'last_call_time', 'last_called', 'call_date'),
  ...A('owner', 'owner'),
  ...A('agent', 'user', 'agent', 'agent_id', 'rep'),
  ...A('comments', 'comments', 'comment', 'notes', 'note', 'remarks'),
]);

// Standard VICIdial lead export column order (used for files without a header row).
const VICI_STD = [
  ['lead_id', 'extra'], ['entry_date', 'entry_date'], ['modify_date', 'extra'], ['status', 'status'], ['user', 'agent'],
  ['vendor_lead_code', 'vendor_lead_code'], ['source_id', 'source_id'], ['list_id', 'list_id'],
  ['gmt_offset_now', 'ignore'], ['called_since_last_reset', 'ignore'], ['phone_code', 'ignore'], ['phone_number', 'phone'],
  ['title', 'title'], ['first_name', 'first_name'], ['middle_initial', 'middle_initial'], ['last_name', 'last_name'],
  ['address1', 'address1'], ['address2', 'address2'], ['address3', 'extra'], ['city', 'city'], ['state', 'state'],
  ['province', 'extra'], ['postal_code', 'zip'], ['country_code', 'country'], ['gender', 'gender'],
  ['date_of_birth', 'dob'], ['alt_phone', 'alt_phone'], ['email', 'email'], ['security_phrase', 'extra'],
  ['comments', 'comments'], ['called_count', 'called_count'], ['last_local_call_time', 'last_call'],
  ['rank', 'ignore'], ['owner', 'owner'], ['entry_list_id', 'ignore'],
];
// Header names that are noise in a lead bank.
const IGNORE_HEADERS = new Set(['gmt_offset_now', 'called_since_last_reset', 'phone_code', 'rank', 'entry_list_id']);

const normHeader = (h) => String(h).trim().toLowerCase().replace(/^["']|["']$/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const digits = (s) => s.replace(/\D/g, '');
const NOW_YEAR = new Date().getFullYear();

const isPhone = (v) => /^[\d\s().+\-]+$/.test(v) && (() => { const d = digits(v); return d.length === 10 || (d.length === 11 && d[0] === '1'); })();
const isYear = (v) => /^\d{4}$/.test(v) && +v >= 1950 && +v <= NOW_YEAR + 2;
const isMake = (v) => { const u = v.toUpperCase(); return MAKES.has(u) || u in MAKE_ALIASES; };
const isState = (v) => { const u = v.toUpperCase(); return (u.length === 2 && u in STATES) || u in STATE_BY_NAME; };
const isAlpha = (v) => /^[A-Za-z][A-Za-z .,'\-]*$/.test(v);
const isDateTime = (v) => /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(v);

const TESTS = {
  email: (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v),
  phone: isPhone,
  vin: (v) => /^[A-HJ-NPR-Z0-9]{17}$/i.test(v) && /\d/.test(v) && /[A-Z]/i.test(v),
  datetime: isDateTime,
  state: isState,
  zip: (v) => /^\d{5}(-?\d{4})?$/.test(v),
  year: isYear,
  make: isMake,
  vehicle: (v) => { const m = /^((?:19|20)\d\d)\s+(\S+)/.exec(v); return !!m && isYear(m[1]) && isMake(m[2]); },
  gender: (v) => /^(m|f|u|male|female)$/i.test(v),
  full_address: (v) => /^\d+\s+\S.*,\s*[A-Za-z]{2}[\s,]+\d{5}/.test(v),
  address: (v) => /^\d+[A-Za-z]?\s+[A-Za-z0-9]/.test(v) && /[A-Za-z]{2}/.test(v) || /^p\.?\s?o\.?\s*box/i.test(v),
  alpha: isAlpha,
  multiword: (v) => isAlpha(v) && /\S\s+\S/.test(v),
  firstname: (v) => FIRST_NAMES.has(v.toUpperCase().split(/\s+/)[0]),
};

function profile(rows, nCols) {
  const cols = [];
  for (let c = 0; c < nCols; c++) {
    const vals = [];
    for (const r of rows) {
      const v = (r[c] ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
      if (v && v.toUpperCase() !== 'NULL') vals.push(v);
    }
    const p = { n: vals.length, distinct: new Set(vals).size, samples: [...new Set(vals)].slice(0, 3) };
    for (const [k, t] of Object.entries(TESTS)) p[k] = vals.length ? vals.filter(t).length / vals.length : 0;
    p.avgLen = vals.length ? vals.reduce((a, v) => a + v.length, 0) / vals.length : 0;
    cols.push(p);
  }
  return cols;
}

function looksLikeHeader(row, next) {
  const cells = row.map(normHeader);
  const known = cells.filter((c) => ALIASES.has(c) || VICI_STD.some((v) => v[0] === c)).length;
  if (known >= 2 || (cells.length <= 3 && known >= 1)) return true;
  const hasData = (r) => r.some((c) => /\d{3,}/.test(c) || c.includes('@'));
  return !hasData(row) && !!next && hasData(next) && cells.every((c) => c.length < 40);
}

/**
 * @param rows   sample rows (arrays of strings) from the top of the file
 * @param forceHeader  true/false to override header detection, undefined to detect
 */
export function analyze(rows, forceHeader) {
  if (!rows.length) return { hasHeader: false, columns: [] };
  const hasHeader = forceHeader ?? looksLikeHeader(rows[0], rows[1]);
  const data = hasHeader ? rows.slice(1) : rows;
  const nCols = Math.max(...rows.slice(0, 50).map((r) => r.length));
  const prof = profile(data.slice(0, 400), nCols);
  const columns = Array.from({ length: nCols }, (_, i) => ({
    index: i,
    header: hasHeader ? String(rows[0][i] ?? '').trim().replace(/^"(.*)"$/, '$1') || `col_${i + 1}` : `col_${i + 1}`,
    field: null, by: null, samples: prof[i].samples,
  }));
  const used = new Set();
  const assign = (i, field, by) => {
    const c = columns[i];
    if (!c || c.field) return false;
    if (used.has(field) && field !== 'extra' && field !== 'ignore') return false;
    c.field = field; c.by = by; used.add(field);
    return true;
  };

  // 1. header names
  if (hasHeader) {
    columns.forEach((c, i) => {
      const h = normHeader(c.header);
      if (IGNORE_HEADERS.has(h)) assign(i, 'ignore', 'header');
      else if (ALIASES.has(h)) assign(i, ALIASES.get(h), 'header');
    });
  }

  // 2. headerless standard VICIdial layout
  if (!hasHeader && nCols >= 34 && prof[1].datetime > 0.8 && prof[11].phone > 0.6) {
    VICI_STD.forEach(([name, field], i) => { columns[i].header = name; assign(i, field, 'layout'); });
  }

  // A column named "address" that really holds "street, city, ST zip" gets split instead.
  if (!used.has('city') && !used.has('state') && !used.has('zip')) {
    const a = columns.find((c) => c.field === 'address1');
    if (a && prof[a.index].full_address >= 0.5) { a.field = 'full_address'; used.delete('address1'); used.add('full_address'); }
  }

  // 3. content
  const free = () => columns.filter((c) => !c.field && prof[c.index].n > 0).map((c) => c.index);
  const pick = (field, test, min, extra = () => true) => {
    for (const i of free()) if (prof[i][test] >= min && extra(prof[i], i)) { if (assign(i, field, 'content')) return i; }
    return -1;
  };
  const varied = (p) => p.n < 20 || p.distinct / p.n > 0.15;

  pick('email', 'email', 0.6);
  pick('vin', 'vin', 0.7);
  pick('phone', 'phone', 0.8);
  pick('alt_phone', 'phone', 0.8);
  pick('entry_date', 'datetime', 0.8);
  pick('vehicle', 'vehicle', 0.6);
  pick('full_address', 'full_address', 0.5);
  pick('address1', 'address', 0.6);
  const st = pick('state', 'state', 0.85, (p) => p.avgLen <= 2.5 || p.multiword < 0.5);
  pick('zip', 'zip', 0.8, varied);
  if (!used.has('vehicle')) {
    const mk = pick('vehicle_make', 'make', 0.7);
    pick('vehicle_year', 'year', 0.8);
    // model normally sits right after make
    if (mk >= 0 && !used.has('vehicle_model')) {
      for (const j of [mk + 1, mk - 1]) {
        const p = prof[j];
        if (p && !columns[j].field && p.n && p.phone < 0.2 && p.year < 0.5 && p.avgLen < 30 && p.distinct > 1) { assign(j, 'vehicle_model', 'content'); break; }
      }
    }
  }
  pick('gender', 'gender', 0.95, (p) => p.avgLen <= 6);

  // city: the alphabetic column sitting just before state
  const stateIdx = st >= 0 ? st : columns.findIndex((c) => c.field === 'state');
  if (stateIdx > 0 && !used.has('city') && !columns[stateIdx - 1].field && prof[stateIdx - 1].alpha > 0.8) assign(stateIdx - 1, 'city', 'content');

  // names
  if (!used.has('first_name') && !used.has('last_name') && !used.has('full_name')) {
    const fn = pick('first_name', 'firstname', 0.25, (p) => p.alpha > 0.8 && p.multiword < 0.4);
    if (fn >= 0) {
      let j = fn + 1;
      if (prof[j] && !columns[j].field && prof[j].avgLen <= 1.5) { assign(j, 'middle_initial', 'content'); j++; }
      if (prof[j] && !columns[j].field && prof[j].alpha > 0.8) assign(j, 'last_name', 'content');
      else if (fn > 0 && !columns[fn - 1].field && prof[fn - 1].alpha > 0.8) assign(fn - 1, 'last_name', 'content');
    } else {
      pick('full_name', 'multiword', 0.6, (p) => p.firstname > 0.15 || p.distinct / Math.max(p.n, 1) > 0.5);
    }
  }

  // anything left is kept as an extra field so no data is thrown away
  for (const c of columns) if (!c.field) { c.field = prof[c.index].n ? 'extra' : 'ignore'; c.by = null; }
  return { hasHeader, columns };
}
