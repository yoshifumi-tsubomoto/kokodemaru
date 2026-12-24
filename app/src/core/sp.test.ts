import { describe, expect, it } from 'vitest'
import { buildSp, problemType, studentType } from './sp'
import type { Mark } from './grading'

const m = (bits: string): (Mark | undefined)[] => [...bits].map(c => (c === '1' ? { result: 'correct' } : c === 'p' ? { result: 'partial', score: 1 } : c === 'b' ? { result: 'wrong', blank: true } : { result: 'wrong' }))

describe('S-P表', () => {
  it('生徒は得点の高い順、問題は正答者の多い順に並べる。部分点・無答は0', () => {
    const sp = buildSp([m('0p1'), m('111'), m('b01')], 3)
    expect(sp.students.map(s => s.index)).toEqual([1, 0, 2])
    expect(sp.students.map(s => s.score)).toEqual([3, 1, 1])
    expect(sp.problems.map(p => p.index)).toEqual([2, 0, 1])
    expect(sp.problems.map(p => p.correct)).toEqual([3, 1, 1])
  })
  it('全体の傾向どおり（易しい問題から正答）なら注意係数は0、逆なら大きい', () => {
    // 正答者数：問1=4 問2=3 問3=2 問4=1（易しい順）。最後の生徒は、いちばん難しい問題だけ正答
    const sp = buildSp([m('1111'), m('1110'), m('1100'), m('1000'), m('0001')], 4)
    const byIndex = new Map(sp.students.map(s => [s.index, s]))
    expect(byIndex.get(1)!.caution).toBe(0)
    expect(byIndex.get(2)!.caution).toBe(0)
    expect(byIndex.get(4)!.caution!).toBeGreaterThan(0.5)
    expect(byIndex.get(0)!.caution).toBeNull() // 全問正答は計算しない
  })
  it('類型', () => {
    expect(studentType(0.8, 0.2)).toMatch(/^A /)
    expect(studentType(0.8, 0.6)).toMatch(/^A'/)
    expect(studentType(0.6, 0.6)).toMatch(/^B'/)
    expect(studentType(0.3, null)).toMatch(/^C /)
    expect(problemType(0.7, 0.6)).toMatch(/^A'/)
    expect(problemType(0.3, 0.1)).toMatch(/^B /)
  })
})
