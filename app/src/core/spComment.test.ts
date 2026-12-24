import { describe, expect, it } from 'vitest'
import { buildSp } from './sp'
import { spComments } from './spComment'
import type { Mark } from './grading'

const m = (bits: string): (Mark | undefined)[] => [...bits].map(c => (c === '1' ? { result: 'correct' } : { result: 'wrong' }))

describe('S-P表の解説', () => {
  it('全体・気になる生徒・見直したい問題・難しかった問題・注意を出す', () => {
    const sp = buildSp([m('1111'), m('1110'), m('1100'), m('1000'), m('0001')], 4)
    const cs = spComments(sp, { nameOf: i => `ダミー${i + 1}`, questionOf: j => `問${j + 1}`, viewpointOf: j => (j >= 2 ? '思考・判断・表現' : '知識・技能') })
    expect(cs.map(c => c.title)).toEqual(['全体のようす', '気になる生徒', '見直したい問題', '正答率が50%に届かなかった問題', '使うときの注意'])
    expect(cs[0].lines[0]).toContain('受験者 5人・4問')
    // いちばん難しい問題だけ正答した生徒は C' で、特に注意
    expect(cs[1].lines.join()).toMatch(/C' .*ダミー5（特に注意）/)
    expect(cs[3].lines.join()).toContain('問3（思考・判断・表現）')
  })
  it('採点した答案がなければ何も出さない', () => {
    expect(spComments(buildSp([], 3), { nameOf: () => '', questionOf: () => '', viewpointOf: () => '' })).toEqual([])
  })
})
