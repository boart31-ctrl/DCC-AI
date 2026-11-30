// Library import of a bare manifest.json (no pictures): wrap it in the one-entry, stored ZIP the content
// importer expects (docs/CONTENT_IMPORT.md). Zip tools on Windows/macOS add folders and extra fields the
// strict importer refuses, so GMs who only typed or generated JSON never have to make a ZIP themselves.
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @returns {Blob} application/zip with manifest.json (stored). Throws on invalid JSON. */
export function manifestZip(text) {
  JSON.parse(text); // a readable error here beats a server refusal
  const name = new TextEncoder().encode('manifest.json');
  const data = new TextEncoder().encode(text);
  const crc = crc32(data);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true);
  local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
  local.setUint16(26, name.length, true);
  const central = new DataView(new ArrayBuffer(46));
  central.setUint32(0, 0x02014b50, true); central.setUint16(4, 20, true); central.setUint16(6, 20, true);
  central.setUint32(16, crc, true); central.setUint32(20, data.length, true); central.setUint32(24, data.length, true);
  central.setUint16(28, name.length, true);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
  end.setUint32(12, 46 + name.length, true); end.setUint32(16, 30 + name.length + data.length, true);
  return new Blob([local, name, data, central, name, end], { type: 'application/zip' });
}
