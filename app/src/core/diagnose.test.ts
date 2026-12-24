import { describe, expect, it } from 'vitest'
import { altSuggestions, calibration, capLevel, causeOf, diagnose, distrusted, mixInGraded, type DiagCell } from './diagnose'
import type { Conf, TermJudgement } from './term'
import type { Result } from './grading'

const cell = (id: string, qno: number, suggest: 'correct' | 'wrong', level: Conf, result: Result, reading: string, kind: DiagCell['kind'] = 'term'): DiagCell => ({
  key: `${id}:${qno}`, sheetId: id, qno, kind, judge: { suggest, level, text: reading } as TermJudgement, mark: { result }, reading,
})

describe('食い違いの原因', () => {
  it('原因を分ける', () => {
    expect(causeOf(cell('a', 1, 'correct', 'high', 'correct', '気孔'))).toBeNull()
    expect(causeOf(cell('a', 1, 'wrong', 'high', 'correct', '気こう'))).toBe('alt')
    expect(causeOf(cell('a', 1, 'wrong', 'high', 'correct', ''))).toBe('blankMiss')
    expect(causeOf(cell('a', 1, 'correct', 'high', 'wrong', '気孔'))).toBe('falseOk')
    expect(causeOf(cell('a', 2, 'wrong', 'mid', 'correct', 'よく書けた', 'explain'))).toBe('explainUnder')
    expect(causeOf(cell('a', 2, 'correct', 'mid', 'partial', 'まあまあ', 'explain'))).toBe('explainOver')
  })
  it('別解の候補：先生が〇にして、同じ読み取りを✕にした答案がないものだけ', () => {
    const cs = [
      cell('a', 1, 'wrong', 'high', 'correct', '気こう'),
      cell('b', 1, 'wrong', 'high', 'correct', '気 こう'),
      cell('c', 1, 'wrong', 'high', 'correct', '孔'),
      cell('d', 1, 'wrong', 'high', 'wrong', '孔'),
    ]
    expect(altSuggestions(cs)).toEqual([{ qno: 1, reading: '気こう', ok: 2, ids: ['a', 'b'], likely: true }])
    expect(diagnose(cs)).toHaveLength(3)
  })
  it('自信の段ごとの一致と、自信ありが当てにならない問題', () => {
    const cs = [
      ...Array.from({ length: 6 }, (_, i) => cell(`s${i}`, 3, 'correct', 'high', i < 4 ? 'correct' : 'wrong', '呼吸')),
      ...Array.from({ length: 6 }, (_, i) => cell(`t${i}`, 4, 'correct', 'high', 'correct', '光合成')),
      cell('u', 4, 'wrong', 'low', 'correct', '光ごう'),
    ]
    expect(calibration(cs)).toEqual([{ level: 'high', total: 12, agree: 10 }, { level: 'mid', total: 0, agree: 0 }, { level: 'low', total: 1, agree: 0 }])
    expect(distrusted(cs)).toEqual([{ qno: 3, total: 6, agree: 4 }])
    expect(capLevel({ suggest: 'correct', level: 'high', text: '呼吸' }).level).toBe('mid')
  })
})

describe('採点で分かった取り違えらしいもの', () => {
  it('AIは〇で先生は〇以外、または読み取りが別の問題の正答と同じで先生は〇以外', () => {
    const answers = [{ no: 13, answer: '熱を周囲へ出している' }, { no: 14, answer: '周囲から奪っている' }, { no: 20, answer: '二酸化炭素' }]
    const cs = [
      cell('a', 20, 'wrong', 'high', 'wrong', '熱を周囲へ出している'),
      cell('b', 20, 'correct', 'high', 'wrong', '二酸化炭素'),
      cell('c', 20, 'wrong', 'high', 'wrong', '酸素'),
      cell('d', 20, 'correct', 'high', 'correct', '二酸化炭素'),
    ]
    expect(mixInGraded(cs, answers)).toBe(2)
  })
})

describe('別解らしいか（読み違いと分ける）', () => {
  it('字が似ていれば別解らしい。数字を含む答えは数字が同じときだけ', async () => {
    const { likelyAlt } = await import('./diagnose')
    expect(likelyAlt('増えた', 'ふえた')).toBe(true)
    expect(likelyAlt('2', '図2')).toBe(true)
    expect(likelyAlt('800', '8.0g')).toBe(false)
    expect(likelyAlt('白くなる', '減る')).toBe(false)
  })
})
