// 説明問題：採点基準（要素ごとの配点）と、Gemini による評価の受け渡し（すべて端末の中で組み立てる）。
// Gemini へ渡すのは、模範解答と、書き起こした答案の文（番号だけ。誰の答案かは端末の対応表でしか分からない）
import { TEXT_SIZES, type Annotation } from './annotations'
import type { Mark } from './grading'
import type { Conf, TermJudgement } from './term'
import { isGoodItem, type Question, type RubricItem } from './types'

export type { RubricItem }

/** 1つの答案の評価（Gemini の答えから） */
export interface Evaluation {
  /** 書けている要素の番号（1から） */
  hits: number[]
  /** 要素ごとの根拠（答案のどの部分か）。なければ空 */
  evidence: string
  /** 生徒へのコメント案 */
  comment: string
  conf: Conf
  /** Gemini が出した点数と、要素から計算した点数が違った */
  mismatch?: boolean
  /** 評価したときの採点基準・問題文・書き起こしの印（evalSig）。変わっていたら、評価をやり直す対象にする */
  sig?: string
}

/**
 * 評価の結果を左右するもの（要素の文と種類・模範解答・問題文・大問の前置き・書き起こし）の印。
 * 配点・部分点なしは、アプリが点数を計算し直すだけなので入れない（変えても、評価をやり直さなくてよい）
 */
