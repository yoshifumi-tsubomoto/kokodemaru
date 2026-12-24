// 問題用紙の問題文を、解答用紙の通し番号に結びつける（すべて端末の中で計算する）。
// ・問題用紙（Wordから保存したPDF）を「大問の前置き」と「小問の問題文」に切り分ける
// ・解答用紙の印刷の文字（大問の数字・小問の (1)）と罫線から、通し番号ごとの大問・小問を求める
import type { BinImage } from './gray'
import type { Question, TextItem } from './types'

export interface PaperSection {
  daimon: number
  /** 大問の前置き（実験の説明など。最初の小問より前の文） */
  intro: string
  shomon: { no: number; text: string }[]
}

/** 問題の大問・小問（解答用紙から求めたもの） */
export interface QuestionSection { daimon: number; shomon: number }

const num = (s: string) => Number(s.normalize('NFKC'))

/** 文字の塊を行にまとめる（上から順、行の中は左から順） */
function rowsOf(items: TextItem[]): { x: number; y: number; text: string }[] {
  const rows: TextItem[][] = []
  for (const it of [...items].filter(i => i.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const r = rows.find(r => Math.abs(r[0].y - it.y) < Math.max(it.h, r[0].h) * 0.5)
    if (r) r.push(it)
    else rows.push([it])
  }
  return rows.map(r => {
    r.sort((a, b) => a.x - b.x)
    return { x: r[0].x, y: r[0].y, text: r.map(i => i.str).join('').trim() }
  })
}

const DAIMON = /^([0-9０-９]{1,2})\s*[.．]\s*(.*)$/
const SHOMON = /^[（(]\s*([0-9０-９]{1,2})\s*[)）]\s*(.*)$/

/**
 * 問題用紙を切り分ける（pages：ページごとの文字の塊）。
 * 大問は「1.」「2.」…（行の先頭・左端）、小問は「(1)」「(2)」…。図の中の数字を大問と間違えないよう、大問は1から順に増えるものだけを数える
 */
export function parseQuestionPaper(pages: TextItem[][]): PaperSection[] {
  const rows = pages.flatMap(p => rowsOf(p))
  const sections: PaperSection[] = []
  const heads = rows.filter(r => DAIMON.test(r.text))
  if (!heads.length) return sections
  // 大問の番号の左端（「1.」の行のうち、いちばん左）
  const daimonX = Math.min(...heads.map(r => r.x))
  let cur: PaperSection | null = null
  let shomon: { no: number; text: string } | null = null
  for (const r of rows) {
    const d = DAIMON.exec(r.text)
    if (d && Math.abs(r.x - daimonX) < 3 && num(d[1]) === (sections.at(-1)?.daimon ?? 0) + 1) {
      cur = { daimon: num(d[1]), intro: d[2], shomon: [] }
      sections.push(cur)
      shomon = null
      continue
    }
    if (!cur) continue // 表紙など、最初の大問より前
    const s = SHOMON.exec(r.text)
    if (s && num(s[1]) === (cur.shomon.at(-1)?.no ?? 0) + 1) {
      shomon = { no: num(s[1]), text: s[2] }
      cur.shomon.push(shomon)
      continue
    }
    if (shomon) shomon.text += r.text
    else cur.intro += r.text
  }
  return sections
}

/**
 * 解答用紙から、通し番号ごとの大問・小問を求める。
 * 小問の「(1)」や大問の数字は、縦に結合したマスの真ん中に印刷されているので、行の位置ではなく、
 * 罫線で区切られたマス（どの行が同じマスに入っているか）で判断する。
 * items：正答例（または白紙の解答用紙）の文字、bin：正答例の画像（黒=1）、scale：画像の画素÷ポイント
 */
export function sectionsOfSheet(questions: Pick<Question, 'no' | 'answerRect' | 'numberRect'>[], items: TextItem[], bin: BinImage, scale: number): Map<number, QuestionSection> {
  const out = new Map<number, QuestionSection>()
  // 通し番号の文字は除く（隣の列の通し番号を大問の数字と間違えないように）
  const inNumber = (it: TextItem) => questions.some(q => {
    const r = q.numberRect, cx = it.x + it.w / 2, cy = it.y + it.h / 2
    return cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h
  })
  const labels = items.filter(it => it.str.trim() && !inNumber(it))
  // 解答欄の左端がそろっている問題を、表の1つの列とみなす
  const cols: (typeof questions)[] = []
  for (const q of [...questions].sort((a, b) => a.answerRect.x - b.answerRect.x)) {
    const c = cols.find(c => Math.abs(c[0].answerRect.x - q.answerRect.x) < 5)
    if (c) c.push(q)
    else cols.push([q])
  }
  /** 横の罫線があるか（y：ポイント。x0〜x1 の間で、黒が6割以上の画素の行が y±2画素にあるか） */
  const lineAt = (y: number, x0: number, x1: number) => {
    const px0 = Math.max(0, Math.round(x0 * scale)), px1 = Math.min(bin.width - 1, Math.round(x1 * scale))
    if (px1 <= px0) return false
    for (let dy = -2; dy <= 2; dy++) {
      const py = Math.round(y * scale) + dy
      if (py < 0 || py >= bin.height) continue
      let n = 0
      for (let x = px0; x <= px1; x++) n += bin.data[py * bin.width + x]
      if (n >= (px1 - px0 + 1) * 0.6) return true
    }
    return false
  }
  for (const col of cols) {
    col.sort((a, b) => a.answerRect.y - b.answerRect.y)
    const left = col[0].answerRect.x
    const top = col[0].answerRect.y, bottom = col.at(-1)!.answerRect.y + col.at(-1)!.answerRect.h
    const band = labels.filter(it => it.x + it.w <= left + 2 && it.x > left - 110 && it.y + it.h / 2 > top && it.y + it.h / 2 < bottom)
    const shomonLabels = band.filter(it => { const m = SHOMON.exec(it.str.trim()); return !!m && m[2] === '' })
    const daimonLabels = band.filter(it => /^[0-9０-９]{1,2}$/.test(it.str.trim()))
    // それぞれの文字の並ぶ列（横の範囲）
    const span = (ls: TextItem[]) => (ls.length ? [Math.min(...ls.map(l => l.x)) - 1, Math.max(...ls.map(l => l.x + l.w)) + 1] as const : null)
    const sSpan = span(shomonLabels), dSpan = span(daimonLabels)
    /** 罫線で区切られたマスごとに、行をまとめる */
    const cells = (sp: readonly [number, number] | null) => {
      const groups: (typeof col)[] = []
      for (const [i, q] of col.entries()) {
        const prev = col[i - 1]
        const boundary = prev ? (prev.answerRect.y + prev.answerRect.h + q.answerRect.y) / 2 : 0
        if (!prev || !sp || lineAt(boundary, sp[0], sp[1])) groups.push([q])
        else groups.at(-1)!.push(q)
      }
      return groups
    }
    /** マスの中にある文字（縦の真ん中がマスの中） */
    const labelIn = (g: typeof col, ls: TextItem[]) => {
      const y0 = g[0].answerRect.y, y1 = g.at(-1)!.answerRect.y + g.at(-1)!.answerRect.h
      return ls.find(l => l.y + l.h / 2 >= y0 - 1 && l.y + l.h / 2 <= y1 + 1)
    }
    const sOf = new Map<number, number>(), dOf = new Map<number, number>()
    for (const g of cells(sSpan)) {
      const l = labelIn(g, shomonLabels)
      if (l) for (const q of g) sOf.set(q.no, num(SHOMON.exec(l.str.trim())![1]))
    }
    for (const g of cells(dSpan)) {
      const l = labelIn(g, daimonLabels)
      if (l) for (const q of g) dOf.set(q.no, num(l.str.trim()))
    }
    // 大問が分からない行は、同じ列のすぐ上の行と同じ大問とみなす
    let lastD = 0
    for (const q of col) {
      const d = dOf.get(q.no) ?? lastD
      lastD = d
      const s = sOf.get(q.no)
      if (d && s) out.set(q.no, { daimon: d, shomon: s })
    }
  }
  return out
}
