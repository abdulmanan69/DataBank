# DataBank

A lead bank for VICIdial exports. Upload files, keep one copy of every lead, filter, export.

## Run

```
copy .env.example .env      (set APP_PASSWORD before putting it on a network)
docker compose up -d --build
```

Open http://localhost:8080

## Deploy on a server

Any Linux server with Docker (2 CPU / 4 GB RAM works for a few million leads; give it more for 100M+).

```
git clone https://github.com/abdulmanan69/DataBank.git
cd DataBank
sh deploy.sh
```

`deploy.sh` creates `.env` with a generated web password and database password (it prints the web password once),
then builds and starts everything. Open `http://<server-ip>:8080` and sign in.

- Update to the newest code: run `sh deploy.sh` again. Leads are kept (Docker volume `chdata`).
- Choose your own values on first run: `APP_PASSWORD=mypass PORT=80 sh deploy.sh`.
- Open the port in the server firewall, for example `ufw allow 8080/tcp`.
- The site is plain HTTP. For HTTPS put it behind a reverse proxy (Caddy, Nginx, Traefik) or deploy through Coolify:
  new resource, Docker Compose, this repository, and set `APP_PASSWORD` and `CLICKHOUSE_PASSWORD` in its environment.
- Backup: `docker run --rm -v databank_chdata:/d -v $PWD:/b alpine tar czf /b/databank-backup.tgz -C /d .` while the stack is stopped.

## Development

Without rebuilding the image:

```
docker compose up -d clickhouse
set CLICKHOUSE_PASSWORD=databank
npm start
```

`npm run sample -- 100000 sample.txt` writes a fake VICIdial export for testing.

## How it works

- **Storage**: ClickHouse, a column store. Filters and counts over 100M+ rows read only the columns they need.
  The `leads` table is sorted by state, make, year, model, zip.
- **No duplicates**: every lead gets a 128-bit key. `DEDUPE_MODE=phone_vehicle` (default) keys on phone + car year/make/model,
  `DEDUPE_MODE=phone` keys on phone alone. Leads without a phone key on name + street + zip. All keys live in the small
  `lead_keys` table; each import batch is checked against it, and only one import writes at a time, so the check is exact.
  Pick the mode before the first import.
- **Import**: the file is uploaded as a stream, split into blocks, parsed and cleaned on worker threads
  (phones to 10 digits, states to 2 letters, zips to 5 digits, makes to one spelling such as CHEVY -> CHEVROLET),
  then loaded 500,000 rows at a time.
- **Column detection**: by header name, then by the standard VICIdial export layout for files with no header,
  then by the values themselves (phone, email, zip, state, year, make, VIN, street address, names).
  Combined columns are split: `2015 Chevy Silverado`, `Brown, Dan K`, `12 Main St, Dallas, TX 75001`.
  Columns that match nothing are kept with the lead as extra fields. You confirm the mapping before each import.
- **Files**: delimited text (tab, comma, pipe, semicolon), any size. Excel files must be saved as CSV first.

## Scrub lists and exports

- **Scrub lists** (Scrub Lists tab): DNC, Blacklist, Sold, or any name. Upload a file or paste numbers; every phone number found is added.
  A number on any list is hidden from the Lead List and never exported. Lead Detail has "Add to DNC", "Mark Sold", "Add to Blacklist".
- **Export** (Lead List, Export button): type how many numbers you need. Optional mix rows give a share to a status, make,
  model, year or any combination ("60% Status SALE", "20% Toyota + Camry + 2015-2019"). Shares that cannot be met are filled from
  other matching leads. With no mix rows the pick is random.
- **No repeats**: each export records its numbers; later exports skip them. One row per phone number in every file.
  The Exports tab lists every run, lets you download it again, or release its numbers so they can be exported again.
- **Dialer template**: `phone_number, first_name, middle_initial, last_name, address, make, model, city, state, Year, postal_code, date_of_birth, email`.

Developing: point the dev server at its own database so test data never mixes with the bank: `set CLICKHOUSE_DB=databank_test`.

## Settings (.env)

| Name | Meaning |
| --- | --- |
| `APP_PASSWORD` | Password for the web interface. Empty means no login. |
| `DEDUPE_MODE` | `phone_vehicle` or `phone`. |
| `CLICKHOUSE_PASSWORD` | Database password. |
| `PORT` | Web port, default 8080. |
| `IMPORT_WORKERS` | Parser threads, default half the CPU cores. |

## Layout

```
server/index.js      HTTP API + static files
server/importer.js   import queue, worker pool, duplicate check
server/worker.js     parse + normalize a block of the file
server/detect.js     column detection
server/normalize.js  cleaning and splitting of values
server/exporter.js   export runs, percentage mix, no-repeat tracking
server/scrub.js      scrub lists (DNC, blacklist, sold)
server/filters.js    filter definitions, JSON -> SQL (bound parameters only)
server/schema.js     tables
public/              interface (plain HTML/CSS/JS)
```
