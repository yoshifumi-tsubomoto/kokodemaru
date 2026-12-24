import { describe, expect, it } from 'vitest'
import { erasePrinted } from './printed'

/** 白い画像（RGBA） */
const white = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) })
const setDark = (img: ReturnType<typeof white>, x: number, y: number) => { const i = (y * img.width + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 0 }
const isDark = (img: ReturnType<typeof white>, x: number, y: number) => img.data[(y * img.width + x) * 4] < 128

describe('erasePrinted', () => {
  it('記号の範囲の中で、正答例に印刷の線がある画素だけを白くする（重ねて書いた手書きは残す）', () => {
    const S = 150 / 72
    const page = white(200, 100), crop = white(100, 50)
    const region = { x: 10, y: 10, w: 100 / S, h: 50 / S } // 切り抜きはページの (21,21) 画素から
    const ox = Math.round(10 * S), oy = Math.round(10 * S)
    // 印刷の記号：ページの (ox+10, oy+10) の1画素。答案でも同じ所が黒い
    setDark(page, ox + 10, oy + 10)
    setDark(crop, 10, 10)
    // 記号の範囲の中だが、印刷の線から離れた手書き
    setDark(crop, 20, 10)
    // 記号の範囲の外の手書き
    setDark(crop, 60, 30)
    erasePrinted(crop, page, region, [{ x: 10 + 8 / S, y: 10 + 8 / S, w: 16 / S, h: 6 / S, text: 'B' }])
    expect(isDark(crop, 10, 10)).toBe(false)
    expect(isDark(crop, 20, 10)).toBe(true)
    expect(isDark(crop, 60, 30)).toBe(true)
  })
})
