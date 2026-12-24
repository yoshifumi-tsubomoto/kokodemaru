import { describe, expect, it } from 'vitest'
import { distance, faintDark, inkAmount, inkFeature, similarOrder, type RgbaLike, oddFirst } from './similarity'

type Box = [number, number, number, number]
const BLACK: [number, number, number] = [20, 20, 20]
const RED: [number, number, number] = [230, 60, 70]

/** 枠線と点線のある解答欄に、四角い「字」を描いた画像を作る */
function cell(marks: Box[], dx = 0, extra: { box: Box; color: [number, number, number] }[] = []): RgbaLike {
  const width = 300, height = 60
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  const fill = (x0: number, y0: number, w: number, h: number, [r, g, b] = BLACK) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const i = (y * width + x) * 4
      data[i] = r; data[i + 1] = g; data[i + 2] = b
    }
  }
  fill(0, 0, width, 2); fill(0, height - 2, width, 2); fill(0, 0, 2, height); fill(width - 2, 0, 2, height) // 枠線
  for (let x = 20; x < 280; x += 4) fill(x, 45, 2, 1) // 点線
  for (const [x, y, w, h] of marks) fill(x + dx, y, w, h)
  for (const e of extra) fill(...e.box, e.color)
  return { width, height, data }
}

const A: Box[] = [[40, 10, 6, 25], [60, 10, 20, 4], [60, 30, 20, 4]]
const B: Box[] = [[40, 10, 40, 4], [58, 10, 4, 25]]

describe('似ている答案のまとめ', () => {
  it('枠線・点線を除き、同じ形は同じグループ、違う形は別、無答は最後', () => {
    const f = [cell(A), cell(B), cell(A, 30), cell([]), cell(B, 50), cell(A, 10)].map(img => inkFeature(img, 4))
    expect(f[3].blank).toBe(true)
    const { order, group } = similarOrder(f)
    expect(group[0]).toBe(group[2])
    expect(group[0]).toBe(group[5])
    expect(group[1]).toBe(group[4])
    expect(group[0]).not.toBe(group[1])
    expect(order.at(-1)).toBe(3)
    // 同じグループは隣り合う
    const pos = (i: number) => order.indexOf(i)
    expect(Math.max(pos(0), pos(2), pos(5)) - Math.min(pos(0), pos(2), pos(5))).toBe(2)
  })

  it('赤ペンの印と、上の行からのはみ出しは無視する', () => {
    const plain = inkFeature(cell(A), 4)
    const withRed = inkFeature(cell(A, 0, [{ box: [240, 8, 30, 30], color: RED }]), 4)
    const withLeak = inkFeature(cell(A, 0, [{ box: [150, 2, 10, 6], color: BLACK }]), 4)
    expect(distance(plain, withRed)).toBeLessThan(0.05)
    expect(distance(plain, withLeak)).toBeLessThan(0.05)
    // 欄いっぱいに大きく書いて上下の端に触れた字は消さない（無答にしない）
    const tall = inkFeature(cell([[100, 2, 6, 56], [100, 2, 30, 6]]), 4)
    expect(tall.blank).toBe(false)
    // 赤ペンだけの欄は無答
    expect(inkFeature(cell([], 0, [{ box: [240, 8, 30, 30], color: RED }]), 4).blank).toBe(true)
  })
})

describe('oddFirst（ほかと似ていない順）', () => {
  const f = (v: number[]) => ({ blank: false, vec: Float32Array.from(v), aspect: 1 })
  it('平均から遠いものを先頭にし、特に外れているものを印にする。何も書かれていないものは最後', () => {
    const feats: Record<string, ReturnType<typeof f> | { blank: true; vec: Float32Array; aspect: number }> = {
      a: f([1, 0]), b: f([0.99, 0.14]), c: f([0, 1]), d: f([0.98, 0.2]), e: { blank: true, vec: new Float32Array(2), aspect: 0 },
    }
    const r = oddFirst(['a', 'b', 'c', 'd', 'e'], id => feats[id])
    expect(r.order[0]).toBe('c')
    expect(r.order.at(-1)).toBe('e')
    expect([...r.odd]).toEqual(['c'])
  })
  it('2人以下のグループはそのまま', () => {
    expect(oddFirst(['a', 'b'], () => f([1, 0])).order).toEqual(['a', 'b'])
  })
})

describe('faintDark（薄い鉛筆の字も拾う）', () => {
  it('紙の地より少し暗い線を字とみなし、いつもの暗さでは見落とす薄い字も拾う', () => {
    const W = 120, H = 40
    const data = new Uint8ClampedArray(W * H * 4).fill(240)
    // 薄い鉛筆の線（明るさ185）：いつもの暗さ（150）より明るい
    for (let y = 12; y < 28; y++) for (let x = 40; x < 80; x++) if (x % 14 < 5) { const i = (y * W + x) * 4; data[i] = data[i + 1] = data[i + 2] = 185 }
    const img = { width: W, height: H, data }
    expect(inkFeature(img, 4).blank).toBe(true)
    expect(faintDark(img, 4)).toBe(195)
    expect(inkFeature(img, 4, faintDark(img, 4)).blank).toBe(false)
    // 何も書かれていない紙は、薄い字の暗さで調べても空欄
    const blank = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(240) }
    expect(inkFeature(blank, 4, faintDark(blank, 4)).blank).toBe(true)
  })
})

describe('赤ペンの線（先生の印）は字と数えない', () => {
  it('赤い線と、その縁の桃色・灰色の混ざった画素も除く', () => {
    const W = 120, H = 40
    const data = new Uint8ClampedArray(W * H * 4).fill(240)
    const put = (x: number, y: number, r: number, g: number, b: number) => { const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b }
    // 斜めの赤い線（幅3）。両側に、赤と灰色が混ざった縁（明るさ190ほど、赤みが弱い）
    for (let x = 20; x < 100; x++) {
      const y = 8 + Math.floor((x - 20) / 4)
      put(x, y - 2, 205, 185, 185)
      for (let d = -1; d <= 1; d++) put(x, y + d, 220, 40, 50)
      put(x, y + 2, 205, 185, 185)
    }
    const img = { width: W, height: H, data }
    expect(inkAmount(img, 4, faintDark(img, 4))).toBe(0)
  })
})
