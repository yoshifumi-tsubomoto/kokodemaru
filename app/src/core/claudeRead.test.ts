import { describe, expect, it } from 'vitest'
import { BATCH_IN, estimateCost, parseSymbolsJson } from './claudeRead'

describe('記号の欄をまとめて読んだ答え', () => {
  it('欄の番号ごとに読み取りにし、答えのない欄・範囲外・重なった番号は使わない', () => {
    const raw = JSON.stringify({ answers: [
      { n: 2, text: ' イ ', confidence: 'h' },
      { n: 1, text: 'ア', confidence: 'm' },
      { n: 2, text: 'ウ', confidence: 'h' },
      { n: 9, text: 'エ', confidence: 'h' },
    ] })
    expect(parseSymbolsJson(raw, 3)).toEqual([{ text: 'ア', conf: 'mid' }, { text: 'イ', conf: 'high' }, null])
  })
  it('形が違えば null', () => {
    expect(parseSymbolsJson('{"text":"ア"}', 2)).toBeNull()
    expect(parseSymbolsJson('こわれた', 2)).toBeNull()
  })
})

describe('費用の見積もり', () => {
  it('記号は出力が短く、まとめて送ると指示文が1回分で済む', () => {
    const each = estimateCost('claude-haiku-5-5', Array.from({ length: 25 }, () => ({ image: 20, kind: 'symbol' as const })))
    const batch = estimateCost('claude-haiku-5-5', Array.from({ length: 25 }, (_, i) => ({ image: 20, kind: 'symbol' as const, prompt: i ? BATCH_IN : undefined })))
    expect(batch).toBeLessThan(each / 3)
    // 200人分（5,000欄）：1欄ずつで約50円、まとめて約15円（1ドル＝150円）
    expect(each * 200 * 150).toBeGreaterThan(40)
    expect(each * 200 * 150).toBeLessThan(70)
    expect(batch * 200 * 150).toBeLessThan(20)
    // 説明問題は答えが長いので高く見積もる
    expect(estimateCost('claude-haiku-5-5', [{ image: 20, kind: 'explain' }])).toBeGreaterThan(estimateCost('claude-haiku-5-5', [{ image: 20, kind: 'symbol' }]))
  })
})
