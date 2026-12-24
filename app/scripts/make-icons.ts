// アプリのアイコン（PWA でアプリとして置いたときの絵）を作る。白地に赤い〇（採点の印）
// 使い方: npx tsx scripts/make-icons.ts  → public/icons/*.png、public/favicon.svg
import { createCanvas } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'

const RED = '#d6283b'
mkdirSync('public/icons', { recursive: true })

/** size：画像の大きさ、safe：絵を収める割合（maskable は端が切られるので小さめにする） */
function icon(size: number, safe: number, rounded: boolean) {
  const c = createCanvas(size, size)
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  if (rounded) {
    const r = size * 0.18
    g.beginPath()
    g.moveTo(r, 0); g.arcTo(size, 0, size, size, r); g.arcTo(size, size, 0, size, r); g.arcTo(0, size, 0, 0, r); g.arcTo(0, 0, size, 0, r)
    g.closePath(); g.fill()
  } else g.fillRect(0, 0, size, size)
  // 筆で書いたような〇：少し傾けた楕円を、書き始めと書き終わりを重ねて描く
  const cx = size / 2, cy = size / 2, rx = size * safe * 0.36, ry = size * safe * 0.33
  g.strokeStyle = RED
  g.lineCap = 'round'
  g.lineWidth = size * safe * 0.11
  g.beginPath()
  g.ellipse(cx, cy, rx, ry, -0.25, -Math.PI * 0.62, Math.PI * 1.45)
  g.stroke()
  return c.toBuffer('image/png')
}

writeFileSync('public/icons/icon-192.png', icon(192, 1, true))
writeFileSync('public/icons/icon-512.png', icon(512, 1, true))
writeFileSync('public/icons/maskable-512.png', icon(512, 0.72, false))
writeFileSync('public/icons/apple-touch-icon.png', icon(180, 0.9, false))
writeFileSync('public/favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="12" fill="#fff"/>
<path d="M18 16 A23 21 -14 1 1 13 36" fill="none" stroke="${RED}" stroke-width="7" stroke-linecap="round"/>
</svg>
`)
console.log('icons written')
