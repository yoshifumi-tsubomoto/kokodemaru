// 正答例（Wordから保存したPDF）を解析し、解答欄・通し番号・正答・観点を取り出す
import { binarize, otsuThreshold, type BinImage, type GrayImage } from './gray'
import { detectHLines, detectVLines, type HLine, type VLine } from './lines'
import { detectFrame } from './frame'
import type { FieldKey, PrintedText, Question, Rect, Template, TextItem } from './types'
import { looksLikeTerm } from './term'
import { looksLikeExplain } from './explain'
import { sectionsOfSheet, type PaperSection } from './paper'

/** 全角英数を半角にそろえる。①〜⑳はそのまま残す */
export function normalizeText(s: string): string {
  return [...s].map(ch => (ch >= '①' && ch <= '⑳') ? ch : ch.normalize('NFKC')).join('').trim()
}

const KATAKANA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'
const LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** 1文字の記号問題なら選択肢の候補を返す（既定はア〜エ／A〜D、正答がそれより後ろなら正答まで） */
export function guessChoices(answer: string): string[] | null {
  if ([...answer].length !== 1) return null
  for (const set of [KATAKANA, LATIN, 'abcdefghijklmnopqrstuvwxyz']) {
    const i = set.indexOf(answer)
    if (i >= 0) return [...set.slice(0, Math.max(4, i + 1))]
  }
  const c = answer.charCodeAt(0)
  if (c >= 0x2460 && c <= 0x2473) {
    const n = Math.max(4, c - 0x2460 + 1)
    return Array.from({ length: n }, (_, k) => String.fromCharCode(0x2460 + k))
  }
  return null
}

/**
 * 記号を順不同で複数答える問題なら選択肢の候補を返す（「ア・ウ」「アとウ」「A,C」など。記号は2〜5個）。
 * 選択肢は、いちばん後ろの記号までを含むように1文字の問題と同じく決める
 */
export function guessMultiChoices(answer: string): string[] | null {
  const parts = [...answer.normalize('NFKC').replace(/[・、,，\sと]/g, '')]
  if (parts.length < 2 || parts.length > 5 || new Set(parts).size !== parts.length) return null
  for (const set of [KATAKANA, LATIN, 'abcdefghijklmnopqrstuvwxyz']) {
    if (!parts.every(c => set.includes(c))) continue
    const last = Math.max(...parts.map(c => set.indexOf(c)))
    return [...set.slice(0, Math.max(4, last + 1))]
  }
  const raw = [...answer.replace(/[・、,，\sと]/g, '')]
  if (raw.length >= 2 && raw.every(c => c >= '①' && c <= '⑳')) {
    const n = Math.max(4, ...raw.map(c => c.charCodeAt(0) - 0x2460 + 1))
    return Array.from({ length: n }, (_, k) => String.fromCharCode(0x2460 + k))
  }
  return null
}

/** 整数だけの文字のうち、1,2,3…と並ぶ書体を「通し番号」とみなす */
function pickNumberItems(items: TextItem[]): TextItem[] {
  const byFont = new Map<string, TextItem[]>()
  for (const it of items) {
    if (!/^\d{1,3}$/.test(normalizeText(it.str))) continue
    byFont.set(it.font, [...(byFont.get(it.font) ?? []), it])
  }
  let best: TextItem[] = []
  for (const list of byFont.values()) {
    const nums = new Set(list.map(it => Number(normalizeText(it.str))))
    let n = 0
    while (nums.has(n + 1)) n++
    if (n > best.length) best = list.filter(it => Number(normalizeText(it.str)) <= n)
  }
  return best.sort((a, b) => Number(normalizeText(a.str)) - Number(normalizeText(b.str)))
}

function mode(values: number[]): number {
  const hist = new Array<number>(256).fill(0)
  for (const v of values) hist[v]++
  // 文字の黒（128未満）は背景ではないので除く
  let best = 255
  for (let v = 128; v < 256; v++) if (hist[v] > hist[best]) best = v
  return best
}

export interface AnalyzeInput {
  gray: GrayImage
  bin: BinImage
  /** 画像の画素数 ÷ PDFポイント */
  scale: number
  pageWidth: number
  pageHeight: number
  items: TextItem[]
  /** 白紙の解答用紙の文字（任意）。正答例から「図1」「①」などの印刷済みラベルを取り除くのに使う */
  blankItems?: TextItem[]
}

/** テスト名に入れない見出しの言葉（解答用紙の上の組・番・氏名などの欄） */
const NOT_TITLE = new Set(['組', '番', '氏名', '名前', '点数', '得点', '点', '年', '解答用紙', '解答欄', '答案用紙'])

