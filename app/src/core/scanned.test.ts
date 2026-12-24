import { describe, expect, it } from 'vitest'
import { rotateImage } from './rotate'
import { applyAnswerList, applyQuestionTexts, numberMark } from './template'
import { KEY_SYMBOLS, redOnly } from './keyGlyph'
import type { Question, Template } from './types'

describe('向きを直す', () => {
  // 2×3 の画像（値は 1〜6）
  //  1 2
  //  3 4
  //  5 6
  const img = { width: 2, height: 3, data: new Uint8Array([1, 2, 3, 4, 5, 6]) }

  it('時計回りに90°回すと、左の列が上の行になる', () => {
    const r = rotateImage(img, 1, 1)
    expect([r.width, r.height]).toEqual([3, 2])
    expect([...r.data]).toEqual([5, 3, 1, 6, 4, 2])
  })

  it('180°・270°、4回で元に戻る', () => {
    expect([...rotateImage(img, 2, 1).data]).toEqual([6, 5, 4, 3, 2, 1])
    expect([...rotateImage(img, 3, 1).data]).toEqual([2, 4, 6, 1, 3, 5])
    expect([...rotateImage(rotateImage(img, 1, 1), 3, 1).data]).toEqual([...img.data])
  })

  it('RGBA（1画素に4つの値）も、画素ごとに回す', () => {
    const rgba = { width: 2, height: 1, data: new Uint8ClampedArray([1, 1, 1, 255, 9, 9, 9, 255]) }
    expect([...rotateImage(rgba, 1, 4).data]).toEqual([1, 1, 1, 255, 9, 9, 9, 255])
    expect(rotateImage(rgba, 1, 4).height).toBe(2)
  })
})

describe('通し番号の □ と ○', () => {
  // 60×60 の欄の真ん中に、四角または丸を描いた白黒の画像（1＝黒）。scale 1（1ポイント＝1画素）
  const W = 60
  const draw = (shape: 'square' | 'circle') => {
    const data = new Uint8Array(W * W)
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const dx = x - 30, dy = y - 30
      const on = shape === 'square'
        ? (Math.max(Math.abs(dx), Math.abs(dy)) >= 17 && Math.max(Math.abs(dx), Math.abs(dy)) <= 18)
        : Math.abs(Math.hypot(dx, dy) - 17.5) <= 1
      // 中に番号のかわりの短い縦棒
      if (on || (dx === 0 && Math.abs(dy) <= 8)) data[y * W + x] = 1
    }
    return { width: W, height: W, data }
  }
  const cell = { x: 0, y: 0, w: W, h: W }

  it('四角で囲んだ番号は □、丸で囲んだ番号は ○', () => {
    expect(numberMark(draw('square'), cell, 1)).toBe('square')
    expect(numberMark(draw('circle'), cell, 1)).toBe('circle')
  })

  it('何も書いていない欄は、分からない（null）', () => {
    expect(numberMark({ width: W, height: W, data: new Uint8Array(W * W) }, cell, 1)).toBeNull()
  })
})

describe('正答の一覧をまとめて入れる', () => {
  const r = { x: 0, y: 0, w: 1, h: 1 }
  const q = (no: number): Question => ({ no, answerRect: r, numberRect: r, viewpoint: 'knowledge', answer: '', kind: 'manual', choices: [], points: 1 })
  const t: Template = { pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], questions: [q(1), q(2), q(3), q(4)] }

  it('いろいろな区切り（空白・タブ・「|」・全角の番号・括弧）を読み、種類と選択肢も決める', () => {
    const { template, filled, skipped } = applyAnswerList(t, '1 ウ\n２\t実像\n(3)| 1360m\n4：Ｂ、Ｃ、Ｅ\n\n')
    expect(filled).toEqual([1, 2, 3, 4])
    expect(skipped).toEqual([])
    expect(template.questions[0]).toMatchObject({ answer: 'ウ', kind: 'symbol' })
    expect(template.questions[0].choices).toEqual(['ア', 'イ', 'ウ', 'エ'])
    expect(template.questions[1].answer).toBe('実像')
    expect(template.questions[2].answer).toBe('1360m')
    expect(template.questions[3].kind).toBe('symbol')
  })

  it('「図」の問題は手採点。頭に付いた「①」「②」の見出しは取る', () => {
    const { template } = applyAnswerList(t, '1 図\n2 ②ウ\n3 ①土、②日光\n4 ②')
    expect(template.questions[0]).toMatchObject({ answer: '図', kind: 'manual' })
    // 丸や図形で答える問題（図を記号で書き写したもの）も手採点
    expect(applyAnswerList(t, '1 ○○ ●○/●○').template.questions[0].kind).toBe('manual')
    expect(template.questions[1]).toMatchObject({ answer: 'ウ', kind: 'symbol' })
    expect(template.questions[2].answer).toBe('土、日光')
    // 正答そのものが丸数字のときは、そのまま
    expect(template.questions[3].answer).toBe('②')
  })

  it('番号のない行や、ない番号は、入れずに知らせる', () => {
    const { template, filled, skipped } = applyAnswerList(t, 'ア\n9 イ\n2 エ')
    expect(filled).toEqual([2])
    expect(skipped).toEqual(['ア', '9（その番号の問題がありません）'])
    expect(template.questions[0].answer).toBe('')
  })
})

