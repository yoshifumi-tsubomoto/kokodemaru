import { describe, expect, it } from 'vitest'
import { addToLibrary, arrowLines, changeScope, linePathD, moveNote, noteBounds, testKeyOf, thinPoints, usableComments, wavePoints, type LibraryComment } from './annotations'
import type { Template } from './types'

let n = 0
const id = () => `c${++n}`
const tpl = (answers: string[]): Template => ({
  pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }],
  questions: answers.map((a, i) => ({ no: i + 1, answer: a, points: 1, viewpoint: 'knowledge', kind: 'manual', choices: [], answerRect: { x: i, y: 0, w: 1, h: 1 }, numberRect: { x: 0, y: 0, w: 1, h: 1 } })),
})

describe('コメント集', () => {
  const A = testKeyOf(tpl(['酸化銅', 'ウ'])), B = testKeyOf(tpl(['光合成']))

  it('テストの見分けは正答で決まり、枠の位置には左右されない', () => {
    const moved = tpl(['酸化銅', 'ウ'])
    moved.questions[0].answerRect = { x: 50, y: 50, w: 9, h: 9 }
    expect(testKeyOf(moved)).toBe(A)
    expect(B).not.toBe(A)
  })

  it('範囲ごとに、使える場面だけに出る（はじめは同じテスト・同じ問題）', () => {
    let lib: LibraryComment[] = []
    lib = addToLibrary(lib, '単位を忘れずに', 'question', A, 1, id)
    lib = addToLibrary(lib, '字をていねいに', 'global', A, 1, id)
    lib = addToLibrary(lib, '教科書p.40を見よう', 'test', A, 2, id)
    expect(usableComments(lib, A, 1).map(c => c.text)).toEqual(['単位を忘れずに', '教科書p.40を見よう', '字をていねいに'])
    expect(usableComments(lib, A, 2).map(c => c.text)).toEqual(['教科書p.40を見よう', '字をていねいに'])
    expect(usableComments(lib, B, 1).map(c => c.text)).toEqual(['字をていねいに'])
  })

  it('同じコメントは増やさずに使った回数を数え、あとから範囲を変えられる', () => {
    let lib: LibraryComment[] = []
    lib = addToLibrary(lib, '単位を忘れずに', 'question', A, 1, id)
    lib = addToLibrary(lib, ' 単位を忘れずに ', 'question', A, 1, id)
    expect(lib).toHaveLength(1)
    expect(lib[0].uses).toBe(2)
    lib = lib.map(c => changeScope(c, 'global', A, 1))
    expect(usableComments(lib, B, 7).map(c => c.text)).toEqual(['単位を忘れずに'])
    lib = lib.map(c => changeScope(c, 'question', A, 3))
    expect(usableComments(lib, A, 3)).toHaveLength(1)
  })
})

describe('波線', () => {
  it('始まりと終わりを通り、線の左右に小さく振れる', () => {
    const pts = wavePoints(0, 10, 50, 10)
    expect(pts[0]).toEqual([0, 10])
    expect(pts.at(-1)![0]).toBeCloseTo(50)
    expect(Math.max(...pts.map(p => Math.abs(p[1] - 10)))).toBeLessThanOrEqual(1.41)
  })
})

describe('二重取り消し線', () => {
  it('引いた線の両側に、同じ長さの平行な2本の線を作る', async () => {
    const { strikeSegments } = await import('./annotations')
    const [a, b] = strikeSegments(10, 20, 60, 20)
    expect(a[0][0]).toBe(10); expect(a[1][0]).toBe(60)
    expect(Math.abs(a[0][1] - b[0][1])).toBeCloseTo(2.2)
    expect((a[0][1] + b[0][1]) / 2).toBeCloseTo(20)
  })
})

describe('矢印と手書きの線', () => {
  it('矢印は線と、先の「く」の字。先は矢印の先の点で交わる', () => {
    const [line, head] = arrowLines(0, 0, 20, 0)
    expect(line).toEqual([[0, 0], [20, 0]])
    expect(head[1]).toEqual([20, 0])
    expect(head[0][0]).toBeLessThan(20)
    expect(head[0][1]).toBeCloseTo(-head[2][1])
    expect(linePathD({ id: 'a', kind: 'arrow', x1: 0, y1: 0, x2: 20, y2: 0 })).toContain('M0.00,0.00')
  })
  it('手書きの点は、ほとんど動いていない点を間引き、最後の点は残す', () => {
    expect(thinPoints([[0, 0], [0.1, 0], [0.2, 0], [5, 0], [5.1, 0.1]])).toEqual([[0, 0], [5, 0], [5.1, 0.1]])
  })
  it('手書きの線の外枠と、動かす', () => {
    const p = { id: 'p', kind: 'pen' as const, pts: [[1, 2], [5, 9], [3, 4]] as [number, number][] }
    expect(noteBounds(p)).toEqual({ x0: 1, y0: 2, x1: 5, y1: 9 })
    expect(moveNote(p, 1, 1).pts[0]).toEqual([2, 3])
  })
})
