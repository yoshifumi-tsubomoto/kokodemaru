// 白紙の解答用紙と比べて、答案の解答欄から生徒が書いた字だけを取り出す（すべて端末の中で計算する）。
// 印刷の線・小問の記号・単位などを消してから AI に渡すと、印刷の字を答えと読む誤りや、
// 「印刷の字は読まない」という指示のせいで最初の字を落とす誤りが減る。
// 解答欄をはみ出して書いた字は、欄の中の字とつながっていれば切り抜きを広げて入れる（頭の字が切れないように）
import type { Pixels } from './printed'
import type { Rect } from './types'

const S = 150 / 72 // 答案のページ・白紙の画像は 150dpi（1ポイント＝S画素）
/** これより暗い画素を、字や線とみなす */
const DARK = 200
/** 白紙の線をこの画素数だけ太らせて消す（答案の位置補正の小さなずれの分） */
const NEAR = 2
/** 字の画をつなげて見る幅（画素）。白紙の線を消した所で途切れた画を、ひとつの字として扱う */
const BRIDGE = 4
/** 欄の外を調べる幅（ポイント）。はみ出した字を探す範囲 */
const EXT_X = 14, EXT_Y = 6

export interface Cleaned {
  /** 生徒の字だけを残した画像 */
  pixels: Pixels
  /** その画像が写している範囲（答案の座標。ポイント） */
  rect: Rect
  /** 欄をはみ出した字があり、切り抜きを広げた */
  extended: boolean
}

const lum = (p: Pixels, i: number) => (p.data[i * 4] + p.data[i * 4 + 1] + p.data[i * 4 + 2]) / 3

/** 横・縦の2回に分けて、r 画素の範囲に true があれば true にする */
function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    let last = -Infinity
    for (let x = 0; x < w; x++) { if (mask[y * w + x]) last = x; if (x - last <= r) tmp[y * w + x] = 1 }
    last = Infinity
    for (let x = w - 1; x >= 0; x--) { if (mask[y * w + x]) last = x; if (last - x <= r) tmp[y * w + x] = 1 }
  }
  for (let x = 0; x < w; x++) {
    let last = -Infinity
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) last = y; if (y - last <= r) out[y * w + x] = 1 }
    last = Infinity
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) last = y; if (last - y <= r) out[y * w + x] = 1 }
  }
  return out
}

/** 欄の外も含めて調べる範囲（答案の座標。ポイント） */
export function searchRect(crop: Rect, pageWidth: number, pageHeight: number): Rect {
  const x = Math.max(0, crop.x - EXT_X), y = Math.max(0, crop.y - EXT_Y)
  return { x, y, w: Math.min(pageWidth, crop.x + crop.w + EXT_X) - x, h: Math.min(pageHeight, crop.y + crop.h + EXT_Y) - y }
}

/**
 * area：答案のページの、search の範囲の画像。blank：白紙の解答用紙のページ全体の画像。
 * crop：ふだんの切り抜きの範囲、answerRect：解答欄（どちらも答案の座標）
 */
export function cleanByBlank(area: Pixels, search: Rect, blank: Pixels, crop: Rect, answerRect: Rect): Cleaned {
  const w = area.width, h = area.height
  const ox = Math.round(search.x * S), oy = Math.round(search.y * S)
  // 白紙で線のある所（太らせる）
  const printed = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const by = y + oy
    if (by < 0 || by >= blank.height) continue
    for (let x = 0; x < w; x++) {
      const bx = x + ox
      if (bx >= 0 && bx < blank.width && lum(blank, by * blank.width + bx) < DARK) printed[y * w + x] = 1
    }
  }
  const printedNear = dilate(printed, w, h, NEAR)
  // 生徒の字：答案で暗く、白紙では線のない所
  const ink = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) if (!printedNear[i] && lum(area, i) < DARK) ink[i] = 1

  // 画をつなげた字のかたまりのうち、解答欄の中に字のあるものだけを残す（となりの欄の字は残さない）
  const joined = dilate(ink, w, h, BRIDGE)
  const label = new Int32Array(w * h).fill(-1)
  const inside = (x: number, y: number) => {
    const px = (x + ox) / S, py = (y + oy) / S
    return px >= answerRect.x && px < answerRect.x + answerRect.w && py >= answerRect.y && py < answerRect.y + answerRect.h
  }
  const keep: boolean[] = []
  const stack: number[] = []
  for (let start = 0; start < w * h; start++) {
    if (!joined[start] || label[start] >= 0) continue
    const id = keep.length
    let hasInside = false
    label[start] = id
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w, y = (i - x) / w
      if (ink[i] && !hasInside && inside(x, y)) hasInside = true
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (joined[j] && label[j] < 0) { label[j] = id; stack.push(j) }
      }
    }
    keep.push(hasInside)
  }

  // 残す字の範囲：ふだんの切り抜きに、はみ出した字の分を足す
  let x0 = Math.round(crop.x * S) - ox, y0 = Math.round(crop.y * S) - oy
  let x1 = x0 + Math.round(crop.w * S), y1 = y0 + Math.round(crop.h * S)
  const base = { x0, y0, x1, y1 }
  for (let i = 0; i < w * h; i++) {
    if (!ink[i] || !keep[label[i]]) continue
    const x = i % w, y = (i - x) / w
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x + 1 > x1) x1 = x + 1
    if (y + 1 > y1) y1 = y + 1
  }
  const pad = 2
  if (x0 < base.x0) x0 = Math.max(0, x0 - pad)
  if (y0 < base.y0) y0 = Math.max(0, y0 - pad)
  if (x1 > base.x1) x1 = Math.min(w, x1 + pad)
  if (y1 > base.y1) y1 = Math.min(h, y1 + pad)
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w, x1); y1 = Math.min(h, y1)

  const ow = Math.max(1, x1 - x0), oh = Math.max(1, y1 - y0)
  const data = new Uint8ClampedArray(ow * oh * 4).fill(255)
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const i = (y + y0) * w + (x + x0)
    if (!ink[i] || !keep[label[i]]) continue
    const o = (y * ow + x) * 4
    data[o] = area.data[i * 4]; data[o + 1] = area.data[i * 4 + 1]; data[o + 2] = area.data[i * 4 + 2]
  }
  return {
    pixels: { width: ow, height: oh, data },
    rect: { x: (x0 + ox) / S, y: (y0 + oy) / S, w: ow / S, h: oh / S },
    extended: x0 < base.x0 || y0 < base.y0 || x1 > base.x1 || y1 > base.y1,
  }
}

/**
 * 白紙と正答例の線の位置が合っているか（白紙で暗い画素のうち、正答例の同じ所の近くも暗い割合。0〜1）。
 * 別の版の解答用紙を選んだときや、正答例で行の高さが変わったときは低くなる
 */
export function blankMatch(key: Pixels, blank: Pixels): number {
  if (Math.abs(key.width - blank.width) > 2 || Math.abs(key.height - blank.height) > 2) return 0
  const w = key.width, h = key.height
  const keyDark = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) if (lum(key, i) < DARK) keyDark[i] = 1
  const near = dilate(keyDark, w, h, NEAR)
  let dark = 0, hit = 0
  for (let y = 0; y < Math.min(h, blank.height); y += 2) for (let x = 0; x < Math.min(w, blank.width); x += 2) {
    if (lum(blank, y * blank.width + x) >= DARK) continue
    dark++
    if (near[y * w + x]) hit++
  }
  return dark ? hit / dark : 0
}
