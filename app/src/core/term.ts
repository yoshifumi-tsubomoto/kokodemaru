// 理科用語の問題：AI（Gemini）の読み取り結果を正答と照らし合わせ、採点の候補と自信を決める。
// Gemini へは「誰の答案か分からない切り抜き＋通し番号」だけを渡す。番号と答案の対応表はこの端末の中だけに残す。
import type { Mark } from './grading'
import type { PrintedText, TermRule } from './types'

export type Conf = 'high' | 'mid' | 'low'

/** AI の読み取り（書いてあるとおりの文字と、AI 自身の確信度） */
export interface AiReading { text: string; conf: Conf }

/** 読み取り用PDFの1欄：通し番号 → どの答案のどの問題か */
export interface PackItem {
  id: string
  sheetId: string
  qno: number
  /**
   * 確認用の欄に印刷する言葉（答案ではない欄）。答えの分かっている欄を混ぜておき、
   * Gemini の答えでそれが合わない区間は、番号と答案の対応がずれたとみなして使わない
   */
  check?: string
  /**
   * 確認用の欄を、答案と同じ形の画像にするとき：正答例の解答欄の切り抜きを使う問題の番号（check はその正答）。
   * 活字の英単語だけだと、Gemini が手書きの画像を隣の番号と取り違えても確認用の欄は正しく読めてしまい、ずれに気づけない
   */
  checkQ?: number
  /**
   * 答案の画像のすぐ横に書く3文字の記号（例：K7Q）。Gemini には記号と字を同じ所から書かせ、記号で答案に戻す
   * （PDFの順番や番号を取り違えても、記号と字の組は崩れにくい）。1字読み違えても別の記号にならないよう、どの2つも2字以上違う
   */
  code?: string
}

/** 読み取り用PDF 1つ分。PDF そのものは保存せず、必要なときに対応表から作り直す */
export interface AiPack {
  id: string
  createdAt: number
  items: PackItem[]
  /** 抜けた欄を別のPDFで送り直したもの（もう送らないが、あとから届いた答えは読み込めるよう対応表は残す） */
  retired?: boolean
}

/** 読み取り結果の保存に使う見分け（readingKey と同じ形） */
export const aiKey = (sheetId: string, qno: number) => `${sheetId}:${qno}`

/** 比べる前にそろえる：全角半角・空白・かっこ・句読点 */
export function normalizeTerm(s: string): string {
  return s.normalize('NFKC').replace(/[\s「」『』()（）[\]【】。、.,，．"'“”]/g, '')
}

/** カタカナをひらがなに */
export function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
}

/** 2つの文字列の似ている度合い（0〜1）：共通の部分列の長さ ÷ 長いほうの長さ。ひらがな・カタカナはそろえて比べる */
export function similarity(a: string, b: string): number {
  const x = [...toHiragana(normalizeTerm(a))], y = [...toHiragana(normalizeTerm(b))]
  if (!x.length || !y.length) return 0
  const dp = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0))
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) dp[i][j] = x[i - 1] === y[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1])
  return dp[x.length][y.length] / Math.max(x.length, y.length)
}

/** 正答と少し違うだけの読み取り（読み違いの恐れがあるので、✕と決めつけない）とみなす似ている度合い */
const NEAR_MISS = 0.6

export interface TermJudgement {
  /** 採点の候補 */
  suggest: 'correct' | 'wrong'
  /** 部分点の候補（記号を順不同で複数答える問題で、一部だけ合っているとき）。あれば suggest は wrong */
  partial?: number
  level: Conf
  /** そろえた読み取り（グループ分けに使う） */
  text: string
  /** 自信を下げた理由など（画面に出す） */
  note?: string
  /** 先生の採点から学んで、自信を上げた（up）・下げた（down） */
  learned?: 'up' | 'down'
}

/** 英数字（半角）でない文字か */
const notAscii = (c: string | undefined) => !!c && !/^[\x20-\x7e]$/.test(c)

/**
 * AI が読み取りに混ぜてしまった、解答欄に印刷された記号（「B」「②」など）を除く。
 * printed：その問題の解答欄に印刷された文字（分からないときは undefined。そのときは「英字1字や①〜⑳のすぐ後に日本語が続く」ものだけ除く）
 */
