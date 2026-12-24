// 記号を順不同で複数答える問題（正答「ア・ウ」など）。読み取った記号の集まりを正答と比べる（すべて端末の中で計算する）
import type { Mark } from './grading'
import type { Conf, TermJudgement } from './term'
import type { Question } from './types'

/** 文字列から、選択肢の記号だけを順に取り出す（同じ記号は1つに。区切りの「・」「、」「と」や空白は無視） */
export function symbolsOf(text: string, choices: string[]): string[] {
  const out: string[] = []
  for (const ch of text.normalize('NFKC')) {
    // ①〜⑳ は NFKC で数字になってしまうので、元の文字でも調べる
    if (choices.includes(ch) && !out.includes(ch)) out.push(ch)
  }
  for (const ch of text) if (choices.includes(ch) && !out.includes(ch)) out.push(ch)
  return out
}

/** 記号を順不同で複数答える問題か（記号問題で、正答に記号が2つ以上ある） */
export function isMulti(q: Pick<Question, 'kind' | 'answer' | 'choices'>): boolean {
  return q.kind === 'symbol' && symbolsOf(q.answer, q.choices).length >= 2
}

/** 選択肢の順に並べて「ア・ウ」の形にする（グループ分け・表示に使う） */
export function symbolsLabel(labels: string[], choices: string[]): string {
  return [...labels].sort((a, b) => choices.indexOf(a) - choices.indexOf(b)).join('・')
}

/**
 * 書いた記号の集まりから採点を決める。
 * all（完答）：正答の記号がすべてあり、余分な記号がなければ〇、それ以外は✕
 * partial（部分点）：合っている記号の数から、余分に書いた記号の数を引いた割合で点をつける（小数は切り捨て）
 */
export function markForSymbols(q: Pick<Question, 'answer' | 'choices' | 'points' | 'multiScoring'>, labels: string[]): Mark {
  const ans = symbolsOf(q.answer, q.choices)
  const hits = labels.filter(l => ans.includes(l)).length
  const extras = labels.length - hits
  if (hits === ans.length && extras === 0) return { result: 'correct' }
  if (q.multiScoring !== 'partial') return { result: 'wrong' }
  const score = Math.floor((q.points * Math.max(0, hits - extras)) / ans.length)
  if (score <= 0) return { result: 'wrong' }
  if (score >= q.points) return { result: 'correct' }
  return { result: 'partial', score }
}

/** 読み取った記号から、採点の候補を作る（用語の問題と同じ形にして、同じ並べ方・同じまとめての採点を使う） */
export function judgeSymbols(q: Pick<Question, 'answer' | 'choices' | 'points' | 'multiScoring'>, labels: string[], level: Conf, note?: string): TermJudgement {
  const m = markForSymbols(q, labels)
  return {
    suggest: m.result === 'correct' ? 'correct' : 'wrong',
    partial: m.result === 'partial' ? m.score : undefined,
    level,
    text: symbolsLabel(labels, q.choices),
    note,
  }
}

/**
 * 字の範囲の中を、縦の切れ目で1文字ずつに分ける（x の範囲。字の範囲の座標）。
 * 「・」「、」のような小さいもの（高さが字の範囲の4割に満たないもの）は区切りとみなして除く
 */
export function splitColumns(ink: Uint8Array, W: number, box: { x0: number; y0: number; x1: number; y1: number }): { x0: number; x1: number }[] {
  const bh = box.y1 - box.y0 + 1
  const gap = Math.max(3, Math.round(bh * 0.12))
  const col = (x: number) => { let n = 0; for (let y = box.y0; y <= box.y1; y++) n += ink[y * W + x]; return n }
  const segs: { x0: number; x1: number }[] = []
  let start = -1, last = -1
  for (let x = box.x0; x <= box.x1 + 1; x++) {
    if (x <= box.x1 && col(x) > 0) {
      if (start < 0) start = x
      last = x
      continue
    }
    // 字のない列が gap 以上続いたら（または右端まで来たら）、そこで1文字の終わり
    if (start >= 0 && (x - last >= gap || x > box.x1)) {
      segs.push({ x0: start, x1: last })
      start = -1
    }
  }
  // 小さいもの（区切りの点など）を除く
  return segs.filter(s => {
    let top = -1, bottom = -1
    for (let y = box.y0; y <= box.y1; y++) {
      let any = false
      for (let x = s.x0; x <= s.x1 && !any; x++) any = ink[y * W + x] === 1
      if (any) { if (top < 0) top = y; bottom = y }
    }
    return top >= 0 && bottom - top + 1 >= bh * 0.4
  })
}
