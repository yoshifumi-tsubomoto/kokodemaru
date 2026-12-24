// AI に送る解答欄の切り抜きから、組・番・氏名・点数の欄と重なる部分を白く消す（名前などが写り込まないように）
import { CROP_MARGIN, type FieldKey, type Rect, type Template } from './types'

const FIELDS: FieldKey[] = ['cls', 'num', 'name', 'score']

/** 切り抜きの範囲（解答欄に余白を足したもの。答案の座標） */
function cropOf(t: Template, r: Rect): Rect {
  const x = Math.max(0, r.x - CROP_MARGIN), y = Math.max(0, r.y - CROP_MARGIN)
  return { x, y, w: Math.min(t.pageWidth - x, r.w + CROP_MARGIN * 2), h: Math.min(t.pageHeight - y, r.h + CROP_MARGIN * 2) }
}

/**
 * 切り抜きの中で、組・番・氏名・点数の欄と重なる範囲（切り抜きの左上からの位置。ポイント）。
 * 欄の周りに少し広げて消す（位置補正の小さなずれでも、字の端が残らないように）
 */
export function fieldMasks(t: Template, answerRect: Rect, pad = 3): Rect[] {
  return fieldMasksIn(t, cropOf(t, answerRect), pad)
}

/** 答案の範囲 c（ポイント）の中で、組・番・氏名・点数の欄と重なる範囲（c の左上からの位置。ポイント） */
export function fieldMasksIn(t: Template, c: Rect, pad = 3): Rect[] {
  const out: Rect[] = []
  for (const k of FIELDS) {
    const f = t.fields?.[k]
    if (!f) continue
    const x0 = Math.max(c.x, f.x - pad), y0 = Math.max(c.y, f.y - pad)
    const x1 = Math.min(c.x + c.w, f.x + f.w + pad), y1 = Math.min(c.y + c.h, f.y + f.h + pad)
    if (x1 > x0 && y1 > y0) out.push({ x: x0 - c.x, y: y0 - c.y, w: x1 - x0, h: y1 - y0 })
  }
  return out
}

/** 氏名の欄の位置が分かっているか（分からなければ、写り込みを消せない） */
export function knowsNameField(t: Template): boolean {
  return !!t.fields?.name
}