/**
 * 解答用紙のいちばん上（外枠より上）の文字から、テスト名を作る（例：「令和8年度 2学期期末考査 2学年理科」）。
 * 組・番・氏名・点数の欄の見出しと「解答用紙」は除く。見つからなければ ''
 */
export function guessTitle(items: TextItem[], frameTop: number): string {
  const above = items.filter(it => it.str.trim() && it.y + it.h <= frameTop + 2)
  // 行ごとにまとめる（上から）
  const lines: TextItem[][] = []
  for (const it of [...above].sort((a, b) => a.y - b.y)) {
    const line = lines.find(l => Math.abs(l[0].y - it.y) < Math.max(l[0].h, it.h) / 2)
    if (line) line.push(it); else lines.push([it])
  }
  const fieldOnly = /^(組|番|氏名|名前|点数|得点|点)+$/
  for (const line of lines) {
    let title = ''
    let prev: TextItem | null = null
    for (const it of line.sort((a, b) => a.x - b.x)) {
      const w = normalizeText(it.str).replace(/解答用紙|解答欄|答案用紙/g, '').replace(/[()（）\s:：_＿]/g, '')
      if (!w || NOT_TITLE.has(w) || fieldOnly.test(w)) { prev = null; continue }
      // 字のすき間（字の高さの半分より狭い）はつなげ、離れていれば空白を入れる
      const near = prev && it.x - (prev.x + prev.w) < it.h * 0.5
      title += (title && !near ? ' ' : '') + w
      prev = it
    }
    if (title.replace(/\s/g, '').length >= 4) return title.slice(0, 40)
  }
  return ''
}

/**
 * 解答欄の中の正答例の文字を、答えと、印刷の文字（白紙にも同じ場所にある「記号」「名称」「図1」「①」など）に分ける。
 * 正答例の PDF では「P　名称　リンパ管」のように、印刷の文字と答えが1つのかたまりになっていることがあるので、
 * かたまりの中に白紙の文字が入っていれば、その部分だけを除く
 */
export function splitPrinted(inside: TextItem[], blankItems: TextItem[]): { answerItems: TextItem[]; labels: PrintedText[] } {
  const answerItems: TextItem[] = []
  const labels: PrintedText[] = []
  const label = (b: TextItem): PrintedText => ({ x: b.x, y: b.y, w: b.w, h: b.h, text: normalizeText(b.str) })
  for (const it of inside) {
    const text = normalizeText(it.str)
    // 白紙で、このかたまりと同じ行・同じ横の範囲にある文字
    const near = blankItems.filter(b => {
      if (!normalizeText(b.str)) return false
      const tol = Math.max(2, Math.min(it.h, b.h) / 2)
      const bx = b.x + b.w / 2
      return Math.abs(b.y + b.h / 2 - (it.y + it.h / 2)) < tol && bx > it.x - 2 && bx < it.x + it.w + 2
    }).sort((a, b) => a.x - b.x)
    const same = near.find(b => normalizeText(b.str) === text)
    if (same) { labels.push(label(same)); continue }
    let rest = text
    for (const b of near) {
      const t = normalizeText(b.str)
      const i = rest.indexOf(t)
      if (i < 0) continue
      rest = rest.slice(0, i) + rest.slice(i + t.length)
      labels.push(label(b))
    }
    if (rest.trim()) answerItems.push(rest === text ? it : { ...it, str: rest })
  }
  return { answerItems, labels }
}

/**
 * 白紙の解答用紙の文字から、各問題の解答欄の中に印刷された文字（小問の記号など）を求める。
 * 白紙には答えが書かれていないので、解答欄の中の文字はすべて印刷の文字。解析し直さずに、今の設定のまま足せる
 */
export function printedFromBlank(questions: Question[], blankItems: TextItem[]): Question[] {
  return questions.map(q => {
    const r = q.answerRect
    const printed = blankItems
      .filter(it => {
        const mx = it.x + it.w / 2, my = it.y + it.h / 2
        return it.str.trim() && mx > r.x && mx < r.x + r.w && my > r.y && my < r.y + r.h
      })
      .map(it => ({ x: it.x, y: it.y, w: it.w, h: it.h, text: normalizeText(it.str) }))
    // 正答に、印刷の言葉（「記号」「名称」など、2字以上で英数字だけでないもの）がまざっていれば除く。
    // 「B」「②」のような1字は、答えの一部（「BTB溶液」など）のこともあるので、ここでは除かない
    let answer = q.answer
    for (const p of printed) {
      if (p.text.length < 2 || /^[\x20-\x7e]+$/.test(p.text)) continue
      const i = answer.indexOf(p.text)
      const rest = i < 0 ? answer : (answer.slice(0, i) + answer.slice(i + p.text.length)).trim()
      if (rest) answer = rest
    }
    return { ...q, printed, answer }
  })
}

