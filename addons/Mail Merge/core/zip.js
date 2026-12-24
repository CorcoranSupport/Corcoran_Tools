// Minimal ZIP writer (enough for a .docx). Deflates when the runtime has CompressionStream, otherwise stores.

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null; // "deflate-raw" not supported here
  }
}

// files: [{ name, data: string | Uint8Array }] -> Uint8Array
export async function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const raw = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const packed = await deflate(raw);
    const useDeflate = packed && packed.length < raw.length;
    const body = useDeflate ? packed : raw;

    // version, flags (UTF-8 names), method, time, date (1980-01-01), crc, sizes, name length, extra length
    const meta = new DataView(new ArrayBuffer(26));
    meta.setUint16(0, 20, true);
    meta.setUint16(2, 0x0800, true);
    meta.setUint16(4, useDeflate ? 8 : 0, true);
    meta.setUint16(6, 0, true);
    meta.setUint16(8, 0x21, true);
    meta.setUint32(10, crc32(raw), true);
    meta.setUint32(14, body.length, true);
    meta.setUint32(18, raw.length, true);
    meta.setUint16(22, name.length, true);
    meta.setUint16(24, 0, true);
    const metaBytes = new Uint8Array(meta.buffer);

    const local = new Uint8Array(4 + 26 + name.length);
    local.set([0x50, 0x4b, 0x03, 0x04]);
    local.set(metaBytes, 4);
    local.set(name, 30);
    parts.push(local, body);

    const entry = new Uint8Array(46 + name.length);
    const view = new DataView(entry.buffer);
    entry.set([0x50, 0x4b, 0x01, 0x02]);
    view.setUint16(4, 20, true); // version made by
    entry.set(metaBytes, 6);
    view.setUint32(42, offset, true); // comment length, disk, attributes stay 0
    entry.set(name, 46);
    central.push(entry);

    offset += local.length + body.length;
  }
  const centralSize = central.reduce((n, e) => n + e.length, 0);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  end.set([0x50, 0x4b, 0x05, 0x06]);
  view.setUint16(8, files.length, true);
  view.setUint16(10, files.length, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const p of [...parts, ...central, end]) { out.set(p, at); at += p.length; }
  return out;
}
