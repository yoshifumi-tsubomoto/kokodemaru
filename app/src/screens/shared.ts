// 採点画面（問題別・生徒別）で共通に使うもの
import type { CSSProperties } from 'react'
import { CROP_MARGIN, type Question, type Rect, type Template } from '../core/types'
import type { Sheet, Student } from '../state/project'
import { imageKey, imageUrl } from '../store/images'

/** 名簿の順（学年・組・番）に並べる。未割り当ての答案は最後 */
export function sortByStudent(sheets: Sheet[], studentById: Map<string, Student>): Sheet[] {
  const key = (s: Sheet) => {
    const st = s.studentId ? studentById.get(s.studentId) : undefined
    return st ? [0, (Number(st.grade) || 0) * 1000 + (Number(st.cls) || 0), st.cls, st.num] as const : [1, 0, '', s.page] as const
  }
  return [...sheets].sort((a, b) => {
    const ka = key(a), kb = key(b)
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2].localeCompare(kb[2]) || ka[3] - kb[3]
  })
}

/** 解答欄の切り抜きが写している範囲（答案の座標）。解答欄に余白を足し、用紙の外は切る */
export function cropRegion(t: Template, r: Rect): Rect {
  const x = Math.max(0, r.x - CROP_MARGIN), y = Math.max(0, r.y - CROP_MARGIN)
  return { x, y, w: Math.min(t.pageWidth - x, r.w + CROP_MARGIN * 2), h: Math.min(t.pageHeight - y, r.h + CROP_MARGIN * 2) }
}

/** 正答例の画像から、答案の切り抜きと同じ範囲を背景として表示する */
export function keyCropStyle(t: Template, q: Question): CSSProperties {
  const { x, y, w, h } = cropRegion(t, q.answerRect)
  const pos = (start: number, size: number, page: number) => (page - size > 0 ? (start / (page - size)) * 100 : 0)
  // 手書きの見本は、正答例と同じ位置にそろえてあるので、同じ切り抜きで出せる
  const hand = t.handKey && q.useHandKey ? imageUrl(imageKey.handKey) : undefined
  return {
    aspectRatio: `${w} / ${h}`,
    backgroundImage: `url(${hand ?? imageUrl(imageKey.template)})`,
    backgroundSize: `${(t.pageWidth / w) * 100}% auto`,
    backgroundPosition: `${pos(x, w, t.pageWidth)}% ${pos(y, h, t.pageHeight)}%`,
    backgroundRepeat: 'no-repeat',
  }
}

/** 解答欄の周りの広さ（ポイント）：欄外に書いた字も見えるように。1段目・2段目 */
const WIDE = { 1: { x: 40, y: 14 }, 2: { x: 120, y: 40 } } as const
export type WideLevel = keyof typeof WIDE

/** 解答欄より広い範囲（答案の座標）。用紙の外は切る */
export function wideRegion(t: Template, r: Rect, level: WideLevel = 1): Rect {
  const m = WIDE[level]
  const x = Math.max(0, r.x - m.x), y = Math.max(0, r.y - m.y)
  return { x, y, w: Math.min(t.pageWidth - x, r.w + m.x * 2), h: Math.min(t.pageHeight - y, r.h + m.y * 2) }
}

/** 広く表示した範囲の中での、解答欄の位置（%）。解答欄に枠を重ねるのに使う */
export function answerFrameStyle(t: Template, r: Rect, level: WideLevel): CSSProperties {
  const g = wideRegion(t, r, level)
  return { left: `${((r.x - g.x) / g.w) * 100}%`, top: `${((r.y - g.y) / g.h) * 100}%`, width: `${(r.w / g.w) * 100}%`, height: `${(r.h / g.h) * 100}%` }
}

/** 位置補正した答案のページ画像から、解答欄の周りも含めて背景として表示する */
export function wideCropStyle(t: Template, r: Rect, sheetId: string, level: WideLevel = 1): CSSProperties {
  const { x, y, w, h } = wideRegion(t, r, level)
  const pos = (start: number, size: number, page: number) => (page - size > 0 ? (start / (page - size)) * 100 : 0)
  return {
    aspectRatio: `${w} / ${h}`,
    backgroundImage: `url(${imageUrl(imageKey.page(sheetId))})`,
    backgroundSize: `${(t.pageWidth / w) * 100}% auto`,
    backgroundPosition: `${pos(x, w, t.pageWidth)}% ${pos(y, h, t.pageHeight)}%`,
    backgroundRepeat: 'no-repeat',
  }
}
