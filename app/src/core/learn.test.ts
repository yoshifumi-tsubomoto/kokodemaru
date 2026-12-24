import { describe, expect, it } from 'vitest'
import { addStats, applyLearning, bucketOf, collectStats, decide, mergeLearnStore, wilson } from './learn'
import type { Template } from './types'

describe('自信の学習', () => {
  it('件数が少ないうちは上げない。十分たまり、ほぼいつも合えば上げる', () => {
    expect(decide({ [bucketOf('mid')]: { n: 10, agree: 10 } }).size).toBe(0)
    expect(decide({ [bucketOf('mid')]: { n: 100, agree: 100 } }).get(bucketOf('mid'))).toBe('up')
    expect(decide({ [bucketOf('mid')]: { n: 100, agree: 90 } }).size).toBe(0)
    expect(wilson(100, 100).lo).toBeGreaterThan(0.95)
  })
  it('自信ありの組が当てにならなければ下げる', () => {
    expect(decide({ [bucketOf('high')]: { n: 40, agree: 30 } }).get(bucketOf('high'))).toBe('down')
    expect(decide({ [bucketOf('high')]: { n: 40, agree: 39 } }).size).toBe(0)
  })
  it('上げるのは〇候補（正答とぴったり同じ）だけ', () => {
    const d = new Map([[bucketOf('mid'), 'up' as const]])
    const st = { [bucketOf('mid')]: { n: 100, agree: 100 } }
    expect(applyLearning({ suggest: 'correct', level: 'mid', text: '2468' }, d, st)).toMatchObject({ level: 'high', learned: 'up' })
    expect(applyLearning({ suggest: 'wrong', level: 'mid', text: '2400' }, d, st)).toMatchObject({ level: 'mid' })
  })
  it('このテストの件数：用語の問題で、正答とぴったり同じに読め、先生が採点した答案だけを数える', () => {
    const t = { questions: [{ no: 1, kind: 'term', answer: '2468' }, { no: 2, kind: 'symbol', answer: 'ア' }] } as unknown as Template
    const readings = { 's1:1': { text: '2468', conf: 'mid' as const }, 's2:1': { text: '2468', conf: 'mid' as const }, 's3:1': { text: '2400', conf: 'mid' as const }, 's1:2': { text: 'ア', conf: 'mid' as const } }
    const marks = { s1: { 1: { result: 'correct' as const }, 2: { result: 'correct' as const } }, s2: { 1: { result: 'wrong' as const } }, s3: { 1: { result: 'wrong' as const } } }
    expect(collectStats(t, readings, marks, ['s1', 's2', 's3', 's4'])).toEqual({ [bucketOf('mid')]: { n: 2, agree: 1 } })
  })
  it('足し合わせと、2つの端末の分を合わせる', () => {
    expect(addStats({ a: { n: 1, agree: 1 } }, { a: { n: 2, agree: 1 } })).toEqual({ a: { n: 3, agree: 2 } })
    const m = mergeLearnStore({ enabled: false, tests: { t1: { a: { n: 5, agree: 5 } } } }, { enabled: true, tests: { t1: { a: { n: 9, agree: 9 } }, t2: { a: { n: 1, agree: 1 } } } })
    expect(m.enabled).toBe(false)
    expect(m.tests.t1.a.n).toBe(9)
    expect(m.tests.t2).toBeDefined()
  })
})