/**
 * 通し番号の欄の中の1点（画素）から、その行の通し番号の欄と解答欄を求める。
 * 通し番号の欄は、上下の横線と左右の縦線で囲まれたマス。解答欄は、その左隣のマス（行の上から下まで通る縦線で区切る）
 */
function rowBox(hlines: HLine[], vlines: VLine[], scale: number, cx: number, cy: number): { numberRect: Rect; answerRect: Rect } | null {
  const above = hlines.filter(l => l.y < cy && l.x1 <= cx && cx <= l.x2).sort((a, b) => b.y - a.y)[0]
  const below = hlines.filter(l => l.y > cy && l.x1 <= cx && cx <= l.x2).sort((a, b) => a.y - b.y)[0]
  if (!above || !below) return null
  const top = above.y + above.thickness / 2, bottom = below.y - below.thickness / 2
  // マスの縦の区切りは、その行の上から下まで通っている線だけ（グラフの目盛り線などを除く）
  const tol = 3 * scale
  const covers = (l: { y1: number; y2: number }) => l.y1 <= top + tol && l.y2 >= bottom - tol
  const right = vlines.filter(l => l.x > cx && covers(l)).sort((a, b) => a.x - b.x)[0]
  const left = vlines.filter(l => l.x < cx && covers(l)).sort((a, b) => b.x - a.x)[0]
  if (!right || !left) return null
  const ansLeft = vlines.filter(l => l.x < left.x - 2 && covers(l)).sort((a, b) => b.x - a.x)[0]
  if (!ansLeft) return null
  const toPt = (x1: number, y1: number, x2: number, y2: number): Rect =>
    ({ x: x1 / scale, y: y1 / scale, w: (x2 - x1) / scale, h: (y2 - y1) / scale })
  return {
    numberRect: toPt(left.x + left.thickness / 2, top, right.x - right.thickness / 2, bottom),
    answerRect: toPt(ansLeft.x + ansLeft.thickness / 2, top, left.x - left.thickness / 2, bottom),
  }
}

/**
 * 通し番号を囲む印が □（四角）か ○（丸）か。共通テストなどでは □＝思考・判断・表現、○＝知識・技能。
 * 欄の中の黒い所の外周（いちばん上・下の行、いちばん左・右の列）に、まっすぐな線が通っていれば □。分からなければ null
 */
export function numberMark(bin: BinImage, r: Rect, scale: number): 'square' | 'circle' | null {
  const v = numberMarkScore(bin, r, scale)
  // 中教研の解答用紙・正答例では □ が 0.69 以上、○ が 0.58 以下だった（ブラウザで描いた画像を含む）。その間は分からないことにする
  return v === null ? null : v >= 0.63 ? 'square' : v < 0.6 ? 'circle' : null
}

/** 印の外形の4辺に、黒がどれだけ続いているか（0〜1。□は1に近い）。印がなければ null */
export function numberMarkScore(bin: BinImage, r: Rect, scale: number): number | null {
  // 欄の罫線を含めないよう、内側だけを見る
  const pad = Math.round(3 * scale)
  const x1 = Math.round(r.x * scale) + pad, y1 = Math.round(r.y * scale) + pad
  const x2 = Math.round((r.x + r.w) * scale) - pad, y2 = Math.round((r.y + r.h) * scale) - pad
  if (x2 - x1 < 6 || y2 - y1 < 6) return null
  const dark = (x: number, y: number) => bin.data[y * bin.width + x] === 1
  // 黒い所が集まっている範囲（印の外形）
  let bx1 = x2, bx2 = x1, by1 = y2, by2 = y1, n = 0
  for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) {
    if (!dark(x, y)) continue
    n++
    if (x < bx1) bx1 = x
    if (x > bx2) bx2 = x
    if (y < by1) by1 = y
    if (y > by2) by2 = y
  }
  const w = bx2 - bx1 + 1, h = by2 - by1 + 1
  if (n < 10 || w < 8 || h < 8) return null
  // 外形の辺の上（±1画素）に、黒がどれだけ続いているか
  const rowCover = (y: number) => {
    let c = 0
    for (let x = bx1; x <= bx2; x++) if (dark(x, y) || (y > 0 && dark(x, y - 1)) || dark(x, y + 1)) c++
    return c / w
  }
  const colCover = (x: number) => {
    let c = 0
    for (let y = by1; y <= by2; y++) if (dark(x, y) || (x > 0 && dark(x - 1, y)) || dark(x + 1, y)) c++
    return c / h
  }
  const edges = [rowCover(by1), rowCover(by2), colCover(bx1), colCover(bx2)]
  // □ は4辺とも端から端まで黒い。○ は辺の真ん中あたりしか触れない
  return edges.reduce((a, b) => a + b, 0) / 4
}

