import { describe, expect, it } from 'vitest'
import { printedFromBlank, splitPrinted } from './template'
import type { Question, TextItem } from './types'

/** 文字のかたまり（1文字 10pt 幅として置く） */
const item = (str: string, x: number, y = 100): TextItem => ({ str, x, y, w: str.length * 10, h: 10, font: 'f' })
const join = (items: TextItem[]) => items.map(i => i.str).join('')

describe('正答例から、白紙にも印刷されている文字を除く', () => {
  const blank = [item('記号', 0), item('名称', 60)]

  it('印刷の文字と答えが別のかたまりなら、そのかたまりを除く', () => {
    const r = splitPrinted([item('記号', 0), item('P', 30), item('名称', 60), item('リンパ管', 90)], blank)
    expect(join(r.answerItems)).toBe('Pリンパ管')
    expect(r.labels.map(l => l.text)).toEqual(['記号', '名称'])
  })

  it('答えと印刷の文字が1つのかたまりになっていても、印刷の文字の部分だけを除く', () => {
    // 正答例の PDF で「P　名称　リンパ管」が1つのかたまり（白紙では「名称」だけ）
    const r = splitPrinted([item('記号', 0), item('P　名称　リンパ管', 30)], blank)
    expect(join(r.answerItems).replace(/\s/g, '')).toBe('Pリンパ管')
    expect(r.labels.map(l => l.text)).toEqual(['記号', '名称'])
  })

  it('ほかの行や、離れた所にある白紙の文字は除かない', () => {
    const r = splitPrinted([item('名称の由来', 200, 100), item('名称', 60, 140)], blank)
    expect(r.answerItems.map(i => i.str)).toEqual(['名称の由来', '名称'])
    expect(r.labels).toEqual([])
  })

  it('白紙がなければ、何も除かない', () => {
    const r = splitPrinted([item('CO2', 0)], [])
    expect(join(r.answerItems)).toBe('CO2')
  })
})

describe('白紙をあとから読み込んだとき', () => {
  const q = (answer: string): Question => ({
    no: 1, answer, kind: 'term', choices: [], viewpoint: 'knowledge', points: 1,
    answerRect: { x: 0, y: 90, w: 300, h: 30 }, numberRect: { x: 300, y: 90, w: 20, h: 30 },
  })

  it('正答にまざった印刷の言葉（2字以上）を除き、1字の記号は残す', () => {
    const [a, b] = printedFromBlank([q('P名称リンパ管'), q('BTB溶液')], [item('名称', 60), item('B', 0)])
    expect(a.answer).toBe('Pリンパ管')
    expect(b.answer).toBe('BTB溶液')
  })
})

describe('解答用紙の上の文字からテスト名を作る', () => {
  it('組・番・氏名の欄と「解答用紙」を除いて、1行目をテスト名にする', async () => {
    const { guessTitle } = await import('./template')
    const it_ = (str: string, x: number, y = 20, w = 40): TextItem => ({ str, x, y, w, h: 10, font: 'f' })
    const items = [it_('令和8年度', 10), it_('2学期期末考査', 60), it_('2学年理科', 120), it_('解答用紙', 170), it_('（', 220), it_('組）', 230), it_('（', 260), it_('番）', 270), it_('（氏名', 300), it_('気孔', 50, 200)]
    expect(guessTitle(items, 100)).toBe('令和8年度 2学期期末考査 2学年理科')
    expect(guessTitle([it_('（氏名', 10), it_('組', 60)], 100)).toBe('')
  })
})
