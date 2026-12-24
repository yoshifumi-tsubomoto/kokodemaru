// 開発用: 実際の答案スキャンで外枠検出と位置合わせの精度を確かめる。
// 個人情報保護のため、画像や文字は一切出力せず、ページごとの数値だけを表示する。
// 使い方: npx tsx scripts/check-scans.ts 正答例.pdf 答案スキャン.pdf
import { binarize } from '../src/core/gray'
import { detectFrame } from '../src/core/frame'
import { applyH, homography, type Quad } from '../src/core/homography'
import { detectHLines, detectVLines } from '../src/core/lines'
import { openPdf, renderPage } from './pdf-node'

const [keyPath, scanPath] = process.argv.slice(2)
const scale = 150 / 72
const key = await renderPage(await openPdf(keyPath), 1, scale)
const kbin = binarize(key.gray)
const kframe = detectFrame(kbin)!
// テンプレートの罫線上の点（位置合わせの評価用）
const pts: { x: number; y: number }[] = []
for (const l of detectHLines(kbin, Math.round(18 * scale))) for (let x = l.x1 + 3; x < l.x2 - 3; x += 6) pts.push({ x, y: l.y })
for (const l of detectVLines(kbin, Math.round(20 * scale))) for (let y = l.y1 + 3; y < l.y2 - 3; y += 6) pts.push({ x: l.x, y })

const scan = await openPdf(scanPath)
console.log('pages', scan.numPages, 'templateLinePoints', pts.length)
console.log('page conf  skew°  align(±1px) align(±2px) ms')
for (let p = 1; p <= scan.numPages; p++) {
  const t0 = performance.now()
  const r = await renderPage(scan, p, scale)
  const bin = binarize(r.gray)
  const f = detectFrame(bin)
  if (!f) { console.log(p, 'FRAME NOT FOUND'); continue }
  const H = homography(kframe.corners as Quad, f.corners)
  const score = (tol: number) => {
    let hit = 0
    for (const q of pts) {
      const m = applyH(H, q)
      let ok = false
      for (let dy = -tol; dy <= tol && !ok; dy++) for (let dx = -tol; dx <= tol && !ok; dx++) {
        const x = Math.round(m.x) + dx, y = Math.round(m.y) + dy
        if (x >= 0 && y >= 0 && x < bin.width && y < bin.height && bin.data[y * bin.width + x]) ok = true
      }
      if (ok) hit++
    }
    return (hit / pts.length * 100).toFixed(1) + '%'
  }
  console.log(String(p).padStart(4), f.confidence.toFixed(2), f.skewDeg.toFixed(2).padStart(6), score(1).padStart(8), score(2).padStart(8), Math.round(performance.now() - t0))
}
