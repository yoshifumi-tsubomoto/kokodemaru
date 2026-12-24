// 開発用: 架空の生徒のダミー答案スキャン（PDF）と名簿を作る。実際の生徒の情報は使わない
// 使い方: npx tsx scripts/make-dummy-scans.ts
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'
import { writeFileSync } from 'node:fs'
import { binarize } from '../src/core/gray'
import { analyzeTemplate } from '../src/core/template'
import { openPdf, renderPage, textItems } from './pdf-node'

const S = 150 / 72
GlobalFonts.registerFromPath('C:/Windows/Fonts/UDDigiKyokashoN-R.ttc', 'Tegaki')

// 再現できる乱数
let seed = 20261006
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)]

const keyDoc = await openPdf('../samples/seitourei.pdf')
const blankDoc = await openPdf('../samples/kaitouyoushi.pdf')
const key = await renderPage(keyDoc, 1, S)
const t = analyzeTemplate({
  gray: key.gray, bin: binarize(key.gray), scale: S, pageWidth: key.pageWidth, pageHeight: key.pageHeight,
  items: await textItems(keyDoc, 1), blankItems: await textItems(blankDoc, 1),
})
const blank = await renderPage(blankDoc, 1, S)

const NAMES = ['ダミー 一郎', 'ダミー 花子', 'テスト 次郎', 'テスト 桜', 'サンプル 三郎', 'サンプル 葵', 'カクウ 四郎', 'カクウ 楓', 'レイ 五郎', 'レイ 椿']
const ABSENT = new Set([4, 9]) // 欠席の出席番号
const roster = NAMES.map((n, i) => `2\t1\t${i + 1}\t${n}\tdummy${i + 1}@example.ed.jp`)
writeFileSync('../samples/dummy-roster.tsv', '学年\t組\t番\t氏名\tメール\n' + roster.join('\n') + '\n')

const allAnswers = t.questions.map(q => q.answer).filter(a => a && a.length < 12)
const pdf = await PDFDocument.create()

/** 1人分のダミー答案を作って PDF に1ページ足す */
async function addSheet(pdf: PDFDocument, i: number) {
  const W = blank.canvas.width, H = blank.canvas.height
  const sheet = createCanvas(W, H)
  const ctx = sheet.getContext('2d')
  ctx.drawImage(blank.canvas, 0, 0)
  ctx.fillStyle = '#222'
  ctx.textBaseline = 'middle'

  // 組・番・氏名
  ctx.font = `${13 * S}px Tegaki`
  ctx.fillText('1', 432 * S, 73 * S)
  ctx.fillText(String(i), 492 * S, 73 * S)
  ctx.fillText(NAMES[i - 1], 590 * S, 73 * S)

  const skill = 0.45 + rand() * 0.5 // 生徒ごとの正答率
  for (const q of t.questions) {
    const r = q.answerRect
    const x = (r.x + 20 + rand() * 12) * S, y = (r.y + Math.min(r.h, 26) / 2 + (rand() - 0.5) * 3) * S
    if (!q.answer) {
      // グラフの問題：線を引く
      ctx.strokeStyle = '#333'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo((r.x + 40) * S, (r.y + r.h - 25) * S)
      ctx.lineTo((r.x + 40 + 100 * skill + rand() * 30) * S, (r.y + 15 + rand() * 20) * S); ctx.stroke()
      continue
    }
    const roll = rand()
    if (roll > 0.95) continue // 無答
    let ans = q.answer
    if (roll > skill) ans = q.kind === 'symbol' ? pick(q.choices.filter(c => c !== q.answer)) : pick(allAnswers.filter(a => a !== q.answer))
    ctx.font = `${(12 + rand() * 2) * S}px Tegaki`
    const maxW = (r.w - 30) * S
    // 長い答えは解答欄の幅で折り返す
    let line = '', ly = y
    for (const ch of ans) {
      if (ctx.measureText(line + ch).width > maxW) { ctx.fillText(line, x, ly); line = ''; ly += 26 * S }
      line += ch
    }
    ctx.fillText(line, x, ly)
  }

  // スキャンのずれ・傾きを再現する
  const out = createCanvas(W, H)
  const o = out.getContext('2d')
  o.fillStyle = '#fff'; o.fillRect(0, 0, W, H)
  o.translate(W / 2 + (rand() - 0.5) * 20, H / 2 + (rand() - 0.5) * 20)
  o.rotate((rand() - 0.5) * 1.2 * Math.PI / 180)
  const sc = 1 + (rand() - 0.5) * 0.01
  o.scale(sc, sc)
  o.drawImage(sheet, -W / 2, -H / 2)

  const jpg = await pdf.embedJpg(out.toBuffer('image/jpeg', 80))
  const page = pdf.addPage([key.pageWidth, key.pageHeight])
  page.drawImage(jpg, { x: 0, y: 0, width: key.pageWidth, height: key.pageHeight })
}

for (let i = 1; i <= NAMES.length; i++) if (!ABSENT.has(i)) await addSheet(pdf, i)
writeFileSync('../samples/dummy-scan.pdf', await pdf.save())

// 遅れて受けた生徒（欠席者）の答案。本体のダミーが変わらないよう、乱数を別にして最後に作る
seed = 777
const late = await PDFDocument.create()
for (const i of ABSENT) await addSheet(late, i)
writeFileSync('../samples/dummy-late.pdf', await late.save())
console.log('dummy-late.pdf pages', late.getPageCount())
console.log('dummy-scan.pdf pages', pdf.getPageCount(), '/ roster', NAMES.length, '(absent', [...ABSENT].join(','), ')')
