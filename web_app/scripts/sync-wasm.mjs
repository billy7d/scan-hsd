import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [
  join(root, 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'),
  join(root, 'node_modules/zxing-wasm/dist/full/zxing_full.wasm'),
];
let src = candidates.find((p) => existsSync(p));
if (!src) {
  const readerDir = join(root, 'node_modules/zxing-wasm/dist/reader');
  if (existsSync(readerDir)) {
    const found = readdirSync(readerDir).find((f) => f.endsWith('.wasm'));
    if (found) src = join(readerDir, found);
  }
}
if (!src) {
  console.error('Không tìm thấy file zxing_reader.wasm trong node_modules/zxing-wasm.');
  process.exit(1);
}
const destDir = join(root, 'public/wasm');
mkdirSync(destDir, { recursive: true });
const dest = join(destDir, 'zxing_reader.wasm');
copyFileSync(src, dest);
console.log(`Đã chép ${src} → ${dest}`);