/**
 * 文字のデータがない（スキャンした）正答例・解答用紙：罫線だけから、通し番号の列と解答欄を見つける。
 * 通し番号の列は「広い列（解答欄）のすぐ右の、細い列」。番号は、左の列から順に、上から下へ 1, 2, 3… と付ける
 */
export function analyzeScannedTemplate(input: Omit<AnalyzeInput, 'items' | 'blankItems'>): Template {
  const { bin, gray, scale } = input
  // スキャンの罫線は薄い灰色のことが多いので、明るめの境目で白黒にしてから探す。かすれて途切れた所も少しはつなぐ
  const lineBin = binarize(gray, Math.max(otsuThreshold(gray), 215))
  const hlines = detectHLines(lineBin, Math.round(18 * scale), 3)
  const vlines = detectVLines(lineBin, Math.round(20 * scale), 3)
  const frame = detectFrame(bin)
  if (!frame) throw new Error('解答用紙の外枠が見つかりませんでした')
  const fx1 = Math.min(frame.corners[0].x, frame.corners[3].x), fx2 = Math.max(frame.corners[1].x, frame.corners[2].x)
  const fy1 = Math.min(frame.corners[0].y, frame.corners[1].y), fy2 = Math.max(frame.corners[2].y, frame.corners[3].y)
  const fw = fx2 - fx1, fh = fy2 - fy1

  // 外枠の高さの半分以上にわたる縦線（同じ位置の途切れた線は合わせて数える）が、列の区切り
  const near = 3 * scale
  const groups: { x: number; len: number; y1: number; y2: number }[] = []
  for (const l of [...vlines].sort((a, b) => a.x - b.x)) {
    if (l.x < fx1 - near || l.x > fx2 + near) continue
    const g = groups.find(x => Math.abs(x.x - l.x) <= near)
    if (g) { g.len += l.y2 - l.y1; g.y1 = Math.min(g.y1, l.y1); g.y2 = Math.max(g.y2, l.y2) } else groups.push({ x: l.x, len: l.y2 - l.y1, y1: l.y1, y2: l.y2 })
  }
  // （外枠は下の組・番・氏名の欄まで含むことがあるので、高さの35%で区切りとみなす。解答欄の中のグラフの目盛り線はこれより短い）
  const cuts = groups.filter(g => g.len >= fh * 0.35).sort((a, b) => a.x - b.x)
  const cols = cuts.slice(1).map((g, i) => ({ x1: cuts[i].x, x2: g.x, w: g.x - cuts[i].x, y1: Math.max(cuts[i].y1, g.y1), y2: Math.min(cuts[i].y2, g.y2) }))
  // 解答欄の列（外枠の幅の2割以上）と、そのすぐ右の細い列（通し番号）の組
  const pairs = cols.flatMap((c, i) => {
    const n = cols[i + 1]
    return c.w >= fw * 0.2 && n && n.w < fw * 0.08 ? [{ ans: c, num: n }] : []
  })

  // 見出しの行（「通し番号」などの文字）：外枠の上の近くで、外枠の幅の9割以上にわたる横線より上は飛ばす
  const header = hlines.filter(l => l.y > fy1 + near && l.y < fy1 + fh * 0.12 && l.x2 - l.x1 >= fw * 0.9).sort((a, b) => a.y - b.y)[0]

  const questions: Question[] = []
  const toPt = (x1: number, y1: number, x2: number, y2: number): Rect =>
    ({ x: x1 / scale, y: y1 / scale, w: (x2 - x1) / scale, h: (y2 - y1) / scale })
  for (const { ans, num } of pairs) {
    // 表の上は見出しの行の下（なければ外枠の上）。下は、通し番号の列を囲む縦線が通っている所まで（下の組・番・氏名の欄などは入れない）
    const top = header ? header.y : fy1, bottom = num.y2
    const ys = hlines.filter(l => l.x1 <= num.x1 + near && l.x2 >= num.x2 - near && l.y > top + near && l.y < bottom - near)
      .map(l => l.y).sort((a, b) => a - b)
    const rows = [top, ...ys, bottom].filter((y, i, a) => i === 0 || y - a[i - 1] > 4 * scale)
    for (let i = 0; i + 1 < rows.length; i++) {
      const y1 = rows[i], y2 = rows[i + 1]
      if (y2 - y1 < 8 * scale) continue
      // 解答欄は、解答欄の列の全幅（「①」「②」に分かれた行も、1つの通し番号なら1つの欄。小さな記号の文字も入る）
      const numberRect = toPt(num.x1, y1, num.x2, y2)
      questions.push({
        no: questions.length + 1, answerRect: toPt(ans.x1, y1, num.x1, y2), numberRect,
        // 通し番号が □ で囲まれていれば思考・判断・表現（○ や分からないときは知識・技能。表で直せる）
        viewpoint: numberMark(lineBin, numberRect, scale) === 'square' ? 'thinking' : 'knowledge',
        answer: '', kind: 'manual', choices: [], points: 1,
      })
    }
  }

  const tableBottom = Math.max(...pairs.map(p => p.num.y2), fy1)
  const fields = scannedFields(hlines, vlines, tableBottom, fw, scale, toPt)

  return {
    pageWidth: input.pageWidth,
    pageHeight: input.pageHeight,
    frame: frame.corners.map(p => ({ x: p.x / scale, y: p.y / scale })) as Template['frame'],
    questions,
    ...(fields ? { fields } : {}),
    scanned: true,
  }
}

