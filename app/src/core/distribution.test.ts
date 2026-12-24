import { describe, expect, it } from 'vitest'
import { binIndex, distribution } from './distribution'

describe('得点の分布', () => {
  it('満点の1/10ずつの階級に分ける（満点は最後の階級）', () => {
    const bins = distribution([0, 5, 15, 15, 15, 99, 100, 100], 100, 10, 1)
    expect(bins).toHaveLength(10)
    expect(bins[0]).toEqual({ from: 0, to: 9, count: 2 })
    expect(bins[1]).toEqual({ from: 10, to: 19, count: 3 })
    expect(bins[9]).toEqual({ from: 90, to: 100, count: 3 })
  })

  it('下の方の階級は3人以上になるまでまとめる', () => {
    const bins = distribution([3, 12, 25, 41, 45, 47, 60, 60, 61, 88], 100)
    expect(bins[0]).toEqual({ from: 0, to: 29, count: 3 })
    expect(bins[1]).toEqual({ from: 30, to: 39, count: 0 })
    // 上の方はまとめない（1人の階級も残る）
    expect(bins.find(b => b.from === 80)?.count).toBe(1)
  })

  it('自分の得点が入る階級', () => {
    const bins = distribution([3, 12, 25, 41, 45, 47], 100)
    expect(binIndex(bins, 12)).toBe(0)
    expect(binIndex(bins, 45)).toBe(2) // 0〜29（まとめた階級）、30〜39、40〜49 の3番目
  })
})
