import { exec, DB } from './ch.js';

// Columns written by the importer, in TSV order.
export const DATA_COLS = [
  'phone', 'alt_phone', 'title', 'first_name', 'middle_initial', 'last_name',
  'address1', 'address2', 'city', 'state', 'zip', 'country',
  'email', 'gender', 'dob',
  'vehicle_year', 'vehicle_make', 'vehicle_model', 'vin', 'mileage',
  'status', 'list_id', 'vendor_lead_code', 'source_id', 'called_count',
  'entry_date', 'last_call', 'owner', 'agent', 'comments', 'extra',
];

const COL_DEFS = `
  phone String, alt_phone String,
  title String, first_name String, middle_initial String, last_name String,
  address1 String, address2 String,
  city LowCardinality(String), state LowCardinality(String), zip String, country LowCardinality(String),
  email String, gender LowCardinality(String), dob Nullable(Date32),
  vehicle_year UInt16, vehicle_make LowCardinality(String), vehicle_model LowCardinality(String),
  vin String, mileage UInt32,
  status LowCardinality(String), list_id LowCardinality(String), vendor_lead_code String, source_id String,
  called_count UInt32, entry_date Nullable(DateTime), last_call Nullable(DateTime),
  owner String, agent LowCardinality(String), comments String, extra String`;

// What makes two records "the same lead".
//   phone_vehicle (default): same phone + same year/make/model
//   phone: same phone, whatever the vehicle
// Records without a phone fall back to name + street address + zip.
export const DEDUPE_MODE = process.env.DEDUPE_MODE === 'phone' ? 'phone' : 'phone_vehicle';
const ident = `if(phone != '', phone, concat('n|', lowerUTF8(first_name), '|', lowerUTF8(last_name), '|', lowerUTF8(address1), '|', zip))`;
export const KEY_EXPR = DEDUPE_MODE === 'phone'
  ? `sipHash128(${ident})`
  : `sipHash128(${ident}, toString(vehicle_year), vehicle_make, vehicle_model)`;

export async function createStaging(name, importId, sourceFile) {
  await exec(`DROP TABLE IF EXISTS ${name}`);
  await exec(
    `CREATE TABLE ${name} (${COL_DEFS},
      import_id UInt32 DEFAULT ${Number(importId)},
      source_file LowCardinality(String) DEFAULT {src:String},
      key FixedString(16) MATERIALIZED ${KEY_EXPR}
    ) ENGINE = Memory`,
    { src: sourceFile },
  );
}

export async function migrate() {
  await exec(`CREATE DATABASE IF NOT EXISTS ${DB}`, {}, {}, { noDb: true });

  // Main bank. Sorted for filter locality + compression; the bloom indexes serve point lookups.
  await exec(`CREATE TABLE IF NOT EXISTS leads (
      key FixedString(16), ${COL_DEFS},
      import_id UInt32, source_file LowCardinality(String), imported_at DateTime DEFAULT now(),
      INDEX ix_key key TYPE bloom_filter(0.01) GRANULARITY 4,
      INDEX ix_phone phone TYPE bloom_filter(0.01) GRANULARITY 4
    ) ENGINE = MergeTree
    ORDER BY (state, vehicle_make, vehicle_year, vehicle_model, zip)`);

  // Every key in the bank, sorted by key: the duplicate check reads this, not the wide table.
  await exec(`CREATE TABLE IF NOT EXISTS lead_keys (key FixedString(16)) ENGINE = MergeTree ORDER BY key`);
  await exec(`CREATE MATERIALIZED VIEW IF NOT EXISTS lead_keys_mv TO lead_keys AS SELECT key FROM leads`);

  await exec(`CREATE TABLE IF NOT EXISTS imports (
      id UInt32, filename String, status LowCardinality(String),
      total UInt64, inserted UInt64, duplicates UInt64, invalid UInt64, error String,
      started_at DateTime, finished_at Nullable(DateTime), ver UInt64
    ) ENGINE = ReplacingMergeTree(ver) ORDER BY id`);

  await exec(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS phone_n UInt64 MATERIALIZED toUInt64OrZero(phone)`);

  // Scrub lists (DNC, blacklist, sold...) and the in-memory set used to hide them.
  await exec(`CREATE TABLE IF NOT EXISTS suppressed (list LowCardinality(String), phone_n UInt64, added DateTime DEFAULT now())
    ENGINE = ReplacingMergeTree ORDER BY (list, phone_n)`);
  await exec(`CREATE TABLE IF NOT EXISTS supp_set (phone_n UInt64) ENGINE = Set`);

  // Numbers handed out by export runs, so later runs can skip them.
  await exec(`CREATE TABLE IF NOT EXISTS exported (run_id UInt32, phone_n UInt64, key FixedString(16), slice UInt8)
    ENGINE = MergeTree ORDER BY (run_id, phone_n)`);
  await exec(`CREATE TABLE IF NOT EXISTS exported_set (phone_n UInt64) ENGINE = Set`);
  await exec(`CREATE TABLE IF NOT EXISTS export_runs (
      id UInt32, at DateTime, name String, requested UInt64, exported UInt64,
      status LowCardinality(String), payload String, ver UInt64
    ) ENGINE = ReplacingMergeTree(ver) ORDER BY id`);

  await exec(`CREATE TABLE IF NOT EXISTS saved_filters (
      id UInt64, name String, payload String, deleted UInt8, ver UInt64
    ) ENGINE = ReplacingMergeTree(ver) ORDER BY id`);

  await exec(`CREATE TABLE IF NOT EXISTS settings (k String, v String) ENGINE = ReplacingMergeTree ORDER BY k`);
}