/**
 * スキャンした解答用紙の、表の下の帯（「2年｜組｜番｜氏名｜（名前）｜得点｜（点数）」）から、組・番・氏名・点数の欄を見つける。
 * 帯の中の細いマス（「氏名」「得点」の見出し）を手がかりに、氏名の見出しの右＝氏名、左に1つ＝番、2つ＝組、得点の見出しの右＝点数とする。
 * この並びでなければ見つけない（画面で描く）
 */
function scannedFields(
  hlines: HLine[], vlines: VLine[], tableBottom: number, fw: number, scale: number,
  toPt: (x1: number, y1: number, x2: number, y2: number) => Rect,
): Template['fields'] | null {
  const near = 3 * scale
  // 表の下にある、外枠の幅の3割以上の横線で、上下に並んだ2本（帯の上と下）。同じ高さで途切れた線は1本にまとめる
  const merged: HLine[] = []
  for (const l of hlines.filter(h => h.y > tableBottom + near).sort((a, b) => a.y - b.y || a.x1 - b.x1)) {
    const m = merged.find(x => Math.abs(x.y - l.y) <= near)
    if (m) { m.x1 = Math.min(m.x1, l.x1); m.x2 = Math.max(m.x2, l.x2) } else merged.push({ ...l })
  }
  const lines = merged.filter(l => l.x2 - l.x1 >= fw * 0.3).sort((a, b) => a.y - b.y)
  for (let i = 0; i + 1 < lines.length; i++) {
    const top = lines[i], bottom = lines.slice(i + 1).find(l => l.y - top.y >= 15 * scale && l.x1 < top.x2 && l.x2 > top.x1)
    if (!bottom) continue
    const x1 = Math.max(top.x1, bottom.x1), x2 = Math.min(top.x2, bottom.x2)
    // 帯の上から下まで通る縦線が、マスの区切り（かすれて途切れた線は、同じ位置の線を合わせて帯の高さの半分あればよい）
    const bandH = bottom.y - top.y
    const marks: { x: number; len: number }[] = []
    for (const v of [...vlines].sort((a, b) => a.x - b.x)) {
      if (v.x < x1 - near || v.x > x2 + near) continue
      const len = Math.min(v.y2, bottom.y) - Math.max(v.y1, top.y)
      if (len <= 0) continue
      const m = marks.find(x => Math.abs(x.x - v.x) <= near)
      if (m) m.len += len
      else marks.push({ x: v.x, len })
    }
    const xs = marks.filter(m => m.len >= bandH * 0.5).map(m => m.x).sort((a, b) => a - b)
    if (xs.length < 4) continue
    const cells = xs.slice(1).map((x, k) => ({ x1: xs[k], x2: x, w: x - xs[k] }))
    const labels = cells.flatMap((c, k) => (c.w < fw * 0.04 ? [k] : []))
    const nameLabel = labels[0]
    if (nameLabel === undefined || nameLabel < 2 || !cells[nameLabel + 1]) continue
    // 組と番のマスは同じくらいの幅のはず。大きく違えば、区切りの線を見落としている（間違った所に入れるより、画面で描いてもらう）
    const [cw, nw] = [cells[nameLabel - 2].w, cells[nameLabel - 1].w]
    if (Math.max(cw, nw) > Math.min(cw, nw) * 1.6) continue
    const rect = (k: number) => toPt(cells[k].x1, top.y, cells[k].x2, bottom.y)
    const scoreLabel = labels[1]
    return {
      cls: rect(nameLabel - 2), num: rect(nameLabel - 1), name: rect(nameLabel + 1),
      ...(scoreLabel !== undefined && cells[scoreLabel + 1] ? { score: rect(scoreLabel + 1) } : {}),
    }
  }
  return null
}

