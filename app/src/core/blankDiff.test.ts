import { describe, expect, it } from 'vitest'
import { blankMatch, cleanByBlank, searchRect } from './blankDiff'
import type { Pixels } from './printed'

const S = 150 / 72
const W = 300, H = 120 // ページ全体（画素）
const page = (): Pixels => ({ width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) })
const ink = (p: Pixels, x0: number, y0: number, x1: number, y1: number) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * p.width + x) * 4; p.data[i] = p.data[i + 1] = p.data[i + 2] = 20 }
}
const darkCount = (p: Pixels) => { let n = 0; for (let i = 0; i < p.width * p.height; i++) if (p.data[i * 4] < 200) n++; return n }
const sub = (p: Pixels, r: { x: number; y: number; w: number; h: number }): Pixels => {
  const x0 = Math.round(r.x * S), y0 = Math.round(r.y * S), w = Math.round(r.w * S), h = Math.round(r.h * S)
  const out: Pixels = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) out.data[(y * w + x) * 4 + c] = p.data[((y + y0) * p.width + x + x0) * 4 + c]
  return out
}

// 解答欄：x 40〜100pt、y 10〜40pt（画素では x 83〜208、y 21〜83）
const answerRect = { x: 40, y: 10, w: 60, h: 30 }
const crop = { x: 37, y: 7, w: 66, h: 36 }
function blankSheet() {
  const b = page()
  // 解答欄の枠と、欄の中に印刷された小問の記号
  ink(b, 83, 21, 208, 22); ink(b, 83, 82, 208, 83); ink(b, 83, 21, 84, 83); ink(b, 207, 21, 208, 83)
  ink(b, 88, 30, 94, 40)
  return b
}

describe('白紙と比べて生徒の字だけを取り出す', () => {
  it('印刷の枠と記号を消し、欄の中の字を残す', () => {
    const blank = blankSheet()
    const sheet = blankSheet()
    ink(sheet, 120, 40, 124, 70) // 生徒の字
    const search = searchRect(crop, W / S, H / S)
    const r = cleanByBlank(sub(sheet, search), search, blank, crop, answerRect)
    expect(r.extended).toBe(false)
    expect(darkCount(r.pixels)).toBe(4 * 30)
  })

  it('欄の左にはみ出した字は、欄の中の字とつながっていれば切り抜きを広げて残す', () => {
    const blank = blankSheet()
    const sheet = blankSheet()
    ink(sheet, 60, 50, 100, 53) // 枠をまたいで左へはみ出した画（枠の所で途切れて見える）
    const search = searchRect(crop, W / S, H / S)
    const r = cleanByBlank(sub(sheet, search), search, blank, crop, answerRect)
    expect(r.extended).toBe(true)
    expect(r.rect.x).toBeLessThan(crop.x)
    expect(r.rect.x * S).toBeLessThanOrEqual(60)
  })

  it('欄の外にある、欄の中の字とつながらない字（となりの欄の答え）は残さない', () => {
    const blank = blankSheet()
    const sheet = blankSheet()
    ink(sheet, 120, 40, 124, 70)
    ink(sheet, 62, 40, 66, 70) // 欄の外の、離れた字
    const search = searchRect(crop, W / S, H / S)
    const r = cleanByBlank(sub(sheet, search), search, blank, crop, answerRect)
    expect(r.extended).toBe(false)
    expect(darkCount(r.pixels)).toBe(4 * 30)
  })

  it('白紙と正答例の線が合っているか', () => {
    const blank = blankSheet()
    const key = blankSheet()
    ink(key, 120, 40, 160, 50) // 正答例の答え（白紙にはない）
    expect(blankMatch(key, blank)).toBeGreaterThan(0.95)
    const shifted = page()
    ink(shifted, 83, 61, 208, 62); ink(shifted, 140, 21, 141, 83)
    expect(blankMatch(shifted, blank)).toBeLessThan(0.5)
  })
})
