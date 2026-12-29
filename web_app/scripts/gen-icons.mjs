// Sinh icon PNG 192x192 và 512x512 không cần thư viện ngoài (zlib có sẵn trong Node).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function insideRoundRect(x, y, rx, ry, rw, rh, rad) {
  if (x < rx || x >= rx + rw || y < ry || y >= ry + rh) return false;
  const cx = Math.min(Math.max(x, rx + rad), rx + rw - rad);
  const cy = Math.min(Math.max(y, ry + rad), ry + rh - rad);
  return (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
}

function renderIcon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = size / 512;
  const bars = [
    [128, 18], [158, 10], [180, 26], [218, 12], [242, 22], [276, 10], [298, 28], [338, 12], [362, 22],
  ];
  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    const gy = y / s;
    for (let x = 0; x < size; x++) {
      const gx = x / s;
      // Nền xanh lá #2E7D32 (alpha 255 cho icon iOS maskable sạch viền).
      let r = 0x2e, g = 0x7d, b = 0x32, a = 0xff;
      // Thẻ trắng bo góc ở giữa.
      if (insideRoundRect(gx, gy, 88, 136, 336, 240, 28)) {
        r = 0xff; g = 0xff; b = 0xff;
        // Vạch mã.
        if (gy >= 176 && gy <= 336) {
          for (const [bx, bw] of bars) {
            if (gx >= bx && gx < bx + bw) {
              r = 0x2e; g = 0x7d; b = 0x32;
              break;
            }
          }
        }
        // Tia quét màu đỏ.
        if (gx >= 112 && gx <= 400 && gy >= 248 && gy <= 262) {
          r = 0xd3; g = 0x2f; b = 0x2f;
        }
      }
      const p = rowOff + 1 + x * 4;
      raw[p] = r; raw[p + 1] = g; raw[p + 2] = b; raw[p + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const outDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'public');
writeFileSync(join(outDir, 'icon-192.png'), renderIcon(192));
writeFileSync(join(outDir, 'icon-512.png'), renderIcon(512));
console.log('Đã tạo icon-192.png và icon-512.png');