export function analyzeTemplate(input: AnalyzeInput): Template {
  const { gray, bin, scale, items, blankItems = [] } = input
  const hlines = detectHLines(bin, Math.round(18 * scale)) // 文字の横画（最大14pt程度）より長いものだけ
  const vlines = detectVLines(bin, Math.round(20 * scale)) // 1行の高さ（約24pt）以上の縦線だけ
  const frame = detectFrame(bin)
  if (!frame) throw new Error('解答用紙の外枠が見つかりませんでした')

  const questions: Question[] = []
  for (const num of pickNumberItems(items)) {
    const cx = (num.x + num.w / 2) * scale, cy = (num.y + num.h / 2) * scale
    const box = rowBox(hlines, vlines, scale, cx, cy)
    if (!box) continue
    const { numberRect, answerRect } = box

    // 網掛けの判定：網掛けは番号の文字の背景だけにかかるので、番号の文字の範囲でいちばん多い明るさ（最頻値）を見る
    // （背景は一様な色なので最頻値になる。白なら255付近、網掛けなら灰色）
    const px: number[] = []
    for (let y = Math.ceil(num.y * scale) + 1; y < (num.y + num.h) * scale - 1; y++) {
      for (let x = Math.ceil(num.x * scale) + 1; x < (num.x + num.w) * scale - 1; x++) {
        px.push(gray.data[y * gray.width + x])
      }
    }
    const shaded = mode(px) < 240

    const inside = items.filter(it => {
      const mx = it.x + it.w / 2, my = it.y + it.h / 2
      return mx > answerRect.x && mx < answerRect.x + answerRect.w && my > answerRect.y && my < answerRect.y + answerRect.h
    })
    const { answerItems, labels } = splitPrinted(inside, blankItems)
    const answer = normalizeText(answerItems
      .sort((a, b) => (Math.abs(a.y - b.y) < a.h / 2 ? a.x - b.x : a.y - b.y))
      .map(it => it.str).join(''))
    const choices = guessChoices(answer) ?? guessMultiChoices(answer)

    questions.push({
      no: Number(normalizeText(num.str)),
      answerRect, numberRect,
      viewpoint: shaded ? 'thinking' : 'knowledge',
      answer,
      kind: choices ? 'symbol' : looksLikeTerm(answer) ? 'term' : looksLikeExplain(answer) ? 'explain' : 'manual',
      choices: choices ?? [],
      printed: labels,
      points: 1,
    })
  }

  // 大問・小問（問題用紙の問題文を結びつけるのに使う）
  const sections = sectionsOfSheet(questions, items, bin, scale)
  for (const q of questions) { const sec = sections.get(q.no); if (sec) q.section = sec }

  const framePt = frame.corners.map(p => ({ x: p.x / scale, y: p.y / scale })) as Template['frame']
  return {
    pageWidth: input.pageWidth,
    pageHeight: input.pageHeight,
    frame: framePt,
    questions,
    fields: detectFields(items, hlines, vlines, scale, framePt[0].y),
  }
}

/** 文字の塊を1文字ずつに分け、それぞれの位置を見積もる（全角はほぼ等幅なので幅を等分） */
function chars(items: TextItem[]): { ch: string; x: number; y: number; w: number; h: number }[] {
  const out: { ch: string; x: number; y: number; w: number; h: number }[] = []
  for (const it of items) {
    const list = [...it.str]
    const cw = it.w / Math.max(1, list.length)
    list.forEach((ch, i) => { if (ch.trim()) out.push({ ch, x: it.x + cw * i, y: it.y, w: cw, h: it.h }) })
  }
  return out
}

/**
 * 外枠より上の見出し行から、組・番・氏名・点数の欄を見つける。
 * 「(組)(番)(氏名)」の括弧の間を記入欄とし、「点数」は文字を囲む枠の右側の空欄とする
 */