export function stripPrinted(text: string, printed: PrintedText[] | undefined): { text: string; label?: string } {
  if (printed) {
    let out = text
    let found: string | undefined
    for (const label of printed.map(p => normalizeTerm(p.text)).filter(Boolean).sort((a, b) => b.length - a.length)) {
      // 「CO2」の C のように、英数字が続くときは答えの一部なので除かない
      if (out.startsWith(label) && (out.length === label.length || notAscii(out[label.length]) || notAscii(label))) {
        out = out.slice(label.length); found = label; break
      }
      if (out.length > label.length && out.endsWith(label) && (notAscii(out[out.length - label.length - 1]) || notAscii(label))) {
        out = out.slice(0, -label.length); found = label; break
      }
    }
    // 「記号 P 名称 リンパ管」のように、答えのあいだに印刷された言葉（2字以上で英数字だけでないもの）も読んだとき
    for (const label of printed.map(p => normalizeTerm(p.text)).filter(l => l.length >= 2 && /[^\x20-\x7e]/.test(l))) {
      const i = out.indexOf(label)
      if (i > 0 && i + label.length < out.length) { out = out.slice(0, i) + out.slice(i + label.length); found ??= label }
    }
    return found ? { text: out, label: found } : { text }
  }
  const m = /^([A-Za-z①-⑳])/.exec(text)
  if (m && (notAscii(text[1]) || (text.length === 1 && notAscii(m[1])))) return { text: text.slice(1), label: m[1] }
  const t = /([A-Za-z①-⑳])$/.exec(text)
  if (t && text.length >= 2 && notAscii(text[text.length - 2]) && !/[①-⑳]/.test(text[text.length - 2])) return { text: text.slice(0, -1), label: t[1] }
  return { text }
}

/**
 * 読み取りを正答と照らし合わせる。
 * inkBlank：解答欄に字が書かれていないか（端末で調べた結果。分からなければ undefined）
 */
/** 正答が「数字＋単位」（「8N」「1600Pa」「25℃」など）なら、その単位（ちがえば null）。単位の欄の見本に使う */
export function guessUnit(answer: string): string | null {
  const m = /^[+-]?\d[\d.,]*\s*([^\d\s]{1,5})$/.exec(normalizeTerm(answer))
  return m ? m[1] : null
}

/** 単位を除いた数字の部分（その正答が、この単位で終わらなければ null） */
const withoutUnit = (answer: string, unit: string) => {
  const a = normalizeTerm(answer), u = normalizeTerm(unit)
  return u && a.endsWith(u) && a.length > u.length ? a.slice(0, -u.length).trim() : null
}

export function judgeTerm(q: { answer: string; term?: TermRule; printed?: PrintedText[]; points?: number }, r: AiReading, inkBlank?: boolean): TermJudgement {
  const { text, label } = stripPrinted(normalizeTerm(r.text), q.printed)
  const labelNote = label ? `印刷の記号「${label}」を除いて判定` : undefined
  if (!text) {
    // AI が「空欄」と言っても、字が書いてあるなら読み落としの恐れがある
    // （字の有無は、解答欄に印刷された記号を除いて調べてある）
    if (inkBlank === false) return { suggest: 'wrong', level: 'low', text, note: 'AIは無答と読んだが、何か書かれている' }
    return { suggest: 'wrong', level: r.conf === 'low' ? 'mid' : 'high', text, note: labelNote }
  }
  const corrects = [q.answer, ...(q.term?.alts ?? [])].map(normalizeTerm).filter(Boolean)
  const kana = toHiragana(normalizeTerm(q.term?.kana ?? ''))
  const hit = corrects.includes(text) || (!!kana && toHiragana(text) === kana)
  let level = r.conf
  let note = labelNote
  // 数字は合っていて、単位だけがない：△候補（配点−1点）。配点が1点なら✕候補
  const unit = q.term?.unit?.trim()
  if (!hit && unit && !/[?？]/.test(text) && inkBlank !== true && corrects.some(c => withoutUnit(c, unit) === text)) {
    const partial = (q.points ?? 0) - 1
    return { suggest: 'wrong', partial: partial > 0 ? partial : undefined, level, text, note: `単位「${unit}」がない（−1点）` }
  }
  if (/[?？]/.test(text)) { level = 'low'; note = '読めない字がある' }
  else if (inkBlank === true) { level = 'low'; note = '字が見当たらないのに、AIが文字を読んだ' }
  // 正答と少し違うだけ（「気孔」を「孔」、「細胞膜」を「系胞膜」、「多細胞生物」を「細胞生物」と読んだなど）：
  // Gemini は最初の字を落としたり、漢字を似た字に読み違えたりするので、✕と決めつけずに自信なしにする
  else if (!hit && corrects.some(c => c.length > text.length && c.includes(text))) { level = 'low'; note = '正答の一部だけを読んだ（字の読み落としの恐れ）' }
  else if (!hit && corrects.some(c => similarity(c, text) >= NEAR_MISS)) { level = 'low'; note = '正答と少し違うだけ（読み違いの恐れ。画像を確かめてください）' }
  return { suggest: hit ? 'correct' : 'wrong', level, text, note }
}