export function evalSig(q: Pick<Question, 'answer' | 'rubric' | 'questionText'>, intro: string | undefined, reading: string): string {
  const rubric = (q.rubric ?? []).map(r => `${r.ng ? 'ng' : r.deduct ? 'deduct' : 'item'}:${r.text.trim()}`).join('\n')
  const s = [q.answer, rubric, q.questionText ?? '', intro ?? '', reading.trim()].join('\u0001')
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

/** 評価の受け渡しの1件：番号 → どの答案のどの問題か */
export interface EvalItem { id: string; sheetId: string; qno: number }

/** 説明問題か */
export const isExplain = (q: Pick<Question, 'kind'>) => q.kind === 'explain'

/** 文で答える問題らしいか（正答例の解析で種類を推測するときに使う） */
export function looksLikeExplain(answer: string): boolean {
  return /から|ため|ので|こと|ように|[。]/.test(answer) || answer.normalize('NFKC').replace(/\s/g, '').length > 15
}

/** 書けている要素から点数を計算する（配点を超えない）。all（部分点なし）なら、すべての要素が書けているときだけ配点、ほかは0点 */
export function scoreOf(rubric: RubricItem[], hits: number[], points: number, scoring?: Question['rubricScoring']): number {
  // 誤り（ng）が1つでも書かれていれば0点
  if (rubric.some((it, i) => it.ng && hits.includes(i + 1))) return 0
  const goods = rubric.map((it, i) => ({ it, i })).filter(x => isGoodItem(x.it))
  const base = scoring === 'all'
    ? (goods.length && goods.every(x => hits.includes(x.i + 1)) ? points : 0)
    : Math.min(points, goods.reduce((a, x) => a + (hits.includes(x.i + 1) ? x.it.points : 0), 0))
  // 減点：当てはまった項目の点を引く（0点より下にはしない）
  const minus = rubric.reduce((a, it, i) => a + (!it.ng && it.deduct && hits.includes(i + 1) ? it.deduct : 0), 0)
  return Math.max(0, base - minus)
}

export function markOf(score: number, points: number): Mark {
  if (score >= points) return { result: 'correct' }
  if (score <= 0) return { result: 'wrong' }
  return { result: 'partial', score }
}

/** 評価から、採点の候補を作る（用語・記号の問題と同じ形にして、同じ並べ方・同じまとめての採点を使う） */
export function judgeExplain(q: Pick<Question, 'points' | 'rubric' | 'rubricScoring'>, e: Evaluation): TermJudgement {
  const rubric = q.rubric ?? []
  const score = scoreOf(rubric, e.hits, q.points, q.rubricScoring)
  const m = markOf(score, q.points)
  const text = e.hits.length ? `要素${[...e.hits].sort((a, b) => a - b).join('・')}` : '要素なし'
  return {
    suggest: m.result === 'correct' ? 'correct' : 'wrong',
    partial: m.result === 'partial' ? m.score : undefined,
    level: e.mismatch && e.conf === 'high' ? 'mid' : e.conf,
    text,
    note: e.comment || undefined,
  }
}

/** 採点基準の下書きを頼む指示文（模範解答だけを渡す。答案は渡さない） */
/** 問題文（大問の前置きと小問の問題文）。なければ空 */
function problemText(q: Pick<Question, 'section' | 'questionText'>, intros?: Record<number, string>): string {
  const intro = q.section ? intros?.[q.section.daimon] : undefined
  return [intro && `大問の文：「${intro}」`, q.questionText && `問題文：「${q.questionText}」`].filter(Boolean).join('\n')
}

export function buildRubricPrompt(qs: Pick<Question, 'no' | 'answer' | 'points' | 'section' | 'questionText'>[], intros?: Record<number, string>): string {
  return `中学校理科のテストの説明問題の、採点基準を作ってください。
問題ごとに、模範解答を「採点の要素」に分け、要素ごとに配点を決めてください。

ルール：
- 要素は、生徒の答えに「書けているか」を判断できる短い内容にする（例：「空気があたためられる」）。
- 要素の配点の合計は、その問題の配点と同じにする。
- 問題文があれば、問題で問われていることに合わせて要素を決める。
- 説明は書かず、1行に1つずつ「問番号|要素の内容|配点」の形だけを出力する。

${qs.map(q => [`問${q.no}（配点${q.points}点）模範解答：「${q.answer}」`, problemText(q, intros)].filter(Boolean).join('\n')).join('\n\n')}`
}

/** 採点基準の下書き（Gemini の答え）を読む：問番号 → 要素の一覧 */
export function parseRubric(raw: string): Map<number, RubricItem[]> {
  const out = new Map<number, RubricItem[]>()
  for (const line of raw.replace(/```\w*/g, '').split(/\r?\n/)) {
    const m = /^\s*問?\s*(\d+)\s*[|｜]\s*(.+?)\s*[|｜]\s*(\d+)\s*点?\s*$/.exec(line.normalize('NFKC'))
    if (!m) continue
    const no = Number(m[1])
    out.set(no, [...(out.get(no) ?? []), { text: m[2], points: Number(m[3]) }])
  }
  return out
}

/** 評価の受け渡しの番号（#001 …）を振る */
export function makeEvalItems(items: { sheetId: string; qno: number }[], rand: () => number = Math.random): EvalItem[] {
  // 同じ生徒の答案が続かないよう、問題ごとにシャッフルする
  const byQ = new Map<number, { sheetId: string; qno: number }[]>()
  for (const it of items) byQ.set(it.qno, [...(byQ.get(it.qno) ?? []), it])
  const out: { sheetId: string; qno: number }[] = []
  for (const list of byQ.values()) {
    const a = [...list]
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
    out.push(...a)
  }
  return out.map((x, i) => ({ id: `#${String(i + 1).padStart(3, '0')}`, ...x }))
}

/** 評価を頼む指示文（採点基準と、書き起こした答案の文。誰の答案かは分からない） */
export function buildEvalPrompt(questions: Pick<Question, 'no' | 'answer' | 'points' | 'rubric' | 'rubricScoring' | 'section' | 'questionText'>[], items: EvalItem[], textOf: (it: EvalItem) => string, intros?: Record<number, string>): string {
  const sections = questions.map(q => {
    const its = items.filter(it => it.qno === q.no)
    if (!its.length) return ''
    const rubric = (q.rubric ?? []).map((r, i) => r.ng ? `  要素${i + 1}（誤り：書かれていれば0点）：${r.text}`
      : r.deduct ? `  要素${i + 1}（減点：当てはまれば${r.deduct}点引く）：${r.text}`
      : `  要素${i + 1}：${r.text}${q.rubricScoring === 'all' ? '' : `（${r.points}点）`}`).join('\n')
    const problem = problemText(q, intros)
    return `【問${q.no}】配点${q.points}点　模範解答：「${q.answer}」
${problem ? `${problem}\n` : ''}採点の要素${q.rubricScoring === 'all' ? `（部分点なし：すべての要素が書けているときだけ${q.points}点、1つでも欠けていれば0点）` : ''}：
${rubric}
生徒の答え：
${its.map(it => `${it.id}|${textOf(it).replace(/[\r\n|]/g, ' ')}`).join('\n')}`
  }).filter(Boolean)
  return `中学校理科のテストの説明問題を、採点の要素に照らして評価してください。生徒の答えは、手書きの答案を書き起こしたものです。

ルール：
- 要素ごとに、その内容が生徒の答えに書けているかを判断する。言い回しが違っても、意味が合っていれば書けているとする。
- 理科として誤った内容が書かれていれば、その要素は書けていないとする。
- 「誤り：書かれていれば0点」の要素は、その誤った内容が生徒の答えに書かれていれば、その番号を「書けている要素の番号」に含め、点数は0点にする。
- 「減点」の要素は、生徒の答えがその内容に当てはまれば（例：漢字の間違いがある）、その番号を「書けている要素の番号」に含め、点数からその点を引く（0点より下にはしない）。漢字の間違いは、書き起こした文の字のとおりに判断する（ひらがなで書いただけのものは間違いとしない）。根拠には、当てはまった部分（例：「要素3：体績」）を書く。
- 問題文があれば、問われていることに答えているかも考える（問われていない内容だけを書いていれば、その要素は書けていないとする）。
- 根拠には、要素ごとに、生徒の答えの中の該当する部分を短く書く（例：「要素1：あたためられて／要素2：なし」）。
- コメントには、生徒に返す短い言葉を書く（足りない点や、よくできた点。40字以内）。
- 確信度は h（自信あり）／ m（少し迷う）／ l（自信なし）。書き起こしが読みにくい・判断が分かれる場合は m 以下にする。

説明は書かず、1行に1つずつ次の形だけを、番号の順に出力してください。
番号|書けている要素の番号（カンマ区切り。なければ 0）|点数|根拠|コメント|確信度
（例：#001|1,2|2|要素1：あたためられて／要素2：ふくらむ／要素3：なし|密度が小さくなることまで書けるとよい|h）
すべて書き終えたら、最後に「--- おわり ---」と1行書いてください。

${sections.join('\n\n')}`
}

const CONF: Record<string, Conf> = { h: 'high', high: 'high', m: 'mid', mid: 'mid', l: 'low', low: 'low', 高: 'high', 中: 'mid', 低: 'low' }

/** 評価（Gemini の答え）を読む：番号 → 評価（Gemini の点数は、要素から計算した点数と比べるために残す） */
export function parseEval(raw: string): Map<string, Evaluation & { score: number }> {
  const out = new Map<string, Evaluation & { score: number }>()
  for (const raw0 of raw.replace(/```\w*/g, '').split(/\r?\n/)) {
    // AI が表の形（| #0061 | … |）や太字（**#0061**）、全角の記号で書いてくることがあるので、そろえてから読む
    const line = raw0.replace(/\*\*|`/g, '').replace(/｜/g, '|').replace(/＃/g, '#').trim().replace(/^\|/, '').replace(/\|$/, '')
    const cols = line.split('|').map(c => c.trim())
    cols[0] = cols[0].normalize('NFKC').replace(/\s+/g, '')
    if (cols.length < 6 || !/^#\d{3,4}$/.test(cols[0])) continue
    const hits = [...new Set((cols[1].normalize('NFKC').match(/\d+/g) ?? []).map(Number).filter(n => n > 0))]
    out.set(cols[0], {
      hits,
      score: Number(cols[2].normalize('NFKC').replace(/[^\d.]/g, '')) || 0,
      evidence: cols[3],
      comment: cols.slice(4, -1).join('|'),
      conf: CONF[cols.at(-1)!.toLowerCase()] ?? 'mid',
    })
  }
  return out
}

/** コメント案を、解答欄の右下に小さい文字で置く書き込み（あとから動かしたり直したりできる） */
export function commentNote(q: Pick<Question, 'answerRect'>, comment: string): Annotation {
  const r = q.answerRect
  const size = TEXT_SIZES.small
  // 解答欄の幅に収まるように折り返し、右下に寄せて置く（解答欄からはみ出さないように）
  const room = Math.max(size, r.w - PAD * 2)
  const lines = wrapText(comment, Math.floor(room / size))
  const w = Math.max(...lines.map(textUnits)) * size
  const h = lines.length * size * 1.25
  return { id: crypto.randomUUID(), kind: 'text', x: Math.max(r.x + PAD, r.x + r.w - PAD - w), y: Math.max(r.y + PAD, r.y + r.h - PAD - h), text: lines.join('\n'), size }
}
const PAD = 2

/** 文字の幅（全角は1、半角は0.55。書き込みの層の見積もりと同じ） */
function textUnits(s: string): number {
  return [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x2000 ? 0.55 : 1), 0)
}

/** 1行の幅が max（全角の文字数）を超えないように折り返す。句読点の直後で切れるときはそこで切る */
export function wrapText(text: string, max: number): string[] {
  const out: string[] = []
  let line = ''
  for (const c of text) {
    if (line && textUnits(line + c) > max) {
      // 行末近くに句読点があれば、その直後で切る（行頭に句読点が来ないように）
      const cut = Math.max(line.lastIndexOf('、'), line.lastIndexOf('。'))
      if (/[、。）」]/.test(c)) { out.push(line.slice(0, -1)); line = line.slice(-1) }
      else if (cut >= line.length - 4 && cut > 0) { out.push(line.slice(0, cut + 1)); line = line.slice(cut + 1) }
      else { out.push(line); line = '' }
    }
    line += c
  }
  if (line) out.push(line)
  return out
}

/** Gemini の根拠（「要素1：あたためられて／要素2：なし」）を、要素ごとの言葉に分ける（「なし」は入れない） */
export function evidenceOf(evidence: string): Map<number, string> {
  const out = new Map<number, string>()
  for (const m of evidence.normalize('NFKC').matchAll(/要素\s*(\d+)\s*[:：]\s*([^／/|]*)/g)) {
    const t = m[2].trim().replace(/^[「『"]|[」』"]$/g, '')
    if (t && !/^(なし|無し|ない|-|―)$/.test(t)) out.set(Number(m[1]), t)
  }
  return out
}

/** 書けている要素・足りない要素の説明（グループの見出しに出す） */
export function hitsSummary(rubric: RubricItem[], hits: number[]): string {
  const name = (i: number) => `要素${i + 1}「${rubric[i].text}」`
  const wrong = rubric.map((_, i) => i).filter(i => rubric[i].ng && hits.includes(i + 1))
  if (wrong.length) return `誤りがある：${wrong.map(name).join('、')}`
  const minus = rubric.map((_, i) => i).filter(i => rubric[i].deduct && !rubric[i].ng && hits.includes(i + 1))
  const tail = minus.length ? `（減点：${minus.map(name).join('、')}）` : ''
  const miss = rubric.map((_, i) => i).filter(i => isGoodItem(rubric[i]) && !hits.includes(i + 1))
  if (!rubric.length) return ''
  if (!miss.length) return `すべての要素が書けている${tail}`
  return `足りない：${miss.map(name).join('、')}${tail}`
}

/** よくある減点（チェックを入れるだけで、その問題の減点の項目になる。text は AI に渡すので、判断できるように具体的に書く） */
export const COMMON_DEDUCTS = [
  { id: 'kanji', label: '漢字の間違い', text: '漢字の間違い（誤字）がある' },
  { id: 'unit', label: '単位がない', text: '数値に単位が書いていない' },
  { id: 'reason', label: '「理由を書け」「なぜか」に「〜から」「〜ため」で答えていない', text: '理由を問われているのに、文末が「〜から。」「〜ため。」などの理由を表す形になっていない' },
] as const

export type CommonDeduct = (typeof COMMON_DEDUCTS)[number]

/** その問題に、このよくある減点が入っているか */
export const hasDeduct = (rubric: RubricItem[], d: CommonDeduct) => rubric.some(r => !r.ng && !!r.deduct && r.text === d.text)

/** よくある減点を入れる・外す（ほかの要素はそのまま） */
export function setDeduct(rubric: RubricItem[], d: CommonDeduct, on: boolean): RubricItem[] {
  if (on === hasDeduct(rubric, d)) return rubric
  return on ? [...rubric, { text: d.text, points: 0, deduct: 1 }] : rubric.filter(r => !(!r.ng && r.deduct && r.text === d.text))
}

/** まとめて入れるときの、はじめのチェック：漢字はすべて、単位は模範解答に数値と単位があるとき、理由は「なぜ」「理由」を問うとき */
export function suggestDeduct(d: CommonDeduct, q: Pick<Question, 'answer' | 'questionText'>): boolean {
  const ans = q.answer.normalize('NFKC')
  if (d.id === 'kanji') return true
  if (d.id === 'unit') return /[0-9]\s*(?:k?g|mg|[kcm]?m|m[lL]|[lL]|℃|°C|hPa|Pa|N|J|W|V|A|Ω|秒|分|時間|%|倍|cm3|cm2|g\/cm)/.test(ans)
  const text = (q.questionText ?? '').normalize('NFKC')
  return text ? /なぜ|理由/.test(text) : /(から|ため)。?$/.test(ans.trim())
}