function detectFields(
  items: TextItem[], hlines: { y: number; x1: number; x2: number; thickness: number }[],
  vlines: { x: number; y1: number; y2: number; thickness: number }[], scale: number, frameTop: number,
): Partial<Record<FieldKey, Rect>> {
  const fields: Partial<Record<FieldKey, Rect>> = {}
  const head = chars(items.filter(it => it.y + it.h <= frameTop + 2)).map(c => ({ ...c, ch: normalizeText(c.ch) }))
  const pad = 2
  // ch の直前にある開き括弧から ch までを記入欄とする（同じ行のもの）
  const between = (open: { x: number; w: number }, close: { x: number }, ref: { y: number; h: number }): Rect =>
    ({ x: open.x + open.w, y: ref.y - pad * 2, w: close.x - (open.x + open.w), h: ref.h + pad * 4 })
  const sameLine = (a: { y: number; h: number }, b: { y: number; h: number }) => Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < a.h
  const prevOpen = (c: { x: number; y: number; h: number }) =>
    head.filter(o => o.ch === '(' && o.x < c.x && sameLine(o, c)).sort((a, b) => b.x - a.x)[0]

  for (const [key, ch] of [['cls', '組'], ['num', '番']] as const) {
    const c = head.find(x => x.ch === ch)
    const o = c && prevOpen(c)
    if (c && o && c.x - (o.x + o.w) > 4) fields[key] = between(o, c, c)
  }
  const mei = head.find((x, i) => x.ch === '名' && head[i - 1]?.ch === '氏')
  if (mei) {
    const close = head.filter(x => x.ch === ')' && x.x > mei.x && sameLine(x, mei)).sort((a, b) => a.x - b.x)[0]
    if (close) fields.name = between(mei, close, mei)
  }

  // 点数：「点」の文字を囲む枠の、右隣の枠
  const ten = head.find(x => x.ch === '点')
  if (ten) {
    const cx = (ten.x + ten.w / 2) * scale, cy = (ten.y + ten.h / 2) * scale
    const above = hlines.filter(l => l.y < cy && l.x1 <= cx && cx <= l.x2).sort((a, b) => b.y - a.y)[0]
    const vAt = (x0: number, dir: 1 | -1) => vlines
      .filter(l => (dir > 0 ? l.x > x0 : l.x < x0) && l.y1 <= cy && cy <= l.y2)
      .sort((a, b) => dir * (a.x - b.x))[0]
    const labelRight = vAt(cx, 1)
    const boxRight = labelRight && vAt(labelRight.x + labelRight.thickness + 2, 1)
    if (above && labelRight && boxRight) {
      const bx = (labelRight.x + labelRight.thickness / 2 + boxRight.x - boxRight.thickness / 2) / 2
      const below = hlines.filter(l => l.y > cy && l.x1 <= bx && bx <= l.x2).sort((a, b) => a.y - b.y)[0]
      if (below) {
        const x1 = labelRight.x + labelRight.thickness / 2, x2 = boxRight.x - boxRight.thickness / 2
        const y1 = above.y + above.thickness / 2, y2 = below.y - below.thickness / 2
        fields.score = { x: x1 / scale, y: y1 / scale, w: (x2 - x1) / scale, h: (y2 - y1) / scale }
      }
    }
  }
  return fields
}

/** 問題用紙の問題文を、大問・小問で問題に結びつける（結びつかなかった問題は今の問題文のまま） */
/**
 * 正答の一覧（1行に「番号 正答」）を、問題の正答に入れる。番号と正答の間は、空白・タブ・「|」「:」「．」など。
 * 正答に合わせて、記号・用語・説明の種類と選択肢も決め直す。入れた問題の番号と、読めなかった行を返す
 */
export function applyAnswerList(t: Template, text: string): { template: Template; filled: number[]; skipped: string[] } {
  const answers = new Map<number, string>()
  const skipped: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = /^[（(［[]?\s*([0-9０-９]{1,3})\s*[)）］\]]?\s*[\t|｜:：.．、,，\s]\s*(.+)$/.exec(line)
    if (!m) { skipped.push(line); continue }
    answers.set(Number(normalizeText(m[1])), m[2].trim())
  }
  const filled: number[] = []
  const questions = t.questions.map(q => {
    const a = answers.get(q.no)
    if (a === undefined) return q
    filled.push(q.no)
    // 解答用紙に印刷された「①」「②」の見出しが正答の頭に付いていたら取る（「②ウ」→「ウ」、「①土、②日光」→「土、日光」）
    const answer = normalizeText(a).replace(/(^|[、,，\s])[①-⑳](?=[^、,，\s①-⑳])/g, '$1')
    const choices = guessChoices(answer) ?? guessMultiChoices(answer)
    // 図やグラフをかく問題（丸や図形をかく問題も）は、AI が字を読んで採点するものではないので手採点
    const drawing = /^(図|グラフ|作図)/.test(answer) || /[○●◎◯□■△▲▽▼◇◆☆★]/.test(answer)
    return {
      ...q, answer, choices: choices ?? [],
      kind: drawing ? 'manual' as const : choices ? 'symbol' as const : looksLikeTerm(answer) ? 'term' as const : looksLikeExplain(answer) ? 'explain' as const : 'manual' as const,
    }
  })
  for (const no of answers.keys()) if (!t.questions.some(q => q.no === no)) skipped.push(`${no}（その番号の問題がありません）`)
  return { template: { ...t, questions }, filled, skipped }
}

/**
 * 問題文の一覧（「番号 問題文」。番号で始まらない行は、前の問題文の続き）を、問題の問題文に入れる。
 * スキャンした問題用紙（文字のデータがない）の問題文を、Gemini などで書き起こして貼るときに使う
 */