/**
 * AI の自信が「中」でも、読み取りが正答（または別解）とぴったり同じなら、自信ありの〇候補にする。
 * 読みまちがえて、たまたま正答とぴったり同じ字になることは少ないため。〇候補の確かめ（段階1）で、先生が目で見る
 */
export function trustExactMid(j: TermJudgement, q: { answer: string; term?: TermRule }): TermJudgement {
  if (j.suggest !== 'correct' || j.level !== 'mid' || j.partial !== undefined || !j.text) return j
  const corrects = [q.answer, ...(q.term?.alts ?? [])].map(normalizeTerm).filter(Boolean)
  if (!corrects.includes(j.text)) return j
  return { ...j, level: 'high', note: [j.note, 'AI の自信は「中」だが、正答とぴったり同じ'].filter(Boolean).join('　') }
}

export type GroupTone ='ok' | 'ng' | 'part' | 'blank' | 'unsure' | 'none'

export interface TermGroup { name: string; tone: GroupTone; ids: string[] }

/**
 * 読み取りが同じ答案をまとめ、自信のある順に並べる：
 * 自信ありの〇候補 → 自信ありの✕候補 → 自信ありの△候補（部分点）→ 無答 → 自信なし → 読み取りのない答案。
 * 同じ段の中は人数の多い順（同じなら、元の並びで先に出てくる順）
 */
export function groupByReading(ids: string[], judge: (id: string) => TermJudgement | undefined): TermGroup[] {
  const map = new Map<string, TermGroup & { first: number; rank: number }>()
  ids.forEach((id, i) => {
    const j = judge(id)
    let key: string, g: Omit<TermGroup, 'ids'>, rank: number
    if (!j) { key = 'none'; g = { name: 'AI未読み取り', tone: 'none' }; rank = 4 }
    else if (j.level !== 'high') { key = `u:${j.text}`; g = { name: `自信なし「${j.text || '無答'}」`, tone: 'unsure' }; rank = 3 }
    else if (!j.text) { key = 'blank'; g = { name: '無答', tone: 'blank' }; rank = 2 }
    else if (j.partial !== undefined) { key = `p:${j.text}`; g = { name: `△候補「${j.text}」（${j.partial}点）`, tone: 'part' }; rank = 1.5 }
    else if (j.suggest === 'correct') { key = `o:${j.text}`; g = { name: `〇候補「${j.text}」`, tone: 'ok' }; rank = 0 }
    else { key = `x:${j.text}`; g = { name: `✕候補「${j.text}」`, tone: 'ng' }; rank = 1 }
    const cur = map.get(key)
    if (cur) cur.ids.push(id)
    else map.set(key, { ...g, ids: [id], first: i, rank })
  })
  return [...map.values()]
    .sort((a, b) => a.rank - b.rank || b.ids.length - a.ids.length || a.first - b.first)
    .map(({ name, tone, ids: members }) => ({ name, tone, ids: members }))
}

/** 0 → A、1 → B、… 22 → Z、23 → AA …（I・L・O を除く） */
/** 番号に使う英字。数字の 1・0 と見分けにくい I・L・O は使わない（Gemini が読み違えないように） */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'

export function packLetter(n: number): string {
  const k = LETTERS.length
  let s = ''
  for (let x = n + 1; x > 0; x = Math.floor((x - 1) / k)) s = LETTERS[(x - 1) % k] + s
  return s
}

/**
 * 読み取る欄をシャッフルして、size 欄ずつの読み取り用PDFに分ける。
 * used：すでに作った読み取り用PDFの数（名前 A, B, … の続きから付ける）
 */
