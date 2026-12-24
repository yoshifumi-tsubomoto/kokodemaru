import { describe, expect, it } from 'vitest'
import { defaultStampName, mergeStamps, notesBounds, placeStamp, usableStamps, type Stamp } from './stamps'
import type { Annotation } from './annotations'

const notes: Annotation[] = [
  { id: 'a', kind: 'text', x: 100, y: 50, text: 'ダミーのコメント', size: 10 },
  { id: 'b', kind: 'arrow', x1: 110, y1: 65, x2: 110, y2: 90 },
  { id: 'c', kind: 'text', x: 105, y: 88, text: '✕', size: 10 },
]
let n = 0
const newId = () => `n${n++}`

describe('スタンプ', () => {
  it('登録したときと同じ位置に置く（新しい id で）', () => {
    const p = placeStamp({ notes }, newId)
    expect(p).toHaveLength(3)
    expect(p[0]).toMatchObject({ kind: 'text', x: 100, y: 50 })
    expect(p.map(x => x.id)).not.toContain('a')
  })
  it('クリックした所に左上を合わせる。置ける範囲からはみ出さない', () => {
    const b = notesBounds(notes)
    const p = placeStamp({ notes }, newId, { x: 10, y: 20 })
    expect(notesBounds(p).x0).toBeCloseTo(10)
    expect(notesBounds(p).y0).toBeCloseTo(20)
    const q = placeStamp({ notes }, newId, { x: 500, y: 500 }, { x: 0, y: 0, w: 300, h: 200 })
    expect(notesBounds(q).x1).toBeLessThanOrEqual(300 + 1e-9)
    expect(notesBounds(q).x1 - notesBounds(q).x0).toBeCloseTo(b.x1 - b.x0)
  })
  it('使える範囲と名前', () => {
    const lib: Stamp[] = [
      { id: '1', name: 'A', notes, scope: 'question', testKey: 't', qno: 3, uses: 0 },
      { id: '2', name: 'B', notes, scope: 'test', testKey: 't', uses: 5 },
      { id: '3', name: 'C', notes, scope: 'global', uses: 9 },
      { id: '4', name: 'D', notes, scope: 'question', testKey: 'other', qno: 3, uses: 0 },
    ]
    expect(usableStamps(lib, 't', 3).map(s => s.id)).toEqual(['1', '2', '3'])
    expect(usableStamps(lib, 't', 4).map(s => s.id)).toEqual(['2', '3'])
    expect(usableStamps(lib, 't', null).map(s => s.id)).toEqual(['1', '2', '3'])
    expect(defaultStampName(notes)).toBe('ダミーのコメント')
    expect(mergeStamps([lib[0]], [lib[0], lib[1]]).map(s => s.id)).toEqual(['1', '2'])
  })
})
