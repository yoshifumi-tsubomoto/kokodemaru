import { describe, expect, it } from 'vitest'
import type { Project } from '../state/project'
import { buildResults } from './results'
import type { Question } from './types'

const q = (no: number, points: number, viewpoint: Question['viewpoint']): Question => ({
  no, points, viewpoint, answerRect: { x: 0, y: 0, w: 1, h: 1 }, numberRect: { x: 0, y: 0, w: 1, h: 1 },
  answer: '', kind: 'manual', choices: [],
})

const project: Project = {
  template: { pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], questions: [q(1, 2, 'knowledge'), q(2, 3, 'thinking')] },
  students: [
    { id: 'a', grade: '2', cls: '1', num: 1, name: 'A', email: '', absent: false },
    { id: 'b', grade: '2', cls: '1', num: 2, name: 'B', email: '', absent: true },
    { id: 'c', grade: '2', cls: '1', num: 3, name: 'C', email: '', absent: false },
  ],
  sheets: [
    { id: 's1', page: 1, studentId: 'a', confidence: 1, skewDeg: 0 },
    { id: 's2', page: 2, studentId: 'c', confidence: 1, skewDeg: 0 },
    { id: 's3', page: 3, studentId: null, confidence: 1, skewDeg: 0 },
  ],
  marks: {
    s1: { 1: { result: 'correct' }, 2: { result: 'partial', score: 1 } },
    s2: { 1: { result: 'wrong' } },
  },
}

describe('採点結果の一覧表', () => {
  const r = buildResults(project)

  it('名簿の順に全員を並べ、欠席者は空欄の行として残す', () => {
    expect(r.rows.map(x => x.name)).toEqual(['A', 'B', 'C', '（未割り当て：3枚目）'])
    expect(r.rows[1]).toMatchObject({ absent: true, total: null, scores: [null, null] })
  })

  it('合計・観点別の小計・未採点の数', () => {
    expect(r.rows[0]).toMatchObject({ scores: [2, 1], total: 3, knowledge: 2, thinking: 1, ungraded: 0 })
    expect(r.rows[2]).toMatchObject({ scores: [0, null], total: 0, ungraded: 1 })
    expect(r.maxTotal).toBe(5)
    expect(r.maxKnowledge).toBe(2)
    expect(r.maxThinking).toBe(3)
  })

  it('設問ごとの平均と正答率（欠席者は数えない）', () => {
    expect(r.stats[0].average).toBe(1) // A=2, C=0（未割り当ての答案は未採点）
    expect(r.stats[0].correctRate).toBe(0.5)
    expect(r.stats[1]).toMatchObject({ graded: 1, average: 1, correctRate: 0 })
  })
})