/** 確認用の欄に使う言葉（PDFに日本語の書体を入れずに書けるよう英単語。答えに出てこないもの） */
const CHECK_WORDS = ['APPLE', 'LEMON', 'TIGER', 'PIANO', 'MANGO', 'ZEBRA', 'ROBOT', 'CANDY', 'TRAIN', 'MAPLE',
  'PANDA', 'QUEEN', 'SUGAR', 'HOTEL', 'KOALA', 'BREAD', 'GUITAR', 'TOMATO', 'CAMERA', 'WINDOW']
/** 確認用の欄を入れる間隔（答案の欄の数） */
export const CHECK_EVERY = 15
/** 確認用の欄に使える問題（正答例の解答欄の画像と、その正答） */
export interface CheckSource { qno: number; answer: string }

/** 確認用の欄に使える問題：正答が2文字以上の短い言葉（記号1文字は、たまたま合いやすいので使わない）。解答欄に何も印刷されていないもの */
export function checkSources(questions: { no: number; kind: string; answer: string; choices?: string[]; printed?: unknown[] }[]): CheckSource[] {
  // 解答欄に記号などが印刷されている問題は使わない（印刷の文字を答えに含めるかどうかで、合う・合わないが揺れるため）
  return questions
    .filter(q => (q.kind === 'term' || q.kind === 'symbol') && !q.choices?.length && !q.printed?.length)
    .map(q => ({ qno: q.no, answer: normalizeTerm(q.answer) }))
    .filter(c => c.answer.length >= 2 && c.answer.length <= 10)
}
/** 説明問題の欄だけを入れる読み取り用PDF：1つのPDFの欄の数の上限と、確認用の欄の間隔。
 * 何行にもわたる答えを、Gemini が2つの欄と思い込んで番号がずれやすいので、少なめ・細かめにする */
export const EXPLAIN_PACK = 40
export const EXPLAIN_CHECK_EVERY = 10

/**
 * 読み取る欄をシャッフルして、size 欄ずつの読み取り用PDFに分ける。
 * 先頭・checkEvery 欄ごと（ふつうは CHECK_EVERY）・最後に確認用の欄を入れる。
 * used：これまでに作った読み取り用PDFの数（名前 A, B, … の続きから付ける）
 */
export function makePacks(items: { sheetId: string; qno: number }[], size: number, used: number, rand: () => number = Math.random, now = Date.now(), checkEvery = CHECK_EVERY,
  pool: CheckSource[] = []): AiPack[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  // 確認用の欄：正答例の画像が使えればそれを（続けて同じ問題にならないように）、なければ英単語
  let last = -1
  const word = (): Pick<PackItem, 'check' | 'checkQ'> => {
    if (!pool.length) return { check: CHECK_WORDS[Math.floor(rand() * CHECK_WORDS.length)] }
    let k = Math.floor(rand() * pool.length)
    if (k === last && pool.length > 1) k = (k + 1) % pool.length
    last = k
    return { check: pool[k].answer, checkQ: pool[k].qno }
  }
  const spread = spreadQuestions(a)
  const packs: AiPack[] = []
  for (let k = 0; k * size < spread.length; k++) {
    const id = packLetter(used + k)
    const chunk = spread.slice(k * size, (k + 1) * size)
    const rows: Omit<PackItem, 'id'>[] = [{ sheetId: '', qno: 0, ...word() }]
    chunk.forEach((x, i) => {
      rows.push(x)
      if ((i + 1) % checkEvery === 0 || i === chunk.length - 1) rows.push({ sheetId: '', qno: 0, ...word() })
    })
    const codes = makeCodes(rows.length, rand)
    packs.push({ id, createdAt: now, items: rows.map((x, i) => ({ id: `${id}${String(i + 1).padStart(3, '0')}`, ...x, code: codes[i] })) })
  }
  return packs
}

/** 記号に使う文字（読み違えやすい O・0・I・1・L・S・5・B・8・Z・2・G・6・D・Q・U・V などは使わない） */
const CODE_CHARS = 'ACEFHJKMNPRTWXY3479'