export function applyQuestionTexts(t: Template, text: string): { template: Template; filled: number[]; skipped: string[]; intros: number[] } {
  const texts = new Map<number, string>()
  const secs = new Map<number, { daimon: number; shomon: number }>()
  const intros = new Map<number, string>()
  // 今つないでいる先（番号で始まらない行は、前の行の続き）
  let cur: { kind: 'q' | 'intro'; no: number } | null = null
  // 太字の「**大問6**」が前の行の続きに書かれていても、そこで行を分ける（大問の前置きを前の問題文につなげないように）
  const lines = text.replace(/\s*\*\*\s*(大問\s*[0-9０-９]{1,2})\s*\*\*\s*/g, '\n$1 ').split(/\r?\n/)
  for (const raw of lines) {
    // AI がマークダウンで飾ることがある（**大問6**、## 大問6、- 23 …）ので、飾りの記号を取ってから読む
    const line = raw.replace(/\*\*|__/g, '').replace(/^\s*(?:#{1,6}|[-*・●■]\s)\s*/, '').trim()
    if (!line) continue
    // 「大問4 （実験の説明）」：大問の前置き
    const d = /^大問\s*[〔［[【(（]?\s*([0-9０-９]{1,2})\s*[〕］\]】)）]?\s*[\t|｜:：.．、,，\s]?\s*(.*)$/.exec(line)
    if (d) {
      cur = { kind: 'intro', no: Number(normalizeText(d[1])) }
      intros.set(cur.no, d[2].replace(/^(?:の?前置き|前文|リード文)\s*[:：]?\s*/, '').trim())
      continue
    }
    const m = /^[（(［[]?\s*([0-9０-９]{1,3})\s*[)）］\]]?\s*[\t|｜:：.．、,，\s]\s*(.+)$/.exec(line)
    if (m) {
      cur = { kind: 'q', no: Number(normalizeText(m[1])) }
      let body = m[2].trim()
      // 「30 〔4〕(2) 問題文」：問題文の前の大問・小問の番号
      const s = /^[〔［[【]\s*([0-9０-９]{1,2})\s*[〕］\]】]\s*(?:[(（]\s*([0-9０-９]{1,2})\s*[)）])?\s*(.*)$/.exec(body)
      if (s) {
        secs.set(cur.no, { daimon: Number(normalizeText(s[1])), shomon: s[2] ? Number(normalizeText(s[2])) : 0 })
        body = s[3].trim()
      }
      texts.set(cur.no, body)
    } else if (cur?.kind === 'q') texts.set(cur.no, `${texts.get(cur.no)}${line}`)
    else if (cur?.kind === 'intro') intros.set(cur.no, `${intros.get(cur.no)}${line}`)
  }
  const filled: number[] = []
  const questions = t.questions.map(q => {
    const s = texts.get(q.no)
    if (s === undefined) return q
    filled.push(q.no)
    // 大問・小問が分かっていない問題（スキャンした正答例など）だけ、読んだ番号を入れる（前置きと結びつけるため）
    const sec = !q.section && secs.get(q.no)
    return { ...q, questionText: s, ...(sec ? { section: sec } : {}) }
  })
  const skipped = [...texts.keys()].filter(no => !t.questions.some(q => q.no === no)).map(no => `${no}（その番号の問題がありません）`)
  const newIntros = [...intros].filter(([, s]) => s)
  return {
    template: { ...t, questions, ...(newIntros.length ? { intros: { ...(t.intros ?? {}), ...Object.fromEntries(newIntros) } } : {}) },
    filled, skipped, intros: newIntros.map(([n]) => n),
  }
}

/** 手書きの見本を読み込んだ：初めてなら、正答の文字がない問題（図やグラフ）に使う。読み込み直しなら、先生が選んだ問題をそのまま残す */
export function attachHandKey(t: Template): Template {
  if (t.handKey) return t
  return { ...t, handKey: true, questions: t.questions.map(q => (q.answer.trim() ? q : { ...q, useHandKey: true })) }
}

/** 手書きの見本を外す */
export function detachHandKey(t: Template): Template {
  return { ...t, handKey: false, questions: t.questions.map(q => ({ ...q, useHandKey: false })) }
}

export function attachPaper(t: Template, paper: PaperSection[]): { template: Template; matched: number[] } {
  const matched: number[] = []
  const questions = t.questions.map(q => {
    const sec = q.section && paper.find(d => d.daimon === q.section!.daimon)?.shomon.find(x => x.no === q.section!.shomon)
    if (!sec) return q
    matched.push(q.no)
    return { ...q, questionText: sec.text }
  })
  return { template: { ...t, questions, intros: Object.fromEntries(paper.map(d => [d.daimon, d.intro])) }, matched }
}
