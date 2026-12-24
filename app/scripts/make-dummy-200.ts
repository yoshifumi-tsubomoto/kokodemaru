// 開発用: 学年全員分（5クラス×40人＝200人、欠席を除く）の架空のダミー答案と名簿を作る（重さの確認用）。実際の生徒の情報は使わない
// 使い方: npx tsx scripts/make-dummy-200.ts
// 出力: samples/dummy200-roster.tsv（名簿）、samples/dummy200-class1.pdf 〜 class5.pdf（クラスごとの答案）
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'
import { writeFileSync } from 'node:fs'
import { binarize } from '../src/core/gray'
import { analyzeTemplate } from '../src/core/template'
import { openPdf, renderPage, textItems } from './pdf-node'

const S = 150 / 72
GlobalFonts.registerFromPath('C:/Windows/Fonts/UDDigiKyokashoN-R.ttc', 'Tegaki')

// 再現できる乱数
let seed = 20261022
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

const CLASSES = 5, PER = 40
const FAMILY = ['ダミー', 'テスト', 'サンプル', 'カクウ', 'レイ', 'カリ', 'ミホン', 'タメシ']
const GIVEN = ['一郎', '花子', '次郎', '桜', '三郎', '葵', '四郎', '楓', '五郎', '椿']
const nameOf = (c: number, n: number) => `${FAMILY[(c * 7 + n) % FAMILY.length]} ${GIVEN[(c * 3 + n) % GIVEN.length]}`
/** クラスごとに2人欠席 */
const absentOf = (c: number) => new Set([((c * 7) % PER) + 1, ((c * 13 + 5) % PER) + 1])

const rows: string[] = []
for (let c = 1; c <= CLASSES; c++) for (let n = 1; n <= PER; n++) {
  rows.push(['2', String(c), String(n), nameOf(c, n), `dummy${c}${String(n).padStart(2, '0')}@example.ed.jp`].join('\t'))
}
writeFileSync('../samples/dummy200-roster.tsv', '学年\t組\t番\t氏名\tメール\n' + rows.join('\n') + '\n')

const allAnswers = t.questions.map(q => q.answer).filter(a => a && a.length < 12)

/** 1人分のダミー答案を作って PDF に1ページ足す */
async function addSheet(pdf: PDFDocument, cls: number, i: number) {
  const W = blank.canvas.width, H = blank.canvas.height
  const sheet = createCanvas(W, H)
  const ctx = sheet.getContext('2d')
  ctx.drawImage(blank.canvas, 0, 0)
  ctx.fillStyle = '#222'
  ctx.textBaseline = 'middle'

  // 組・番・氏名
  ctx.font = `${13 * S}px Tegaki`
  ctx.fillText(String(cls), 432 * S, 73 * S)
  ctx.fillText(String(i), 492 * S, 73 * S)
  ctx.fillText(nameOf(cls, i), 590 * S, 73 * S)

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

for (let cls = 1; cls <= CLASSES; cls++) {
  const pdf = await PDFDocument.create()
  const absent = absentOf(cls)
  for (let i = 1; i <= PER; i++) if (!absent.has(i)) await addSheet(pdf, cls, i)
  writeFileSync(`../samples/dummy200-class${cls}.pdf`, await pdf.save())
  console.log(`class ${cls}: ${pdf.getPageCount()} pages (absent ${[...absent].join(',')})`)
}
