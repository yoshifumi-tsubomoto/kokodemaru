import { describe, expect, it } from 'vitest'
import { isMulti, judgeSymbols, markForSymbols, splitColumns, symbolsLabel, symbolsOf } from './multi'

const Q = { kind: 'symbol' as const, answer: 'ア・ウ', choices: ['ア', 'イ', 'ウ', 'エ'], points: 2 }

describe('symbolsOf・isMulti', () => {
  it('区切りや順番を無視して記号を取り出す', () => {
    expect(symbolsOf('ウ、ア', Q.choices)).toEqual(['ウ', 'ア'])
    expect(symbolsOf('アとウとア', Q.choices)).toEqual(['ア', 'ウ'])
    expect(symbolsOf('①・③', ['①', '②', '③', '④'])).toEqual(['①', '③'])
    expect(symbolsLabel(['ウ', 'ア'], Q.choices)).toBe('ア・ウ')
  })
  it('正答に記号が2つ以上ある記号問題だけ', () => {
    expect(isMulti(Q)).toBe(true)
    expect(isMulti({ ...Q, answer: 'ウ' })).toBe(false)
    expect(isMulti({ ...Q, kind: 'manual' })).toBe(false)
  })
})

describe('markForSymbols', () => {
  it('完答：順番は問わず、全部合って余分がなければ〇', () => {
    expect(markForSymbols(Q, ['ウ', 'ア'])).toEqual({ result: 'correct' })
    expect(markForSymbols(Q, ['ア'])).toEqual({ result: 'wrong' })
    expect(markForSymbols(Q, ['ア', 'ウ', 'エ'])).toEqual({ result: 'wrong' })
  })
  it('部分点：合っている数から余分の数を引いた割合（切り捨て）', () => {
    const P = { ...Q, multiScoring: 'partial' as const }
    expect(markForSymbols(P, ['ア'])).toEqual({ result: 'partial', score: 1 })
    expect(markForSymbols(P, ['ア', 'エ'])).toEqual({ result: 'wrong' })
    expect(markForSymbols(P, ['ア', 'イ', 'ウ', 'エ'])).toEqual({ result: 'wrong' })
    // 配点1点で2つ中1つ → 0.5点 → 切り捨てて0点
    expect(markForSymbols({ ...P, points: 1 }, ['ア'])).toEqual({ result: 'wrong' })
  })
  it('採点の候補にする', () => {
    expect(judgeSymbols({ ...Q, multiScoring: 'partial' }, ['ア'], 'high')).toMatchObject({ suggest: 'wrong', partial: 1, text: 'ア' })
    expect(judgeSymbols(Q, ['ウ', 'ア'], 'high')).toMatchObject({ suggest: 'correct', text: 'ア・ウ' })
  })
})

describe('splitColumns', () => {
  it('縦の切れ目で分け、小さい区切りの点は除く', () => {
    const W = 40, H = 10
    const ink = new Uint8Array(W * H)
    const fill = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ink[y * W + x] = 1 }
    fill(2, 8, 0, 9) // 1文字目
    fill(14, 15, 7, 8) // 「、」のような小さい点
    fill(22, 30, 0, 9) // 2文字目
    expect(splitColumns(ink, W, { x0: 2, y0: 0, x1: 30, y1: 9 })).toEqual([{ x0: 2, x1: 8 }, { x0: 22, x1: 30 }])
  })
})

describe('guessMultiChoices（正答例の解析）', () => {
  it('「ア・ウ」「AとC」「①③」を順不同の複数記号とみなす', async () => {
    const { guessMultiChoices } = await import('./template')
    expect(guessMultiChoices('ア・ウ')).toEqual(['ア', 'イ', 'ウ', 'エ'])
    expect(guessMultiChoices('AとE')).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(guessMultiChoices('①③')).toEqual(['①', '②', '③', '④'])
    expect(guessMultiChoices('ア')).toBeNull()
    expect(guessMultiChoices('光合成')).toBeNull()
    expect(guessMultiChoices('CO2')).toBeNull()
  })
})

describe('正答「AとD」の完答', () => {
  const q = { answer: 'AとD', choices: ['A', 'B', 'C', 'D'], points: 2, multiScoring: 'all' as const }
  it('「DとA」のように順番が逆でも〇、片方だけ・余分があれば✕', () => {
    expect(markForSymbols(q, symbolsOf('DとA', q.choices))).toEqual({ result: 'correct' })
    expect(markForSymbols(q, symbolsOf('A', q.choices))).toEqual({ result: 'wrong' })
    expect(markForSymbols(q, symbolsOf('A・C・D', q.choices))).toEqual({ result: 'wrong' })
  })
})
