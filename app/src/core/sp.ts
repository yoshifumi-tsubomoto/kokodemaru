// S-P表（佐藤隆博の S-P 表分析）：生徒（S）と問題（P）の正誤（1・0）の表を、
// 生徒は得点の高い順、問題は正答者の多い順に並べかえ、S 曲線・P 曲線と注意係数から、生徒と問題の様子を読む。
// 正答は満点だけ（部分点・誤答・無答・未採点は 0）。欠席者と、名簿と対応していない答案は入れない
import type { Mark } from './grading'

export interface SpStudent {
  /** もとの並び（名簿の順）での番号。表示用の情報は呼ぶ側が持つ */
  index: number
  /** 正答数 */
  score: number
  /** 正答率（正答数 ÷ 問題数） */
  rate: number
  /** 注意係数（計算できないときは null：全問正答・全問誤答など） */
  caution: number | null
  type: string
  /** 問題の並び（problems の順）での 1・0 */
  row: (0 | 1)[]
}

export interface SpProblem {
  /** もとの並び（問題の順）での番号 */
  index: number
  correct: number
  rate: number
  caution: number | null
  type: string
}

export interface SpTable {
  students: SpStudent[]
  problems: SpProblem[]
}

const round3 = (v: number) => Math.round(v * 1000) / 1000

/**
 * 注意係数：自分の得点（正答者数）より左（易しい側・得点の高い側）にある 0 と、右にある 1 から求める。
 * CS = (左の 0 の重みの和 − 右の 1 の重みの和) ÷ (左の重みの和 − 得点 × 重みの平均)
 * 重みは、生徒なら問題の正答者数、問題なら生徒の得点。0 に近いほど全体の傾向どおり、0.5 以上は要注意
 */
function caution(bits: (0 | 1)[], weights: number[], score: number): number | null {
  const mean = weights.reduce((a, b) => a + b, 0) / (weights.length || 1)
  let a = 0, b = 0, c = 0
  bits.forEach((u, j) => {
    if (j < score) { c += weights[j]; if (!u) a += weights[j] }
    else if (u) b += weights[j]
  })
  const d = c - score * mean
  if (score === 0 || score === bits.length || Math.abs(d) < 1e-9) return null
  return round3((a - b) / d)
}

/** 生徒の類型（得点率 75%・50% と、注意係数 0.5 で分ける。名前は資料によって少しずつ違う） */
export function studentType(rate: number, c: number | null): string {
  const hi = c !== null && c >= 0.5
  if (rate >= 0.75) return hi ? "A' うっかりミス型" : 'A 学習安定型'
  if (rate >= 0.5) return hi ? "B' 学習不安定型" : 'B 努力不足型'
  return hi ? "C' 学習不足・不安定型" : 'C 学力不足型'
}

/** 問題の類型（正答率 50% と、注意係数 0.5 で分ける） */
export function problemType(rate: number, c: number | null): string {
  const hi = c !== null && c >= 0.5
  if (rate >= 0.5) return hi ? "A' 易しい・異質（問題や採点を見直す）" : 'A 易しい・安定'
  return hi ? "B' 難しい・異質（問題や採点を見直す）" : 'B 難しい・安定'
}

/** 正誤の表から S-P 表を作る。marks[生徒][問題]（生徒・問題とも、もとの並び） */
export function buildSp(marks: (Mark | undefined)[][], problemCount: number): SpTable {
  const u = marks.map(ms => Array.from({ length: problemCount }, (_, j) => (ms[j]?.result === 'correct' ? 1 : 0) as 0 | 1))
  const correct = Array.from({ length: problemCount }, (_, j) => u.reduce((n, r) => n + r[j], 0))
  // 問題：正答者の多い順（同じなら問題の順）。生徒：得点の高い順（同じなら、易しい問題を多く正答している順、さらに名簿の順）
  const pOrder = correct.map((n, j) => ({ n, j })).sort((a, b) => b.n - a.n || a.j - b.j).map(x => x.j)
  const scores = u.map(r => r.reduce<number>((n, x) => n + x, 0))
  const weightOf = (i: number) => pOrder.reduce((n, j) => n + u[i][j] * correct[j], 0)
  const sOrder = scores.map((n, i) => ({ n, i, w: weightOf(i) })).sort((a, b) => b.n - a.n || b.w - a.w || a.i - b.i).map(x => x.i)

  const pWeights = pOrder.map(j => correct[j])
  const students: SpStudent[] = sOrder.map(i => {
    const row = pOrder.map(j => u[i][j])
    const c = caution(row, pWeights, scores[i])
    const rate = problemCount ? scores[i] / problemCount : 0
    return { index: i, score: scores[i], rate, caution: c, type: studentType(rate, c), row }
  })
  const sWeights = sOrder.map(i => scores[i])
  const problems: SpProblem[] = pOrder.map(j => {
    const col = sOrder.map(i => u[i][j])
    const c = caution(col, sWeights, correct[j])
    const rate = u.length ? correct[j] / u.length : 0
    return { index: j, correct: correct[j], rate, caution: c, type: problemType(rate, c) }
  })
  return { students, problems }
}
