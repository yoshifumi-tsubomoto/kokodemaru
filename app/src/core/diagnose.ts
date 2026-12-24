// 自動採点の評価と改善：先生の採点を正解として、AI の候補との食い違いを原因ごとに分け、直す手だてを出す（すべて端末の中で計算する）
import type { Mark } from './grading'
import { normalizeTerm, similarity, type Conf, type TermJudgement } from './term'
export { similarity } from './term'
import type { QuestionKind } from './types'

/**
 * 食い違いの原因
 * alt：AI は✕候補・先生は〇で、読み取りがある（別解か、AI の読み違い）
 * blankMiss：AI は無答と読んだが、先生は〇か部分点（読み落とし）
 * falseOk：AI は〇候補・先生は〇以外（番号と画像の取り違えや、誤字を直して読んだ）
 * partial：部分点の点数が違う
 * explainUnder／explainOver：説明問題で、AI の評価が先生より低い／高い
 */
export type Cause = 'alt' | 'blankMiss' | 'falseOk' | 'partial' | 'explainUnder' | 'explainOver'

export const CAUSE_LABEL: Record<Cause, string> = {
  alt: '別解・読み違い（AIは✕、先生は〇）',
  blankMiss: '読み落とし（AIは無答、先生は〇）',
  falseOk: 'AIは〇、先生は〇以外',
  partial: '部分点の点数が違う',
  explainUnder: '説明：AIの評価が低い',
  explainOver: '説明：AIの評価が高い',
}

/** 原因ごとの、改善の手だて */
export const CAUSE_HINT: Record<Cause, string> = {
  alt: '先生が〇にした読み取りは「別解に追加」すると、次から〇候補になります。読み違いなら、その答案だけ送り直してください。',
  blankMiss: 'Gemini が薄い字・小さい字を読み落としています。「何も書かれていない」と答えた欄を送り直してください。',
  falseOk: '番号と画像の取り違えか、誤字を正しい字に直して読んだ恐れがあります。疑わしい読み取りを送り直し、誤字に厳しい問題は「自信ありを当てにしない」にしてください。',
  partial: '部分点の付け方（完答／部分点）を確かめてください。',
  explainUnder: '採点基準の要素の書き方が厳しすぎる恐れがあります。言い換えの例を要素に書き足してください。',
  explainOver: '採点基準の要素の書き方がゆるすぎる恐れがあります。必要な言葉をはっきり書いてください。',
}

export interface DiagCell {
  key: string
  sheetId: string
  qno: number
  kind: QuestionKind
  judge: TermJudgement
  mark: Mark
  /** AI の読み取り（説明問題は書き起こし） */
  reading: string
}

export interface Miss extends DiagCell { cause: Cause }

/** AI の候補と先生の採点が食い違っているか。食い違っていれば原因、合っていれば null */
export function causeOf(c: DiagCell): Cause | null {
  const ai = c.judge.partial !== undefined ? 'partial' : c.judge.suggest
  const t = c.mark.result
  if (ai === t) {
    if (ai === 'partial' && c.judge.partial !== c.mark.score) return 'partial'
    return null
  }
  if (c.kind === 'explain') {
    const rank = (r: string) => (r === 'correct' ? 2 : r === 'partial' ? 1 : 0)
    return rank(ai) < rank(t) ? 'explainUnder' : 'explainOver'
  }
  if (ai === 'correct') return 'falseOk'
  if (!normalizeTerm(c.reading)) return 'blankMiss'
  if (t === 'correct') return 'alt'
  return 'partial'
}

export function diagnose(cells: DiagCell[]): Miss[] {
  return cells.flatMap(c => { const cause = causeOf(c); return cause ? [{ ...c, cause }] : [] })
}

/**
 * 別解の候補：先生が〇にした読み取りで、同じ読み取りを✕にした答案がないもの（問題ごと・読み取りごとにまとめる）。
 * likely：正答と字が似ている（別解・表記の違いらしい）。似ていなければ、Gemini の読み違い・取り違えらしいので別解にしない
 */
export interface AltSuggestion { qno: number; reading: string; ok: number; ids: string[]; likely: boolean }

/** これ以上似ていれば、別解・表記の違いらしい */
const ALT_SIMILAR = 0.5

