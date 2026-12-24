// アイコンのもとの SVG から、app/public のアイコンを書き出す。
// 使い方（app フォルダで）：
//   npm install --no-save @resvg/resvg-js@2
//   node icon-source/render.mjs
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const here = fileURLToPath(new URL('.', import.meta.url));
const pub = fileURLToPath(new URL('../public/', import.meta.url));
const jobs = [
  ['icon.svg', 'icons/icon-192.png', 192],
  ['icon.svg', 'icons/icon-512.png', 512],
  ['full.svg', 'icons/maskable-512.png', 512],
  ['full.svg', 'icons/apple-touch-icon.png', 180],
];
for (const [src, out, size] of jobs) {
  const png = new Resvg(readFileSync(here + src, 'utf8'), { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(pub + out, png);
  console.log(`${out}（${size}×${size}）`);
}
copyFileSync(here + 'icon.svg', pub + 'favicon.svg');
console.log('favicon.svg');
