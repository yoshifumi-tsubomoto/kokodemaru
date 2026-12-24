// 正答例の上で、解答欄・組・番・氏名・点数の枠を選んで動かす／大きさを変える／描き直す
import { useEffect, useRef, useState } from 'react'
import { FIELD_LABELS, type FieldKey, type Rect, type Template } from '../core/types'
import { sameTarget, type Target } from './target'


/** どの辺・角をつかんだか（x: -1=左 0=動かさない 1=右、y も同様）。両方0なら全体の移動 */
interface Grip { dx: -1 | 0 | 1; dy: -1 | 0 | 1 }

const GRIPS: Grip[] = [
  { dx: -1, dy: -1 }, { dx: 0, dy: -1 }, { dx: 1, dy: -1 }, { dx: 1, dy: 0 },
  { dx: 1, dy: 1 }, { dx: 0, dy: 1 }, { dx: -1, dy: 1 }, { dx: -1, dy: 0 },
]
const MIN = 4 // 枠の最小の大きさ（ポイント）

function resize(r: Rect, g: Grip, mx: number, my: number): Rect {
  if (g.dx === 0 && g.dy === 0) return { ...r, x: r.x + mx, y: r.y + my }
  let { x, y, w, h } = r
  if (g.dx < 0) { const nx = Math.min(x + mx, x + w - MIN); w += x - nx; x = nx }
  if (g.dx > 0) w = Math.max(MIN, w + mx)
  if (g.dy < 0) { const ny = Math.min(y + my, y + h - MIN); h += y - ny; y = ny }
  if (g.dy > 0) h = Math.max(MIN, h + my)
  return { x, y, w, h }
}

interface Props {
  template: Template
  image: string | undefined
  selected: Target | null
  onSelect: (t: Target | null) => void
  /** 枠を描くモード（描き直す対象、または 'new' で設問の追加） */
  drawing: Target | 'new' | null
  onDrawn: (rect: Rect) => void
  onChange: (t: Target, rect: Rect) => void
}

export default function SheetEditor({ template, image, selected, onSelect, drawing, onDrawn, onChange }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  // ドラッグ中の枠（離したときに確定する。動かしている間に何度も保存しないように）
  const [draft, setDraft] = useState<{ target: Target | 'new'; rect: Rect } | null>(null)
  const drag = useRef<{ target: Target | 'new'; start: { x: number; y: number }; orig: Rect; grip: Grip } | null>(null)

  const toPt = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
    return { x: p.x, y: p.y }
  }
  const ptPerPx = () => template.pageWidth / (svgRef.current?.clientWidth || template.pageWidth)

  const draftRef = useRef<{ target: Target | 'new'; rect: Rect } | null>(null)
  const updateDraft = (v: typeof draftRef.current) => { draftRef.current = v; setDraft(v) }

  useEffect(() => {
    function move(e: PointerEvent) {
      const d = drag.current
      if (!d) return
      const p = toPt(e)
      updateDraft({ target: d.target, rect: resize(d.orig, d.grip, p.x - d.start.x, p.y - d.start.y) })
    }
    function up() {
      const cur = draftRef.current
      drag.current = null
      updateDraft(null)
      if (!cur) return
      if (cur.target === 'new' || drawingRef.current) {
        if (cur.rect.w >= MIN && cur.rect.h >= MIN) onDrawnRef.current(cur.rect)
      } else {
        onChangeRef.current(cur.target, cur.rect)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // イベントの中から最新の関数・状態を使うため
  const onDrawnRef = useRef(onDrawn), onChangeRef = useRef(onChange), drawingRef = useRef(drawing)
  useEffect(() => { onDrawnRef.current = onDrawn; onChangeRef.current = onChange; drawingRef.current = drawing })

  function startDrag(e: React.PointerEvent, target: Target, rect: Rect, grip: Grip) {
    if (drawing) return
    e.stopPropagation()
    e.preventDefault()
    onSelect(target)
    drag.current = { target, start: toPt(e), orig: rect, grip }
  }

  function startDraw(e: React.PointerEvent) {
    if (!drawing) { onSelect(null); return }
    e.preventDefault()
    const p = toPt(e)
    const target = drawing === 'new' ? 'new' : drawing
    drag.current = { target, start: p, orig: { x: p.x, y: p.y, w: 0, h: 0 }, grip: { dx: 1, dy: 1 } }
    updateDraft({ target, rect: { x: p.x, y: p.y, w: 0, h: 0 } })
  }

  const rectOf = (t: Target, r: Rect) => (draft && draft.target !== 'new' && sameTarget(draft.target, t) ? draft.rect : r)
  const hs = 7 * ptPerPx() // つまみの大きさ（画面上で約7画素）

  const box = (t: Target, r0: Rect, label: string, cls: string) => {
    const r = rectOf(t, r0)
    const sel = sameTarget(selected, t)
    return (
      <g key={t.kind === 'q' ? `q${t.no}` : `f${t.key}`} className={`cell ${cls} ${sel ? 'selected' : ''}`}>
        <rect x={r.x} y={r.y} width={r.w} height={r.h} onPointerDown={e => startDrag(e, t, r, { dx: 0, dy: 0 })} />
        <text x={r.x + 2} y={r.y + 8}>{label}</text>
        {sel && !drawing && GRIPS.map(g => (
          <rect key={`${g.dx},${g.dy}`} className="grip"
            x={r.x + (g.dx + 1) / 2 * r.w - hs / 2} y={r.y + (g.dy + 1) / 2 * r.h - hs / 2} width={hs} height={hs}
            style={{ cursor: `${g.dy < 0 ? 'n' : g.dy > 0 ? 's' : ''}${g.dx < 0 ? 'w' : g.dx > 0 ? 'e' : ''}-resize` }}
            onPointerDown={e => startDrag(e, t, r, g)} />
        ))}
      </g>
    )
  }

  return (
    <div className={`sheet ${drawing ? 'drawing' : ''}`}>
      <img src={image} alt="正答例" draggable={false} />
      <svg ref={svgRef} viewBox={`0 0 ${template.pageWidth} ${template.pageHeight}`} onPointerDown={startDraw}>
        <polygon className="frame" points={template.frame.map(p => `${p.x},${p.y}`).join(' ')} />
        {template.questions.map(q => box({ kind: 'q', no: q.no }, q.answerRect, String(q.no), q.kind))}
        {(Object.keys(FIELD_LABELS) as FieldKey[]).map(k => {
          const r = template.fields?.[k]
          return r ? box({ kind: 'f', key: k }, r, FIELD_LABELS[k], 'field') : null
        })}
        {draft && (draft.target === 'new' || drawing) && (
          <rect className="draft" x={draft.rect.x} y={draft.rect.y} width={draft.rect.w} height={draft.rect.h} />
        )}
      </svg>
    </div>
  )
}
