// 採点結果のデータと、アンドゥ・リドゥのための変更履歴
import type { Annotation } from './annotations'
import type { AiReading } from './term'
import type { Evaluation } from './explain'

export type Result = 'correct' | 'wrong' | 'partial'

export interface Mark {
  result: Result
  /** 誤答のうち、何も書いていない（無答）。点数は誤答と同じ0点で、反応表・S-P表で区別する */
  blank?: boolean
  /** 部分点のときの点数（〇・✕のときは配点から決まるので持たない） */
  score?: number
}

/** marks[答案ID][通し番号] */
export type Marks = Record<string, Record<number, Mark>>

export interface MarkChange {
  sheetId: string
  qno: number
  before?: Mark
  after?: Mark
}

/** 答案への書き込み（コメント・波線）の変更。その答案の書き込み全体の前後を覚える */
export interface NoteChange {
  sheetId: string
  before: Annotation[]
  after: Annotation[]
}

export interface HistoryEntry {
  description: string
  changes: MarkChange[]
  notes?: NoteChange
  /** 記号問題の読み取りを直した（key は readingKey。before が undefined なら直す前は自動の読み取り） */
  reading?: {
    key: string; before?: string; after: string
    /** 初めて直したときの、直す前の自動の読み取りと自信（直した数を数えるため） */
    auto?: { label: string; level: 'high' | 'mid' | 'low' }
  }
  /** AI の読み取り・評価を消した（取り消すと元に戻す） */
  aiRemoved?: { key: string; reading?: AiReading; evaluation?: Evaluation }[]
}

export function getMark(marks: Marks, sheetId: string, qno: number): Mark | undefined {
  return marks[sheetId]?.[qno]
}

export function applyChanges(marks: Marks, changes: MarkChange[], direction: 'forward' | 'backward'): Marks {
  const next: Marks = { ...marks }
  for (const ch of changes) {
    const value = direction === 'forward' ? ch.after : ch.before
    const row = { ...(next[ch.sheetId] ?? {}) }
    if (value) row[ch.qno] = value
    else delete row[ch.qno]
    next[ch.sheetId] = row
  }
  return next
}

/** 得点（配点に応じて） */
export function scoreOf(mark: Mark | undefined, points: number): number | null {
  if (!mark) return null
  if (mark.result === 'correct') return points
  if (mark.result === 'wrong') return 0
  return mark.score ?? 0
}

/** 数字キーの入力を採点結果に直す。配点と同じなら〇、0なら✕ */
export function markFromScore(score: number, points: number): Mark {
  if (score >= points) return { result: 'correct' }
  if (score <= 0) return { result: 'wrong' }
  return { result: 'partial', score }
}

export function markLabel(mark: Mark | undefined): string {
  if (!mark) return '未採点'
  if (mark.result === 'correct') return '〇'
  if (mark.result === 'wrong') return mark.blank ? '無答' : '✕'
  return `${mark.score}点`
}
