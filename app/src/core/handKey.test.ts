import { describe, expect, it } from 'vitest'
import { attachHandKey, detachHandKey } from './template'
import type { Question, Template } from './types'

const r = { x: 0, y: 0, w: 1, h: 1 }
const q = (no: number, answer: string, more: Partial<Question> = {}): Question => ({
  no, answerRect: r, numberRect: r, viewpoint: 'knowledge', answer, kind: 'manual', choices: [], points: 1, ...more,
})
const template = (questions: Question[], more: Partial<Template> = {}): Template => ({
  pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], questions, ...more,
})

describe('手書きの見本', () => {
  it('初めて読み込むと、正答の文字がない問題に使う', () => {
    const t = attachHandKey(template([q(1, '酸化銅'), q(2, ''), q(3, ' ')]))
    expect(t.handKey).toBe(true)
    expect(t.questions.map(x => !!x.useHandKey)).toEqual([false, true, true])
  })

  it('読み込み直しでは、先生が選んだ問題をそのまま残す', () => {
    const t = attachHandKey(template([q(1, '酸化銅', { useHandKey: true }), q(2, '')], { handKey: true }))
    expect(t.questions.map(x => !!x.useHandKey)).toEqual([true, false])
  })

  it('外すと、どの問題にも使わない', () => {
    const t = detachHandKey(attachHandKey(template([q(1, ''), q(2, '')])))
    expect(t.handKey).toBe(false)
    expect(t.questions.some(x => x.useHandKey)).toBe(false)
  })
})
