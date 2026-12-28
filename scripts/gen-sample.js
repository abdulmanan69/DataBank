// Generates a VICIdial-style tab-delimited lead export for testing.
//   node scripts/gen-sample.js <rows> <outfile> [--no-header] [--seed N]
import fs from 'node:fs';
const n = Number(process.argv[2] || 100000);
const file = process.argv[3] || 'sample.txt';
const header = !process.argv.includes('--no-header');
let seed = Number(process.argv[process.argv.indexOf('--seed') + 1]) || 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const FIRST = ['James', 'Mary', 'John', 'Patricia', 'Robert', 'Jennifer', 'Michael', 'Linda', 'David', 'Susan', 'Carlos', 'Maria', 'Kevin', 'Nancy', 'Brian', 'Karen'];
const LAST = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Wilson', 'Anderson', 'Taylor', 'Thomas', 'Moore', "O'Neil"];
const STREET = ['Main St', 'Oak Ave', 'Pine Rd', 'Maple Dr', 'Cedar Ln', 'Elm St', 'Lake View Blvd', 'Sunset Ct'];
const PLACES = [['Dallas', 'TX', '75'], ['Houston', 'TX', '77'], ['Miami', 'FL', '33'], ['Orlando', 'FL', '32'], ['Phoenix', 'AZ', '85'], ['Atlanta', 'GA', '30'], ['Los Angeles', 'CA', '90'], ['San Diego', 'CA', '92'], ['Chicago', 'IL', '60'], ['Columbus', 'OH', '43'], ['Newark', 'NJ', '07'], ['Boston', 'MA', '02']];
const CARS = { Toyota: ['Camry', 'Corolla', 'RAV4', 'Tacoma'], Honda: ['Civic', 'Accord', 'CR-V'], Ford: ['F-150', 'Escape', 'Explorer', 'Mustang'], Chevy: ['Silverado', 'Malibu', 'Equinox'], Nissan: ['Altima', 'Sentra', 'Rogue'], BMW: ['328i', 'X5'], Jeep: ['Wrangler', 'Grand Cherokee'], Hyundai: ['Elantra', 'Sonata'], Kia: ['Optima', 'Sorento'], Dodge: ['Ram 1500', 'Charger'] };
const MAKES = Object.keys(CARS);
const STATUS = ['NEW', 'NA', 'A', 'B', 'DNC', 'NI', 'SALE', 'CALLBK', 'DROP'];
const cols = ['lead_id', 'entry_date', 'modify_date', 'status', 'user', 'vendor_lead_code', 'source_id', 'list_id', 'gmt_offset_now', 'called_since_last_reset', 'phone_code', 'phone_number', 'title', 'first_name', 'middle_initial', 'last_name', 'address1', 'address2', 'address3', 'city', 'state', 'province', 'postal_code', 'country_code', 'gender', 'date_of_birth', 'alt_phone', 'email', 'security_phrase', 'comments', 'called_count', 'last_local_call_time', 'rank', 'owner', 'entry_list_id', 'car_year', 'car_make', 'car_model'];
const p2 = (x) => String(x).padStart(2, '0');
const out = fs.createWriteStream(file);
if (header) out.write(cols.join('\t') + '\n');
let i = 0;
(function write() {
  let ok = true;
  while (i < n && ok) {
    const [city, st, zp] = pick(PLACES);
    const mk = pick(MAKES);
    const f = pick(FIRST), l = pick(LAST);
    const phone = String(2000000000 + Math.floor(rnd() * 7999999999));
    const d = `20${p2(18 + Math.floor(rnd() * 8))}-${p2(1 + Math.floor(rnd() * 12))}-${p2(1 + Math.floor(rnd() * 28))}`;
    const row = [1000 + i, `${d} 10:${p2(Math.floor(rnd() * 60))}:00`, `${d} 12:00:00`, pick(STATUS), 'VDAD', 'V' + i, 'web', 1000 + Math.floor(rnd() * 5), '-5.00', 'N', '1', phone,
      rnd() < 0.5 ? 'Mr' : 'Ms', f, pick(['A', 'B', '', 'J']), l, `${100 + Math.floor(rnd() * 9900)} ${pick(STREET)}`, rnd() < 0.1 ? 'Apt ' + Math.floor(rnd() * 90) : '', '', city, st, '', zp + String(Math.floor(rnd() * 1000)).padStart(3, '0'), 'USA',
      pick(['M', 'F', 'U']), `19${50 + Math.floor(rnd() * 50)}-${p2(1 + Math.floor(rnd() * 12))}-${p2(1 + Math.floor(rnd() * 28))}`, '', `${f}.${l}${i % 97}@example.com`.toLowerCase().replace("'", ''), '', rnd() < 0.05 ? 'wants "quote" asap' : '', Math.floor(rnd() * 12), `${d} 15:00:00`, '0', '', '0',
      1998 + Math.floor(rnd() * 28), mk, pick(CARS[mk])];
    ok = out.write(row.join('\t') + '\n');
    i++;
  }
  if (i < n) out.once('drain', write); else out.end(() => console.log(`wrote ${n} rows to ${file}`));
})();
