// 開発用: 正答例PDFを解析して結果を表示し、確認用の画像を書き出す
// 使い方: npx tsx scripts/analyze-template.ts ../samples/seitourei.pdf [白紙の解答用紙.pdf] [出力.png]
import { writeFileSync } from 'node:fs'
import { binarize } from '../src/core/gray'
import { analyzeTemplate } from '../src/core/template'
import { openPdf, renderPage, textItems } from './pdf-node'

const [keyPath, blankPath, outPng] = process.argv.slice(2)
const scale = 150 / 72
const doc = await openPdf(keyPath)
const r = await renderPage(doc, 1, scale)
const items = await textItems(doc, 1)
const blankItems = blankPath ? await textItems(await openPdf(blankPath), 1) : []
const t = analyzeTemplate({ gray: r.gray, bin: binarize(r.gray), scale, pageWidth: r.pageWidth, pageHeight: r.pageHeight, items, blankItems })

console.log('frame', t.frame.map(p => `(${p.x.toFixed(1)},${p.y.toFixed(1)})`).join(' '))
console.log('questions', t.questions.length)
console.log('fields', JSON.stringify(t.fields))
for (const q of t.questions) {
  console.log(String(q.no).padStart(2), q.viewpoint === 'thinking' ? '思' : '知', q.kind === 'symbol' ? `記号[${q.choices.join('')}]` : '手採点', JSON.stringify(q.answer))
}

if (outPng) {
  const ctx = r.canvas.getContext('2d')
  ctx.lineWidth = 3
  for (const q of t.questions) {
    const a = q.answerRect
    ctx.strokeStyle = q.kind === 'symbol' ? 'rgba(220,0,0,0.8)' : 'rgba(0,90,220,0.8)'
    ctx.strokeRect(a.x * scale + 3, a.y * scale + 3, a.w * scale - 6, a.h * scale - 6)
    ctx.fillStyle = 'rgba(0,160,0,0.9)'
    ctx.font = 'bold 22px sans-serif'
    ctx.fillText(String(q.no), a.x * scale + 6, a.y * scale + 24)
  }
  ctx.strokeStyle = 'rgba(150,0,200,0.9)'
  for (const [k, f] of Object.entries(t.fields ?? {})) {
    ctx.strokeRect(f.x * scale, f.y * scale, f.w * scale, f.h * scale)
    ctx.fillStyle = 'rgba(150,0,200,0.9)'; ctx.fillText(k, f.x * scale, f.y * scale - 2)
  }
  ctx.strokeStyle = 'rgba(255,140,0,0.9)'
  ctx.beginPath()
  t.frame.forEach((p, i) => (i ? ctx.lineTo(p.x * scale, p.y * scale) : ctx.moveTo(p.x * scale, p.y * scale)))
  ctx.closePath(); ctx.stroke()
  writeFileSync(outPng, r.canvas.toBuffer('image/png'))
}
