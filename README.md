# DataBank

A lead bank for VICIdial exports. Upload files, keep one copy of every lead, filter, export.

## Run

```
copy .env.example .env
docker compose up -d --build
```

Open http://localhost:8080 and sign in with **admin / admin123**. Change the password right away (Change Password, top right).

## Deploy on a server

Any Linux server with Docker (2 CPU / 4 GB RAM works for a few million leads; give it more for 100M+).

```
git clone https://github.com/abdulmanan69/DataBank.git
cd DataBank
sh deploy.sh
```

`deploy.sh` creates `.env` with a generated database password, then builds and starts everything.
Open `http://<server-ip>:8080`, sign in with **admin / admin123**, and change the password at once: the default is public knowledge.

Recommended server: Ubuntu Server 24.04 LTS (64-bit x86), Docker installed with `curl -fsSL https://get.docker.com | sh`.

- Update to the newest code: run `sh deploy.sh` again. Leads are kept (Docker volume `chdata`).
- Another port on first run: `PORT=80 sh deploy.sh`.
- Forgot the password: `docker compose exec app rm /data/auth.json && docker compose restart app` resets it to admin / admin123.
- Open the port in the server firewall, for example `ufw allow 8080/tcp`.
- The site is plain HTTP. For HTTPS put it behind a reverse proxy (Caddy, Nginx, Traefik) or deploy through Coolify:
  new resource, Docker Compose, this repository, and set `CLICKHOUSE_PASSWORD` in its environment.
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

## Sign-in and users

- First sign-in: **admin / admin123**. A red bar stays on screen until that password is changed.
- **Change Password** and **Sign Out** are at the top right.
- **Users** (top right, admins only): add accounts, set a new password for someone, remove an account.
  Role "User" can do everything except manage users; role "Admin" can do everything.
- Passwords are stored as scrypt hashes in `auth.json` on the app's data volume. Ten wrong tries from one address lock sign-in for 15 minutes.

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
| `APP_USER`, `APP_PASSWORD` | Optional first-start account instead of admin / admin123. Ignored once the account exists. |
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
server/auth.js       accounts, sessions, password hashing
server/zip.js        zip writer for multi-file exports
server/exporter.js   export runs, percentage mix, no-repeat tracking
server/scrub.js      scrub lists (DNC, blacklist, sold)
server/filters.js    filter definitions, JSON -> SQL (bound parameters only)
server/schema.js     tables
public/              interface (plain HTML/CSS/JS)
```
