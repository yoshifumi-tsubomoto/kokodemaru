// スキャンした正答例（赤い字で正答が印刷されたもの）から、1文字の記号の正答を端末の中で読む。
// 赤い字だけを黒にして（印刷の黒い字や罫線は消す）、記号問題の読み取りと同じ小さなネットで読む
import { glyphFeature, readGlyph, type GlyphModel, type Reading } from './glyph'
import type { RgbaLike } from './similarity'

/**
 * 正答として読む記号。丸数字は、数字の答え（「2」など）と取り違えるので読まない。
 * 英字の小文字は、大文字と形の違うものだけ（c・o・s などは大文字として読む）
 */
export const KEY_SYMBOLS = [...'アイウエオカキク', ...'ABCDEFGH', ...'abdefgh']

/** 赤い所だけを黒、ほかを白にした画像 */
export function redOnly(img: RgbaLike): RgbaLike {
  const out = new Uint8ClampedArray(img.width * img.height * 4)
  for (let i = 0; i < img.width * img.height; i++) {
    const r = img.data[i * 4], g = img.data[i * 4 + 1], b = img.data[i * 4 + 2]
    const v = r > 120 && r - Math.max(g, b) > 50 ? 0 : 255
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v
    out[i * 4 + 3] = 255
  }
  return { width: img.width, height: img.height, data: out }
}

/**
 * 欄のふち（inset）より内側の赤の、ひとかたまりごとの範囲を調べ、小さな点（minArea 画素未満）は白にする。
 * となりの欄の注意書きの端や、にじみを字に数えないため。残った赤の範囲を返す（なければ null）
 */
function cleanRed(img: RgbaLike, inset: number, minArea: number): { img: RgbaLike; w: number; h: number } | null {
  const { width: W, height: H } = img
  const data = new Uint8ClampedArray(img.data)
  const seen = new Uint8Array(W * H)
  const isRed = (i: number) => data[i * 4] === 0
  let x0 = W, x1 = -1, y0 = H, y1 = -1
  for (let p = 0; p < W * H; p++) {
    if (seen[p] || !isRed(p)) continue
    // ひとかたまり（上下左右でつながった赤）を集める
    const stack = [p], comp: number[] = []
    seen[p] = 1
    while (stack.length) {
      const q = stack.pop()!
      comp.push(q)
      const x = q % W, y = (q - x) / W
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const n = ny * W + nx
        if (!seen[n] && isRed(n)) { seen[n] = 1; stack.push(n) }
      }
    }
    const inside = comp.some(q => { const x = q % W, y = (q - x) / W; return x >= inset && y >= inset && x < W - inset && y < H - inset })
    if (comp.length < minArea || !inside) {
      for (const q of comp) data[q * 4] = data[q * 4 + 1] = data[q * 4 + 2] = 255
      continue
    }
    for (const q of comp) {
      const x = q % W, y = (q - x) / W
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? null : { img: { width: W, height: H, data }, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/**
 * 解答欄の切り抜き（正答例）から、1文字の記号の正答を読む。読めない（字がない・2文字以上・図・自信がない）ときは null。
 * scale：画素 ÷ ポイント。inset：切り抜きの周りの、見ない幅（画素）
 */
export function readKeySymbol(m: GlyphModel, crop: RgbaLike, scale: number, inset: number): Reading | null {
  const red = cleanRed(redOnly(crop), inset, Math.round(4 * scale * scale))
  // 1文字の大きさ（約20ポイントまで）を超える赤は、図やグラフ、長い答え
  if (!red || red.w > 20 * scale || red.h > 20 * scale) return null
  const g = glyphFeature(red.img, inset)
  if (g.blank || g.wide) return null
  const r = readGlyph(m, g, KEY_SYMBOLS)
  return r.level === 'high' ? r : null
}
