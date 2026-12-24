import { describe, expect, it } from 'vitest'
import { parseQuestionPaper } from './paper'
import { attachPaper } from './template'
import type { Template, TextItem } from './types'

/** 1行＝1つの文字の塊（x：行の左端、y：上からの位置） */
const line = (x: number, y: number, str: string): TextItem => ({ str, x, y, w: str.length * 10, h: 10, font: 'f' })

describe('parseQuestionPaper', () => {
  it('大問の前置きと小問の問題文に切り分ける（表紙・図の中の数字は無視）', () => {
    const pages = [
      [line(200, 100, '第2学年 理科 中間テスト')], // 表紙
      [
        line(57, 50, '1.'), line(61, 70, 'ある実験を行った。'), line(61, 90, '結果は次のとおり。'),
        line(61, 110, '(1) 下線部の名前を書きなさい。'),
        line(61, 130, '(2) 理由を説明しなさい。'), line(75, 150, 'ただし、図を参考にすること。'),
        line(210, 170, '00.'), // 図の中の目盛り
        line(57, 200, '2.'), line(61, 220, '(1) 気体の名前を答えなさい。'),
      ],
    ]
    const p = parseQuestionPaper(pages)
    expect(p.map(d => d.daimon)).toEqual([1, 2])
    expect(p[0].intro).toBe('ある実験を行った。結果は次のとおり。')
    expect(p[0].shomon).toEqual([{ no: 1, text: '下線部の名前を書きなさい。' }, { no: 2, text: '理由を説明しなさい。ただし、図を参考にすること。00.' }])
    expect(p[1].shomon[0]).toEqual({ no: 1, text: '気体の名前を答えなさい。' })
  })
  it('大問・小問で問題に結びつける', () => {
    const t = {
      pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      questions: [
        { no: 7, section: { daimon: 1, shomon: 2 } },
        { no: 8, section: { daimon: 3, shomon: 1 } },
        { no: 9 },
      ],
    } as unknown as Template
    const r = attachPaper(t, [{ daimon: 1, intro: '前置き', shomon: [{ no: 2, text: '理由を説明しなさい。' }] }])
    expect(r.matched).toEqual([7])
    expect(r.template.questions[0].questionText).toBe('理由を説明しなさい。')
    expect(r.template.intros).toEqual({ 1: '前置き' })
  })
})
