// Streaming delimited-text parser tuned for big dialer exports.
// Tab and pipe files are split verbatim (quotes are literal text there).
// Comma and semicolon files get RFC 4180 quote handling, including multi-line fields.

const MAX_PENDING = 64 * 1024;

function parseQuoted(line, delim) {
  const out = [];
  let i = 0;
  const n = line.length;
  while (i <= n) {
    if (line[i] === '"') {
      let v = '';
      i++;
      for (;;) {
        const q = line.indexOf('"', i);
        if (q < 0) { v += line.slice(i); i = n; break; }
        v += line.slice(i, q);
        if (line[q + 1] === '"') { v += '"'; i = q + 2; continue; }
        i = q + 1;
        break;
      }
      const d = line.indexOf(delim, i);
      if (d < 0) { out.push(v + line.slice(i)); break; }
      out.push(v + line.slice(i, d));
      i = d + 1;
    } else {
      const d = line.indexOf(delim, i);
      if (d < 0) { out.push(line.slice(i)); break; }
      out.push(line.slice(i, d));
      i = d + 1;
    }
  }
  return out;
}

function oddQuotes(s) {
  let c = 0;
  for (let i = s.indexOf('"'); i >= 0; i = s.indexOf('"', i + 1)) c++;
  return c & 1;
}

export class DelimParser {
  constructor(delim) {
    this.delim = delim;
    this.quotes = delim === ',' || delim === ';';
    this.buf = '';
    this.pending = null;
  }

  /** Feed a decoded chunk; complete rows are pushed onto `out`. */
  feed(str, out) {
    const s = this.buf ? this.buf + str : str;
    let start = 0;
    for (;;) {
      const nl = s.indexOf('\n', start);
      if (nl < 0) break;
      this._line(s.slice(start, nl), out);
      start = nl + 1;
    }
    this.buf = s.slice(start);
  }

  end(out) {
    if (this.buf) this._line(this.buf, out);
    this.buf = '';
    if (this.pending !== null) {
      const p = this.pending;
      this.pending = null;
      for (const l of p.split('\n')) if (l) out.push(l.split(this.delim));
    }
  }

  _line(line, out) {
    if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
    if (this.pending !== null) {
      line = this.pending + '\n' + line;
      this.pending = null;
    } else if (line === '') return;

    if (!this.quotes || line.indexOf('"') < 0) {
      out.push(line.split(this.delim));
      return;
    }
    if (oddQuotes(line)) {
      if (line.length < MAX_PENDING) { this.pending = line; return; }
      // Runaway quote: the file is not really quoted. Emit what we have line by line.
      for (const l of line.split('\n')) if (l) out.push(l.split(this.delim));
      return;
    }
    out.push(parseQuoted(line, this.delim));
  }
}

export function detectDelimiter(sample) {
  const lines = sample.split('\n').filter((l) => l.trim()).slice(0, 30);
  let best = ',';
  let bestScore = 0;
  for (const d of ['\t', '|', ',', ';']) {
    const counts = lines.map((l) => l.split(d).length - 1);
    const min = Math.min(...counts);
    if (min === 0) continue;
    const same = counts.filter((c) => c === counts[0]).length / counts.length;
    const score = min * (0.5 + same);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}