/** どの2つも2字以上違う、3文字の記号を n 個作る */
export function makeCodes(n: number, rand: () => number = Math.random): string[] {
  const out: string[] = []
  const far = (a: string, b: string) => (a[0] !== b[0] ? 1 : 0) + (a[1] !== b[1] ? 1 : 0) + (a[2] !== b[2] ? 1 : 0) >= 2
  // すべての記号を、ランダムな位置から一定の歩幅でたどる（同じ記号を何度も引かずに、必ず n 個そろう）
  const L = CODE_CHARS.length, total = L * L * L
  const code = (k: number) => CODE_CHARS[Math.floor(k / (L * L))] + CODE_CHARS[Math.floor(k / L) % L] + CODE_CHARS[k % L]
  const start = Math.floor(rand() * total)
  for (let t = 0; out.length < n && t < total; t++) {
    const c = code((start + t * 2477) % total)
    if (out.every(o => far(o, c))) out.push(c)
  }
  return out
}

/** 同じ問題の答案が隣どうしにならないように並べ替える（取り違えたとき、別の問題の答えが入って見分けやすいように） */
export function spreadQuestions<T extends { qno: number }>(items: T[]): T[] {
  // 問題ごとに分け（並びは元の順のまま）、残りのいちばん多い問題から、直前と違う問題を1つずつ取り出す
  const groups = new Map<number, T[]>()
  for (const x of items) { const g = groups.get(x.qno); if (g) g.push(x); else groups.set(x.qno, [x]) }
  const out: T[] = []
  let last: number | undefined
  while (out.length < items.length) {
    let best: [number, T[]] | undefined
    for (const e of groups) if (e[1].length && e[0] !== last && (!best || e[1].length > best[1].length)) best = e
    if (!best) best = [...groups].find(e => e[1].length)! // 残りが1つの問題だけのときは、続けるしかない
    out.push(best[1].shift()!)
    last = best[0]
  }
  return out
}

/** 答案の欄だけ（確認用の欄を除く） */
export function answerItems(pack: AiPack): PackItem[] {
  return pack.items.filter(it => !it.check)
}

/** 読み取り用PDFの1ページ目の上に書く、番号の範囲と個数（指示文から参照する） */
export function packHeader(pack: AiPack): string {
  return `${pack.items[0]?.id ?? ''} - ${pack.items.at(-1)?.id ?? ''}  (${pack.items.length})`
}

/**
 * Gemini に貼り付ける指示文。どの読み取り用PDFにも同じ文を使う
 * （番号の範囲と個数はPDFの1ページ目に書いてあるので、複数のタブに同じ指示文を貼れる）
 */
export function buildPrompt(): string {
  return `添付のPDFには、中学校のテストの手書きの解答が並んでいます。各解答のすぐ上の帯に番号（A001 のような英字＋3けたの数字）があります。番号の帯の真下にある画像が、その番号の解答です。
各解答の画像のすぐ左には、3文字の記号（K7Q のような英字と数字）が書いてあります。
PDFの1ページ目のいちばん上に、番号の範囲と個数が「A001 - A300  (300)」のように書いてあります。
その範囲のすべての番号について、解答欄に書かれている文字を読み取ってください。
いちばん上の見出しのすぐ下にある最初の欄（範囲の最初の番号）から読み始め、最初の欄も飛ばさないでください。1ページに1つの解答だけのPDFもあります。そのときは、ページの番号の帯の下の画像を読んでください。

ルール：
- 書いてあるとおりに書き起こす。誤字・脱字・送り仮名の誤りも直さない。漢字は漢字、ひらがなはひらがなのまま。
- 正しい用語に直したり、推測で補ったりしない。
- 文で答えた解答（何行にもわたるもの）も、改行を入れずに1行にまとめて書き起こす。
- 読めない文字は「？」にする。何も書かれていなければ、文字の部分を空にする。
- 線で消した字・消しゴムの跡・解答欄の枠は読まない。
- 手で書かれた字は、最初の字から最後の字まで、1字も落とさずに書く（「多細胞生物」の「多」、「気孔」の「気」のような最初の字を落とさない）。
- 解答欄に印刷された小問の記号（①、②、A、B、a など）は、答えに含めない。ただし、迷ったら手書きの字として書いてよい（あとで取り除く）。
- ただし、手で書かれた字は、薄かったり小さかったり、欄の端に寄っていたりしても読み落とさないでください。「何も書かれていない」とする前に、もう一度よく見てください。
- 手書きではなく、活字で答えが印刷されている欄もあります（確認用です）。その欄は、印刷されている答えをそのまま書き起こしてください（小問の記号は除く）。
- 「CHECK」と印刷された欄は、答案ではなく確認用です。そこに印刷された英単語を、そのまま書いてください（例：「A001|APPLE|h」）。
- 確信度は h（自信あり）／ m（少し迷う）／ l（自信なし）で付ける。少しでも迷ったら m 以下にする。

抜けがないよう、最後まで省略せずに出力してください。
説明は書かず、1行に1つずつ「番号|記号|書かれている文字|確信度」の形だけを、番号の順に出力してください。
記号は、その解答の画像のすぐ左にある3文字を、そのまま書いてください（字と記号は、必ず同じ解答から読む）。
（例：「A001|K7Q|（書かれている文字）|h」。何も書かれていなければ「A001|K7Q||h」）
進み具合が分かるよう、${PROGRESS_STEP}個ごとに「--- ${PROGRESS_STEP}/300 ---」のような行（300 のところは全体の個数）を入れてください。
すべて書き終えたら、最後に「${END_MARK} 300/300 ---」のような行（300 のところは全体の個数）を1行書いてください。`
}