/** 別解・表記の違いらしいか。数字を含む答え（8.0g など）は、数字の並びが同じときだけ（「800」は読み違い） */
export function likelyAlt(reading: string, answer: string): boolean {
  const digits = (t: string) => normalizeTerm(t).replace(/[^0-9]/g, '')
  if (/[0-9]/.test(normalizeTerm(answer)) && digits(reading) !== digits(answer)) return false
  return similarity(reading, answer) >= ALT_SIMILAR
}

export function altSuggestions(cells: DiagCell[], answers?: Map<number, string>): AltSuggestion[] {
  const groups = new Map<string, { qno: number; reading: string; ok: string[]; ng: number }>()
  for (const c of cells) {
    if (c.kind !== 'term') continue
    const r = normalizeTerm(c.reading)
    if (!r || c.judge.suggest === 'correct') continue
    const k = `${c.qno}|${r}`
    const g = groups.get(k) ?? { qno: c.qno, reading: r, ok: [], ng: 0 }
    if (c.mark.result === 'correct') g.ok.push(c.sheetId)
    else g.ng++
    groups.set(k, g)
  }
  return [...groups.values()]
    .filter(g => g.ok.length > 0 && g.ng === 0)
    .map(g => ({ qno: g.qno, reading: g.reading, ok: g.ok.length, ids: g.ok, likely: !answers || likelyAlt(g.reading, answers.get(g.qno) ?? '') }))
    .sort((a, b) => a.qno - b.qno || b.ok - a.ok)
}

/** 自信の段ごとの一致（自信ありが当てになるかを見る） */
export interface Calibration { level: Conf; total: number; agree: number }

export function calibration(cells: DiagCell[]): Calibration[] {
  return (['high', 'mid', 'low'] as Conf[]).map(level => {
    const cs = cells.filter(c => c.judge.level === level)
    return { level, total: cs.length, agree: cs.filter(c => !causeOf(c)).length }
  })
}

/** 自信ありでも当てにならない問題：自信ありの答案が MIN_HIGH 件以上あり、一致が TRUST 未満 */
export const TRUST = 0.95
const MIN_HIGH = 6

export function distrusted(cells: DiagCell[]): { qno: number; total: number; agree: number }[] {
  const byQ = new Map<number, { total: number; agree: number }>()
  for (const c of cells) {
    if (c.judge.level !== 'high') continue
    const s = byQ.get(c.qno) ?? { total: 0, agree: 0 }
    s.total++
    if (!causeOf(c)) s.agree++
    byQ.set(c.qno, s)
  }
  return [...byQ.entries()]
    .filter(([, s]) => s.total >= MIN_HIGH && s.agree / s.total < TRUST)
    .map(([qno, s]) => ({ qno, ...s }))
}

/** 自信ありを当てにしない問題は、自信ありを「少し迷う」に下げる（まとめて選ぶ・自動採点の対象から外す） */
export function capLevel(j: TermJudgement): TermJudgement {
  return j.level === 'high' ? { ...j, level: 'mid', note: j.note ? `${j.note}　この問題は自信ありを当てにしない設定` : 'この問題は自信ありを当てにしない設定' } : j
}

/** 取り違えの割合 */
export interface MixStats {
  /** 確認用の欄で見つけて捨てた欄 ÷ Gemini が答えた欄（付け直した欄は捨てていない） */
  received: number; rejected: number; realigned: number
  /** 残っている疑わしい読み取り ÷ 読み取った欄 */
  read: number; suspect: number
  /** 採点で分かった取り違えらしいもの ÷ 採点済みで比べた欄（AIは〇で先生は〇以外、または読み取りが別の問題の正答と同じで先生は〇以外） */
  graded: number; mix: number
}

export function mixInGraded(cells: DiagCell[], answers: { no: number; answer: string }[]): number {
  const others = (qno: number) => new Set(answers.filter(a => a.no !== qno).map(a => normalizeTerm(a.answer)).filter(a => a.length >= 3))
  const cache = new Map<number, Set<string>>()
  return cells.filter(c => {
    if (c.kind === 'explain') return false
    if (causeOf(c) === 'falseOk') return true
    if (c.mark.result === 'correct') return false
    let o = cache.get(c.qno)
    if (!o) { o = others(c.qno); cache.set(c.qno, o) }
    const own = normalizeTerm(answers.find(a => a.no === c.qno)?.answer ?? '')
    const r = normalizeTerm(c.reading)
    return r !== own && o.has(r)
  }).length
}
