// 解答欄に印刷された記号（小問の「B」「②」など）を、答案の切り抜きから消す（すべて端末の中で計算する）。
// AI に渡す画像で記号を答えと間違えないように、また「字が書いてあるか」を調べるときに記号を数えないように使う
import type { PrintedText, Rect } from './types'

const S = 150 / 72 // 切り抜き・正答例の画像は 150dpi（1ポイント＝S画素）
/** 記号を消す範囲を、周りへ広げる幅（ポイント） */
const MASK_PAD = 1.5
/** 正答例の画像で、この画素数の範囲に印刷の線があれば消す（答案の位置補正のずれの分） */
const NEAR = 3
/** これより暗い画素を、印刷の線とみなす */
const DARK = 200

export interface Pixels { width: number; height: number; data: Uint8ClampedArray }

/** 消す画素の横の並び（切り抜きの画素の座標。高さは1画素） */
export interface Run { x: number; y: number; w: number }

/**
 * 切り抜きの中で消す画素：記号の範囲の中で、正答例の画像に印刷の線がある画素とそのすぐ近く。
 * 四角く塗りつぶすと、記号に重ねて書いた手書きまで消えてしまうため、印刷の線のある所だけにする。
 * page：正答例のページ全体の画像、region：切り抜きが写している範囲、width・height：切り抜きの大きさ（画素）
 */
export function printedRuns(page: Pixels, region: Rect, printed: PrintedText[], width: number, height: number): Run[] {
  const ox = Math.round(region.x * S), oy = Math.round(region.y * S)
  const darkAt = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= page.width || y >= page.height) return false
    const i = (y * page.width + x) * 4
    return (page.data[i] + page.data[i + 1] + page.data[i + 2]) / 3 < DARK
  }
  const runs: Run[] = []
  for (const t of printed) {
    const x0 = Math.max(0, Math.floor((t.x - MASK_PAD) * S) - ox), x1 = Math.min(width, Math.ceil((t.x + t.w + MASK_PAD) * S) - ox)
    const y0 = Math.max(0, Math.floor((t.y - MASK_PAD) * S) - oy), y1 = Math.min(height, Math.ceil((t.y + t.h + MASK_PAD) * S) - oy)
    for (let y = y0; y < y1; y++) {
      let start = -1
      for (let x = x0; x <= x1; x++) {
        let near = false
        if (x < x1) for (let dy = -NEAR; dy <= NEAR && !near; dy++) for (let dx = -NEAR; dx <= NEAR && !near; dx++) near = darkAt(x + ox + dx, y + oy + dy)
        if (near && start < 0) start = x
        if (!near && start >= 0) { runs.push({ x: start, y, w: x - start }); start = -1 }
      }
    }
  }
  return runs
}

/** 切り抜きの画像から、印刷の記号を消す（画像そのものを書きかえる） */
export function erasePrinted(crop: Pixels, page: Pixels, region: Rect, printed: PrintedText[]): void {
  for (const r of printedRuns(page, region, printed, crop.width, crop.height)) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const i = (r.y * crop.width + x) * 4
      crop.data[i] = crop.data[i + 1] = crop.data[i + 2] = 255
    }
  }
}