/** 答えの最後に書かせる、終わりの印 */
export const END_MARK = '--- おわり'
const PROGRESS_STEP = 50

/** Gemini の答えが最後まで書かれているか（終わりの印があるか） */
export function hasEndMark(raw: string): boolean {
  return raw.includes('おわり')
}

export interface ParsedReading {
  id: string; text: string; conf: Conf
  /** 画像の横の記号（Gemini が書いたもの。記号のある読み取り用PDFのとき） */
  code?: string
}

const CONF: Record<string, Conf> = { high: 'high', h: 'high', mid: 'mid', m: 'mid', medium: 'mid', low: 'low', l: 'low', 高: 'high', 中: 'mid', 低: 'low' }

/** Gemini の答えを読む。1行に1つずつ「番号|文字|確信度」と並んだ形を基本に、JSON も受け付ける（途中で切れていても、読めた行は使う） */
export function parseAiResponse(raw: string): ParsedReading[] {
  const s = raw.replace(/```(?:json)?/gi, '')
  const start = s.indexOf('['), end = s.lastIndexOf(']')
  if (start >= 0 && end > start) {
    try {
      const arr = JSON.parse(s.slice(start, end + 1)) as unknown
      if (Array.isArray(arr)) {
        return arr.flatMap(o => {
          if (!o || typeof o !== 'object') return []
          const r = o as Record<string, unknown>
          const id = String(r.id ?? '').trim().toUpperCase()
          if (!/^[A-Z]+\d{3}$/.test(id)) return []
          return [{ id, text: String(r.text ?? '').trim(), conf: CONF[String(r.conf ?? '').trim().toLowerCase()] ?? 'mid' }]
        })
      }
    } catch { /* JSON として読めなければ、行ごとに読む */ }
  }
  // 長い答え（説明問題）は、Gemini が途中で改行することがある。番号で始まらない行は、前の行の続きとしてつなげる
  // （「--- 50/300 ---」のような進み具合の行のあとの文や、最初の番号より前の前置きは使わない）
  const lines: string[] = []
  for (const raw0 of s.split(/\r?\n/)) {
    const t = raw0.trim()
    if (!t) continue
    if (/^[A-Za-z]+\d{3}\s*[\t,:：|]/.test(t) || /^-{2,}/.test(t)) lines.push(t)
    else if (lines.length && !/^-{2,}/.test(lines[lines.length - 1])) lines[lines.length - 1] += t
  }
  const out: ParsedReading[] = []
  for (const line of lines) {
    const m = /^\s*([A-Za-z]+\d{3})\s*[\t,:：|]\s*"?(.*?)"?\s*(?:[\t,|]\s*(high|mid|medium|low|h|m|l|高|中|低))?\s*$/i.exec(line)
    if (!m) continue
    // 「番号|記号|書かれている文字|確信度」の形なら、記号を分ける
    const c = /^([A-Za-z0-9]{3})\s*\|\s*(.*)$/.exec(m[2].trim())
    // （記号を読み違えて、記号に使わない文字になっていても記号として分ける。どの画像にも合わないので使われない）
    if (c) out.push({ id: m[1].toUpperCase(), code: c[1].toUpperCase(), text: c[2].trim(), conf: CONF[(m[3] ?? '').toLowerCase()] ?? 'mid' })
    // 記号の欄が空（「A001||光合成|h」）のときは、その欄を除く
    else out.push({ id: m[1].toUpperCase(), text: m[2].trim().replace(/^\|\s*/, ''), conf: CONF[(m[3] ?? '').toLowerCase()] ?? 'mid' })
  }
  return out
}

export interface ApplyResult {
  /** 答案・問題ごとの読み取り（aiKey → 読み取り） */
  readings: Record<string, AiReading>
  /** どの読み取り用PDFにもない番号 */
  unknown: string[]
  /** 確認用の欄が合わなかった（または答えになかった）ため、使わなかった欄の数 */
  rejected: number
  /** 最初に合わなかった確認用の欄（どこでずれたかを先生が確かめられるように）。got は Gemini の答え（答えになければ undefined） */
  firstBad?: { id: string; expected: string; got?: string }
  /** 番号と画像が1つずれていた区間を、ずらして付け直した欄の数 */
  realigned: number
}

/** 確認用の欄を正しく読めたか（「CHECK」などの添え書きが付いていてもよい。大文字・小文字は区別しない） */
function checkPassed(it: PackItem, got: ParsedReading | undefined): boolean {
  if (!got || !it.check) return false
  return normalizeTerm(got.text).toUpperCase().includes(normalizeTerm(it.check).toUpperCase())
}

/**
 * 読んだ答えを、対応表で答案・問題に戻す。
 * 確認用の欄のある読み取り用PDFでは、前後の確認用の欄がどちらも正しく読めている区間だけを使う
 * （Gemini が途中で欄を読み飛ばすと、そこから先の番号と答案がずれるため。古い答えを貼ったときも弾ける）
 */
export function applyResponse(packs: AiPack[], parsed: ParsedReading[]): ApplyResult {
  const byId = new Map(packs.flatMap(p => p.items.map(it => [it.id, it] as const)))
  const got = new Map(parsed.map(r => [r.id, r]))
  const readings: Record<string, AiReading> = {}
  const unknown = parsed.filter(r => !byId.has(r.id)).map(r => r.id)
  let rejected = 0, realigned = 0
  let firstBad: ApplyResult['firstBad']
  for (const pack of packs) {
    if (!pack.items.some(it => got.has(it.id))) continue
    const rows = pack.items
    // 記号のある読み取り用PDF：Gemini が書いた記号で、その答えがどの行（画像）のものかを決める（番号の取り違えに左右されない）
    const byRow = new Map<number, ParsedReading>()
    const rowOfCode = new Map(rows.flatMap((it, i) => (it.code ? [[it.code, i] as const] : [])))
    if (rowOfCode.size) {
      const rowOfId = new Map(rows.map((it, i) => [it.id, i]))
      for (const r of parsed) {
        if (!rowOfId.has(r.id)) continue
        const row = r.code !== undefined ? rowOfCode.get(r.code) : rowOfId.get(r.id)
        if (row === undefined) continue // 記号を読み違えた（どの画像か分からない）ので使わない
        if (byRow.has(row)) continue // 同じ記号が2回出たときは、最初の答えだけ使う
        byRow.set(row, r)
        if (r.code !== undefined && row !== rowOfId.get(r.id)) realigned++ // 番号は取り違えたが、記号で正しい画像に戻せた
      }
    }
    /** r 行目の画像に Gemini が書いた答え */
    const line = (r: number) => (r < 0 || r >= rows.length ? undefined : rowOfCode.size ? byRow.get(r) : got.get(rows[r].id))
    const keep = (it: PackItem, r: ParsedReading | undefined) => { if (r) readings[aiKey(it.sheetId, it.qno)] = { text: r.text, conf: r.conf } }
    const checks = rows.flatMap((it, i) => (it.check ? [i] : []))
    if (!checks.length) { rows.forEach((it, i) => keep(it, line(i))); continue }
    // 確認用の欄の前・後ろ（区間の外）の欄は確かめられないので使わない
    rows.forEach((it, i) => { if (!it.check && (i < checks[0] || i > checks[checks.length - 1]) && line(i)) rejected++ })
    // 確認用の欄にはさまれた区間ごとに、番号と画像の対応を確かめる。
    // Gemini は欄を1つ読み飛ばして（または1つ余分に書いて）、番号と画像を1つずらすことがある。
    // ずれ s：r 行目の画像の答えを、r − s 行目の番号に書いた。前後の確認用の欄がどちらも同じずれで合えば、ずらして付け直す
    for (let k = 0; k + 1 < checks.length; k++) {
      const a = checks[k], b = checks[k + 1]
      const passes = (c: number, sh: number) => {
        // PDFのいちばん上の確認用の欄を読み飛ばしたとき（1つずれ）は、その欄の答えはどこにもない
        if (c - sh < 0) return sh === 1 && c === 0
        return checkPassed(rows[c], line(c - sh))
      }
      const sh = [0, 1, -1].find(x => passes(a, x) && passes(b, x))
      if (sh !== undefined) {
        for (let r = a + 1; r < b; r++) keep(rows[r], line(r - sh))
        if (sh !== 0) realigned += b - a - 1
        continue
      }
      for (let r = a + 1; r < b; r++) if (line(r)) rejected++
      // 答えが途中で切れた（その確認の欄が答えにない）ときは、ずれではないので知らせない
      const bad = [a, b].find(c => (rowOfCode.size ? byRow.has(c) : got.has(rows[c].id)) && !checkPassed(rows[c], line(c)))
      if (bad !== undefined && !firstBad) firstBad = { id: rows[bad].id, expected: rows[bad].check!, got: line(bad)?.text }
    }
  }
  return { readings, unknown, rejected, firstBad, realigned }
}

/** 読み取りの字数（空白・句読点は数えない） */
function readLength(text: string): number {
  return text.normalize('NFKC').replace(/[\s、。,.・，．「」]/g, '').length
}

/**
 * 読み取りがあるのに、書かれている量が見合わない欄（キー）。
 * ・端末で調べると何も書かれていない（字の量 0）
 * ・字の量が、同じ問題のほかの答案と比べて、読み取りの字数の割にとても少ない（中央値の1/4未満）
 * ・long（説明・用語の問題）のとき：字の量の割に、読み取りがとても短い（中央値の5倍を超える。長い答えを「気孔」と、「二酸化炭素」を「B」と読んだなど）
 * Gemini が番号を取り違えて、別の答案の読み取りを入れたときに起こる
 */
export function suspectByInk(cells: { key: string; text: string; ink: number | undefined }[], long = false): Set<string> {
  const rated = cells.map(c => ({ ...c, n: readLength(c.text) })).filter(c => c.n > 0 && c.ink !== undefined)
  const ratios = rated.filter(c => c.n >= 4 && c.ink! > 0).map(c => c.ink! / c.n).sort((a, b) => a - b)
  const median = ratios.length >= 5 ? ratios[ratios.length >> 1] : 0
  return new Set(rated.filter(c => c.ink === 0
    || (median > 0 && c.n >= 6 && c.ink! / c.n < median * SUSPECT_RATIO)
    || (long && median > 0 && c.ink! / c.n > median * SHORT_RATIO)).map(c => c.key))
}
const SUSPECT_RATIO = 0.25
const SHORT_RATIO = 5
export const SUSPECT_NOTE = '別の答案の読み取りが入った恐れ（書かれている量と字数が見合わない、または別の問題の正答と同じ）。画像を確かめてください'

/** 読み取り用PDFのうち、まだ読み取り結果のない欄 */
export function missingItems(pack: AiPack, readings: Record<string, AiReading> | undefined): PackItem[] {
  return answerItems(pack).filter(it => !readings?.[aiKey(it.sheetId, it.qno)])
}

export interface Agreement {
  /** 採点済みで、AI の候補がある答案の数 */
  total: number
  /** そのうち AI の候補と先生の採点が同じもの（〇／〇以外で比べる） */
  agree: number
  /** 自信ありの答案だけで数えたもの */
  highTotal: number
  highAgree: number
}

/** AI の候補と先生の採点の一致を数える */
export function agreement(pairs: { judge: TermJudgement; mark: Mark }[]): Agreement {
  const a: Agreement = { total: 0, agree: 0, highTotal: 0, highAgree: 0 }
  for (const { judge, mark } of pairs) {
    const same = (judge.suggest === 'correct') === (mark.result === 'correct')
    a.total++
    if (same) a.agree++
    if (judge.level === 'high') { a.highTotal++; if (same) a.highAgree++ }
  }
  return a
}

/** 語句で答える問題らしいか（正答例の解析で種類を推測するときに使う）：短く、文になっていない */
export function looksLikeTerm(answer: string): boolean {
  const s = normalizeTerm(answer)
  return s.length >= 1 && s.length <= 10 && !/から|ため|ので|こと|ように|[。]/.test(answer)
}
