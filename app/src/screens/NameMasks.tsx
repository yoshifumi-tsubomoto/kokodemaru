// 実名を隠して採点するとき、答案の画像に写った組・番・氏名の欄を白く覆う
import type { FieldKey, Rect, Template } from '../core/types'

const FIELDS: FieldKey[] = ['cls', 'num', 'name']

/** region（表示している範囲。答案の座標）の中で、組・番・氏名の欄と重なる所を白い四角で覆う */
export default function NameMasks({ t, region, pad = 3 }: { t: Template; region: Rect; pad?: number }) {
  const boxes: Rect[] = []
  for (const k of FIELDS) {
    const f = t.fields?.[k]
    if (!f) continue
    const x0 = Math.max(region.x, f.x - pad), y0 = Math.max(region.y, f.y - pad)
    const x1 = Math.min(region.x + region.w, f.x + f.w + pad), y1 = Math.min(region.y + region.h, f.y + f.h + pad)
    if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
  }
  return (
    <>
      {boxes.map((b, i) => (
        <div key={i} className="namemask" style={{
          left: `${((b.x - region.x) / region.w) * 100}%`, top: `${((b.y - region.y) / region.h) * 100}%`,
          width: `${(b.w / region.w) * 100}%`, height: `${(b.h / region.h) * 100}%`,
        }} />
      ))}
    </>
  )
}
