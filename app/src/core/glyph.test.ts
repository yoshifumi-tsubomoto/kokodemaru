import { describe, expect, it } from 'vitest'
import { decodeModel, encodeModel, forward, GLYPH_DIM, glyphFeature, readGlyph, unitHidden, type GlyphModel } from './glyph'

/** 白い欄に、黒い長方形（字のかわり）を描いた画像 */
function box(W: number, H: number, rects: [number, number, number, number][]) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255)
  for (const [x0, y0, w, h] of rects) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const i = (y * W + x) * 4
    data[i] = data[i + 1] = data[i + 2] = 0
  }
  return { width: W, height: H, data }
}

/** 3文字だけを見分ける小さなネット（重みは決めうち） */
function tinyModel(): GlyphModel {
  const hidden = 3, classes = ['ア', 'イ', 'ウ']
  const w1 = new Float32Array(hidden * GLYPH_DIM)
  for (let j = 0; j < hidden; j++) w1[j * GLYPH_DIM + j] = 1
  const w2 = new Float32Array(classes.length * hidden)
  for (let c = 0; c < 3; c++) w2[c * hidden + c] = 10
  return {
    classes, hidden, mean: new Float32Array(GLYPH_DIM), std: new Float32Array(GLYPH_DIM).fill(1),
    w1, b1: new Float32Array(hidden), w2, b2: new Float32Array(3),
  }
}

describe('記号の読み取り', () => {
  it('何も書かれていない欄は無答、字があれば特徴を取り出す', () => {
    expect(glyphFeature(box(120, 60, []), 4).blank).toBe(true)
    const g = glyphFeature(box(120, 60, [[40, 15, 6, 30], [30, 25, 26, 5]]), 4)
    expect(g.blank).toBe(false)
    expect(g.vec).toHaveLength(GLYPH_DIM)
    expect(readGlyph(tinyModel(), { blank: true, wide: false, vec: g.vec }, ['ア', 'イ']).label).toBe('')
  })

  it('薄い鉛筆の字（灰色）も、無答にしない', () => {
    const faint = box(120, 60, [[40, 15, 6, 30], [30, 25, 26, 5]])
    for (let i = 0; i < faint.data.length; i += 4) if (faint.data[i] === 0) faint.data[i] = faint.data[i + 1] = faint.data[i + 2] = 175
    expect(glyphFeature(faint, 4).blank).toBe(false)
    expect(glyphFeature(box(120, 60, []), 4).blank).toBe(true)
  })

  it('横に長すぎる字（2文字以上）は自信「低」にする', () => {
    const g = glyphFeature(box(300, 60, [[20, 20, 200, 6], [20, 20, 6, 20], [214, 20, 6, 20]]), 4)
    expect(g.wide).toBe(true)
  })

  it('選択肢の中からだけ選び、保存しても読み取りは変わらない', () => {
    const m = tinyModel()
    const vec = new Float32Array(GLYPH_DIM)
    vec[2] = 1 // いちばん「ウ」らしい
    const g = { blank: false, wide: false, vec }
    expect(readGlyph(m, g, ['ア', 'イ', 'ウ']).label).toBe('ウ')
    expect(readGlyph(m, g, ['ア', 'イ']).label).not.toBe('ウ')
    const m2 = decodeModel(JSON.parse(JSON.stringify(encodeModel(m))))
    expect(readGlyph(m2, g, ['ア', 'イ', 'ウ']).label).toBe('ウ')
  })

  it('先生が採点した見本によく似た字は、その文字に読む', () => {
    const m = tinyModel()
    const vec = new Float32Array(GLYPH_DIM)
    vec[0] = 0.5; vec[1] = 0.6 // 少しだけ「イ」寄り
    const g = { blank: false, wide: false, vec }
    expect(readGlyph(m, g, ['ア', 'イ']).label).toBe('イ')
    const h = unitHidden(forward(m, vec).h)
    expect(readGlyph(m, g, ['ア', 'イ'], [{ label: 'ア', h }]).label).toBe('ア')
  })
})