describe('問題文の一覧をまとめて入れる', () => {
  const r = { x: 0, y: 0, w: 1, h: 1 }
  const q = (no: number): Question => ({ no, answerRect: r, numberRect: r, viewpoint: 'knowledge', answer: '', kind: 'explain', choices: [], points: 2 })
  const t: Template = { pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], questions: [q(19), q(23)] }

  it('番号で始まる行が新しい問題文、番号のない行は前の問題文の続き', () => {
    const { template, filled, skipped } = applyQuestionTexts(t, '19 【実験】ダミーの実験Aを行った。\n下線部の理由を書きなさい。\n23\tダミーの問題文Bです。\n99 ない問題')
    expect(filled).toEqual([19, 23])
    expect(template.questions[0].questionText).toBe('【実験】ダミーの実験Aを行った。下線部の理由を書きなさい。')
    expect(template.questions[1].questionText).toBe('ダミーの問題文Bです。')
    expect(skipped).toEqual(['99（その番号の問題がありません）'])
  })

  it('「大問4 …」の行は大問の前置き、「30 〔4〕(2) …」の番号は大問・小問として入る', () => {
    const r = applyQuestionTexts(t, '大問4 ダミーの実験Cを行った。\n結果は表のとおり。\n19 〔4〕(2) 下線部の理由を書きなさい。\n23 ダミーの問題文Dです。')
    expect(r.intros).toEqual([4])
    expect(r.template.intros?.[4]).toBe('ダミーの実験Cを行った。結果は表のとおり。')
    expect(r.template.questions[0]).toMatchObject({ questionText: '下線部の理由を書きなさい。', section: { daimon: 4, shomon: 2 } })
    expect(r.template.questions[1].section).toBeUndefined()
  })

  it('AI の飾り（**大問6**、前置き：）を取る。前の行の続きに書かれた大問も分ける', () => {
    const r = applyQuestionTexts(t, '**大問5** 前置き：ダミーの実験Eを行った。\n19 〔5〕(5) ダミーの問題文F。**大問6** ダミーの実験Gを行った。\n- 23 〔6〕(1) ダミーの問題文H。')
    expect(r.template.intros?.[5]).toBe('ダミーの実験Eを行った。')
    expect(r.template.intros?.[6]).toBe('ダミーの実験Gを行った。')
    expect(r.template.questions[0].questionText).toBe('ダミーの問題文F。')
    expect(r.template.questions[1]).toMatchObject({ questionText: 'ダミーの問題文H。', section: { daimon: 6, shomon: 1 } })
  })
})

describe('正答例の赤い字だけを取り出す', () => {
  it('赤は黒に、黒や灰色や白は白にする', () => {
    // 赤・黒・灰色・白の4画素
    const img = { width: 4, height: 1, data: new Uint8ClampedArray([220, 60, 60, 255, 0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]) }
    const r = redOnly(img)
    expect([0, 1, 2, 3].map(i => r.data[i * 4])).toEqual([0, 255, 255, 255])
  })

  it('数字と取り違える丸数字や、大文字と形が同じ小文字は、読む記号に入れない', () => {
    expect(KEY_SYMBOLS).not.toContain('②')
    expect(KEY_SYMBOLS).not.toContain('c')
    expect(KEY_SYMBOLS).toContain('C')
    expect(KEY_SYMBOLS).toContain('ウ')
  })
})
