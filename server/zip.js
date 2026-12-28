// Minimal streaming ZIP writer (deflate, data descriptors). No dependencies.
// Each file must stay under 4 GB, and so must the whole archive.
import zlib from 'node:zlib';

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * @param out    writable stream (the HTTP response)
 * @param files  async iterable of { name, stream } where stream is a readable of file bytes
 */
export async function writeZip(out, files) {
  const { time, date } = dosTime(new Date());
  const entries = [];
  let offset = 0;
  const write = async (buf) => {
    offset += buf.length;
    if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
  };

  for await (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const start = offset;
    // flags: bit 3 = sizes follow the data, bit 11 = UTF-8 name
    await write(Buffer.concat([u32(0x04034b50), u16(20), u16(0x0808), u16(8), u16(time), u16(date), u32(0), u32(0), u32(0), u16(name.length), u16(0), name]));
    let crc = 0;
    let size = 0;
    let csize = 0;
    const deflate = zlib.createDeflateRaw({ level: 6 });
    const pump = (async () => { for await (const c of deflate) { csize += c.length; await write(c); } })();
    for await (const chunk of f.stream) {
      crc = zlib.crc32(chunk, crc);
      size += chunk.length;
      if (!deflate.write(chunk)) await new Promise((r) => deflate.once('drain', r));
    }
    deflate.end();
    await pump;
    await write(Buffer.concat([u32(0x08074b50), u32(crc), u32(csize), u32(size)]));
    entries.push({ name, crc, size, csize, start });
  }

  const cdStart = offset;
  for (const e of entries) {
    await write(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0x0808), u16(8), u16(time), u16(date), u32(e.crc), u32(e.csize), u32(e.size),
      u16(e.name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(e.start), e.name]));
  }
  const cdSize = offset - cdStart;
  await write(Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cdSize), u32(cdStart), u16(0)]));
  out.end();
}
