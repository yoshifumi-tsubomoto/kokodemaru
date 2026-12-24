// スタンプ：いくつかの書き込み（コメント・矢印・✕・手書きの線など）をひとまとめにして登録し、ほかの答案に置く。
// 答案はどれも正答例と同じ位置にそろえてあるので、座標は答案の上の位置のまま覚える（同じ所に置けば、グラフの同じ目盛りに来る）。
// 中身は先生の書き込みの文と形だけで、生徒の情報は入らない
import { moveNote, noteBounds, type Annotation, type CommentScope } from './annotations'
import type { Rect } from './types'

export interface Stamp {
  id: string
  name: string
  notes: Annotation[]
  scope: CommentScope
  /** 同じテスト・同じ問題のときの、テストの見分け（testKeyOf） */
  testKey?: string
  /** 同じ問題のときの、問題の通し番号 */
  qno?: number
  uses: number
}

/** 書き込みの外枠（文字はおおよその大きさで） */
export function notesBounds(notes: Annotation[]): { x0: number; y0: number; x1: number; y1: number } {
  const boxes = notes.map(n => (n.kind === 'text'
    ? { x0: n.x, y0: n.y, x1: n.x + Math.max(1, [...n.text].length) * n.size, y1: n.y + n.text.split('\n').length * n.size * 1.25 }
    : noteBounds(n)))
  return {
    x0: Math.min(...boxes.map(b => b.x0)), y0: Math.min(...boxes.map(b => b.y0)),
    x1: Math.max(...boxes.map(b => b.x1)), y1: Math.max(...boxes.map(b => b.y1)),
  }
}

/** 書き込みを dx, dy だけ動かす */
export function shiftNote(n: Annotation, dx: number, dy: number): Annotation {
  return n.kind === 'text' ? { ...n, x: n.x + dx, y: n.y + dy } : moveNote(n, dx, dy)
}

/**
 * スタンプを置く書き込みを作る。at があれば、スタンプの左上をそこに合わせる（なければ登録したときと同じ位置）。
 * bounds があれば、はみ出さないように全体をずらして収める
 */
export function placeStamp(stamp: Pick<Stamp, 'notes'>, newId: () => string, at?: { x: number; y: number }, bounds?: Rect): Annotation[] {
  if (!stamp.notes.length) return []
  const b = notesBounds(stamp.notes)
  let dx = at ? at.x - b.x0 : 0, dy = at ? at.y - b.y0 : 0
  if (bounds) {
    // 全体の形を保ったまま、置ける範囲の中に押し戻す（大きすぎるときは左上をそろえる）
    const w = b.x1 - b.x0, h = b.y1 - b.y0
    const x0 = Math.max(bounds.x, Math.min(b.x0 + dx, bounds.x + bounds.w - w))
    const y0 = Math.max(bounds.y, Math.min(b.y0 + dy, bounds.y + bounds.h - h))
    dx = x0 - b.x0
    dy = y0 - b.y0
  }
  return stamp.notes.map(n => ({ ...shiftNote(n, dx, dy), id: newId() }))
}

/** 今の問題で使えるスタンプ（狭い範囲のものを先に、よく使うものを先に）。qno が null（生徒別の画面）なら、同じテストのどの問題のものも出す */
export function usableStamps(lib: Stamp[], testKey: string, qno: number | null): Stamp[] {
  const rank: Record<CommentScope, number> = { question: 0, test: 1, global: 2 }
  return lib
    .filter(s => s.scope === 'global'
      || (s.scope === 'test' && s.testKey === testKey)
      || (s.scope === 'question' && s.testKey === testKey && (qno === null || s.qno === qno)))
    .sort((a, b) => rank[a.scope] - rank[b.scope] || b.uses - a.uses)
}

/** スタンプの名前の初め：書き込みの中の文（なければ、書き込みの種類） */
export function defaultStampName(notes: Annotation[]): string {
  const text = notes.find(n => n.kind === 'text' && n.text.trim() && n.text.trim() !== '✕')
  if (text && text.kind === 'text') return text.text.trim().split('\n')[0].slice(0, 20)
  return `書き込み${notes.length}つ`
}

/** 2つの端末の分を合わせる（バックアップを読み込むとき。同じスタンプは今の端末の分を残す） */
export function mergeStamps(now: Stamp[], other: Stamp[]): Stamp[] {
  const ids = new Set(now.map(s => s.id))
  return [...now, ...other.filter(s => !ids.has(s.id))]
}
