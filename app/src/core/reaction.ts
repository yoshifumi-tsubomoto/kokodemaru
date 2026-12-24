// 反応表：答案ごとの反応を、正答・誤答・無答・部分点の記号（1・2・3・4 など）で表したもの。
// どれを何の記号にするかは、先生が出力の画面で決める（端末に覚える）
import type { Mark } from './grading'

export interface ReactionCodes {
  correct: string
  wrong: string
  blank: string
  partial: string
}

export const DEFAULT_REACTION: ReactionCodes = { correct: '1', wrong: '2', blank: '3', partial: '4' }

export const REACTION_LABELS: Record<keyof ReactionCodes, string> = { correct: '正答', wrong: '誤答', blank: '無答', partial: '部分点' }

/** その答案の反応の記号。数字だけの記号は数として返す（Excel で数として扱えるように）。未採点は null */
export function reactionCode(m: Mark | undefined, codes: ReactionCodes): string | number | null {
  if (!m) return null
  const c = m.result === 'correct' ? codes.correct : m.result === 'partial' ? codes.partial : m.blank ? codes.blank : codes.wrong
  const t = c.trim()
  if (!t) return null
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t
}

/** 記号の説明（反応表の下に書く） */
export function reactionLegend(codes: ReactionCodes): string {
  return `記号：${(Object.keys(REACTION_LABELS) as (keyof ReactionCodes)[]).map(k => `${REACTION_LABELS[k]}＝${codes[k] || '（空欄）'}`).join('　')}　未採点・欠席＝空欄`
}
