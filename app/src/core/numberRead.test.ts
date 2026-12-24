import { describe, expect, it } from 'vitest'
import { checkNumber, shiftStart, type DigitReading } from './numberRead'

const C = { classes: [...'0123456789'] }
/** 読み取りの見本：数字ごとに、いちばんの数字の確からしさ p（残りは均等） */
function reading(text: string, p = 0.97): DigitReading {
  return { digits: [...text].map(ch => {
    const probs = Array.from({ length: 10 }, (_, k) => (String(k) === ch ? p : (1 - p) / 9))
    return { label: ch, prob: p, probs }
  }) }
}

describe('「番」の読み取りと割り当て', () => {
  it('合う・はっきり合わない・迷う・何も書いていない', () => {
    expect(checkNumber(C, reading('12'), 12).verdict).toBe('ok')
    expect(checkNumber(C, reading('13'), 12)).toEqual({ verdict: 'mismatch', text: '13' })
    expect(checkNumber(C, reading('13', 0.6), 12).verdict).toBe('unsure')
    expect(checkNumber(C, null, 12).verdict).toBe('blank')
    expect(checkNumber(C, reading('5'), null).verdict).toBe('unsure')
    // 字の数が違う（2字がくっついて1字に読めた など）ときは、合わないとは言わない
    expect(checkNumber(C, reading('8'), 25).verdict).toBe('unsure')
  })
  it('合わない答案が、隣の生徒の番として続けて読めたら、そこからずれている', () => {
    // 4枚目に名簿にない生徒の答案が入り、そこから割り当てが1人ずつずれた
    const nums = [1, 2, 3, 4, 5, 6]
    const reads = [null, null, null, 5, 6, 7]
    const verdicts = ['ok', 'ok', 'ok', 'mismatch', 'mismatch', 'mismatch'] as const
    expect(shiftStart(nums, reads, [...verdicts])).toBe(3)
    expect(shiftStart(nums, [null, null, null, 9, null, null], ['ok', 'ok', 'ok', 'mismatch', 'ok', 'ok'])).toBeNull()
  })
})
