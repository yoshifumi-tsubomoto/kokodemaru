// 答案の画像の上に重ねる、書き込み（コメント・波線）の層
// 選択：書き込みをクリックで選ぶ・ドラッグで動かす・ダブルクリックで文を直す
// コメント：クリックした位置に文字を置く（コメント集から選んだ文があれば、それを置く）
// 波線・二重線・矢印：ドラッグした区間に線を引く（矢印は、ドラッグを始めた所が根元、離した所が先）
// 手書き：ドラッグしたとおりに線を描く
// スタンプ：クリックした答案に、登録した書き込みのまとまりを置く（Shift を押すと、クリックした所に左上を合わせる）
// 選択で Shift を押しながらクリックすると、書き込みをいくつも選べる（スタンプにする・まとめて消す）
// 生徒別の画面では答案全体に、問題別の画面では解答欄の切り抜きに重ねる（そのときは解答欄の中だけに置ける）
import { useEffect, useRef, useState } from 'react'
import { LINE_LABELS, LINE_WIDTH, linePathD, moveNote, noteBounds, thinPoints, type Annotation, type LineKind } from '../core/annotations'
import type { Rect } from '../core/types'
import { placeStamp, type Stamp } from '../core/stamps'

/** cross：クリックした所に✕を置く。pen：手書きの線。stamp：スタンプを置く */
export type Tool = 'select' | 'text' | 'cross' | 'pen' | 'stamp' | LineKind

type TextNote = Extract<Annotation, { kind: 'text' }>
const RED = '#d71e1e'
const FONT = '"Yu Gothic UI", "Yu Gothic", Meiryo, sans-serif'

/** 文字の幅のおおよそ（選んだときの枠や、はみ出しの判定に使う）。全角は1文字、半角は0.55文字 */
function textBox(n: { x: number; y: number; text: string; size: number }) {
  const lines = (n.text || ' ').split('\n')
  const w = Math.max(...lines.map(l => [...l].reduce((s, c) => s + (c.charCodeAt(0) < 0x2000 ? 0.55 : 1), 0))) * n.size
  return { x: n.x, y: n.y, w: Math.max(w, n.size), h: lines.length * n.size * 1.25 }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v))

/** 書き込みを、置ける範囲（bounds）の中に押し戻す */
function keepInside(a: Annotation, b: Rect | undefined): Annotation {
  if (!b) return a
  if (a.kind === 'text') {
    const box = textBox(a)
    return { ...a, x: clamp(a.x, b.x, b.x + b.w - box.w), y: clamp(a.y, b.y, b.y + b.h - box.h) }
  }
  if (a.kind === 'pen') return { ...a, pts: a.pts.map(([x, y]) => [clamp(x, b.x, b.x + b.w), clamp(y, b.y, b.y + b.h)] as [number, number]) }
  return { ...a, x1: clamp(a.x1, b.x, b.x + b.w), y1: clamp(a.y1, b.y, b.y + b.h), x2: clamp(a.x2, b.x, b.x + b.w), y2: clamp(a.y2, b.y, b.y + b.h) }
}

interface Props {
  /** 表示する範囲（答案の座標）。答案全体または解答欄の切り抜き */
  region: Rect
  /** 置ける範囲（指定したときは、この中だけに置ける・動かせる） */
  bounds?: Rect
  notes: Annotation[]
  tool: Tool
  /** 新しいコメントの文字の大きさ（ポイント） */
  newSize: number
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** コメント集から選んだ、次のクリックで置く文 */
  pendingText: string | null
  /** 書き込みを変えた（変えたあとの全体と、取り消しのときの説明） */
  onCommit: (after: Annotation[], description: string) => void
  /** 新しいコメントを置いた（コメント集に入れるため。置いた位置の座標も渡す） */
  onNewText: (text: string, x: number, y: number, fromLibrary: boolean) => void
  /** Shift で足して選んでいる書き込み（selectedId のほか） */
  extraSelected?: string[]
  /** Shift を押しながら書き込みをクリックした（選ぶ書き込みに足す・外す） */
  onToggleSelect?: (id: string) => void
  /** 置くスタンプ（tool が stamp のとき） */
  stamp?: Stamp | null
  /** スタンプを置いた */
  onStamped?: () => void
}

const newId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export default function AnnotationLayer(props: Props) {
  const { region, bounds, notes, tool, newSize, selectedId, onSelect, pendingText, onCommit, onNewText, extraSelected, onToggleSelect, stamp, onStamped } = props
  const svgRef = useRef<SVGSVGElement>(null)
  /** 入力中のコメント（新しく置くとき id なし、直すとき id あり） */
  const [editing, setEditing] = useState<{ id?: string; x: number; y: number; text: string; size: number } | null>(null)
  /** ドラッグ中の様子（波線を引いている／書き込みを動かしている） */
  const [draft, setDraft] = useState<Annotation | null>(null)
  const drag = useRef<{ mode: 'line' | 'pen' | 'move'; kind?: LineKind; start: { x: number; y: number }; orig?: Annotation; moved: boolean; pts?: [number, number][] } | null>(null)
  const draftRef = useRef<Annotation | null>(null)
  const setDraftBoth = (a: Annotation | null) => { draftRef.current = a; setDraft(a) }

  /** 画面の位置 → 答案の座標（表示している範囲・置ける範囲の中に収める） */
  const toPt = (e: { clientX: number; clientY: number }) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svgRef.current!.getScreenCTM()!.inverse())
    const { region: r, bounds: b } = latest.current
    const box = b ?? r
    return { x: clamp(p.x, box.x, box.x + box.w), y: clamp(p.y, box.y, box.y + box.h) }
  }

  // ドラッグ（範囲の外に出ても続くように window で受ける）
  const latest = useRef(props)
  latest.current = props
  useEffect(() => {
    function move(e: PointerEvent) {
      const d = drag.current
      if (!d) return
      const p = toPt(e)
      const dx = p.x - d.start.x, dy = p.y - d.start.y
      if (Math.hypot(dx, dy) > 1) d.moved = true
      if (d.mode === 'line') {
        setDraftBoth({ id: 'draft', kind: d.kind!, x1: d.start.x, y1: d.start.y, x2: p.x, y2: p.y })
      } else if (d.mode === 'pen') {
        d.pts!.push([p.x, p.y])
        setDraftBoth({ id: 'draft', kind: 'pen', pts: [...d.pts!] })
      } else if (d.orig) {
        const o = d.orig
        const moved: Annotation = o.kind === 'text' ? { ...o, x: o.x + dx, y: o.y + dy } : moveNote(o, dx, dy)
        setDraftBoth(keepInside(moved, latest.current.bounds))
      }
    }
    function up() {
      const d = drag.current, a = draftRef.current
      drag.current = null
      setDraftBoth(null)
      if (!d || !a || !d.moved) return
      const { notes: ns, onCommit: commit, onSelect: select } = latest.current
      if (d.mode === 'line') {
        if (a.kind !== 'text' && a.kind !== 'pen' && Math.hypot(a.x2 - a.x1, a.y2 - a.y1) >= 3) {
          const w = { ...a, id: newId() }
          commit([...ns, w], `${LINE_LABELS[a.kind]}を引く`)
          select(w.id)
        }
      } else if (d.mode === 'pen') {
        // ごく短い線（クリックしただけ）は描かない。点は間引いて残す
        if (a.kind === 'pen') {
          const b = noteBounds(a)
          if (Math.hypot(b.x1 - b.x0, b.y1 - b.y0) >= 1.5) {
            const w = { ...a, id: newId(), pts: thinPoints(a.pts) }
            commit([...ns, w], '手書きで描く')
          }
        }
      } else {
        commit(ns.map(n => (n.id === a.id ? a : n)), a.kind === 'text' ? 'コメントを動かす' : `${LINE_LABELS[a.kind]}を動かす`)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function onBackgroundDown(e: React.PointerEvent) {
    if (editing) return
    const p = toPt(e)
    if (tool === 'wave' || tool === 'strike' || tool === 'arrow') {
      e.preventDefault()
      e.stopPropagation()
      drag.current = { mode: 'line', kind: tool, start: p, moved: false }
    } else if (tool === 'pen') {
      e.preventDefault()
      e.stopPropagation()
      drag.current = { mode: 'pen', start: p, moved: false, pts: [[p.x, p.y]] }
    } else if (tool === 'stamp') {
      e.preventDefault()
      e.stopPropagation()
      if (!stamp) return
      const placed = placeStamp(stamp, newId, e.shiftKey ? p : undefined, bounds)
      if (!placed.length) return
      onCommit([...notes, ...placed], `スタンプ「${stamp.name}」を置く`)
      onStamped?.()
      // 置いたスタンプを選んでおく（そのままドラッグで動かせる）
      onSelect(placed[0].id)
    } else if (tool === 'cross') {
      // クリックした所を中心に✕を置く（コメントと同じ文字の書き込みなので、選んで動かす・消すことができる）
      e.preventDefault()
      e.stopPropagation()
      const n = keepInside({ id: newId(), kind: 'text', x: p.x - newSize / 2, y: p.y - newSize * 0.6, text: '✕', size: newSize }, bounds) as TextNote
      onCommit([...notes, n], '✕を付ける')
    } else if (tool === 'text') {
      e.preventDefault()
      e.stopPropagation()
      if (pendingText) {
        // コメント集から選んだ文を、そのまま置く
        const n = keepInside({ id: newId(), kind: 'text', x: p.x, y: p.y, text: pendingText, size: newSize }, bounds) as TextNote
        onCommit([...notes, n], 'コメントを書く')
        onNewText(pendingText, n.x, n.y, true)
        onSelect(n.id)
      } else {
        setEditing({ x: p.x, y: p.y, text: '', size: newSize })
      }
    } else {
      onSelect(null)
    }
  }

  function onNoteDown(e: React.PointerEvent, n: Annotation) {
    // スタンプを選んでいるあいだも、置いた書き込みはつかんで動かせる（置いてすぐ位置を直せるように）
    if ((tool !== 'select' && tool !== 'stamp') || editing) return
    e.stopPropagation()
    e.preventDefault()
    // Shift を押しながら：選ぶ書き込みに足す・外す（動かさない）
    if (e.shiftKey && onToggleSelect) { onToggleSelect(n.id); return }
    onSelect(n.id)
    drag.current = { mode: 'move', start: toPt(e), orig: n, moved: false }
  }

  function finishEditing(save: boolean) {
    const ed = editing
    setEditing(null)
    if (!ed || !save) return
    const text = ed.text.replace(/\s+$/, '')
    if (ed.id) {
      if (!text) onCommit(notes.filter(n => n.id !== ed.id), 'コメントを消す')
      else onCommit(notes.map(n => (n.id === ed.id && n.kind === 'text' ? keepInside({ ...n, text }, bounds) : n)), 'コメントを直す')
    } else if (text) {
      const n = keepInside({ id: newId(), kind: 'text', x: ed.x, y: ed.y, text, size: ed.size }, bounds) as TextNote
      onCommit([...notes, n], 'コメントを書く')
      onNewText(text, n.x, n.y, false)
      onSelect(n.id)
    }
  }

  const shown = notes.map(n => (draft && draft.id === n.id ? draft : n))
  const selected = shown.find(n => n.id === selectedId)
  // 入力中の文字の大きさを、答案に書いたときの大きさに合わせる（画面の幅 ÷ 表示している範囲の幅）
  const pxPerPt = (svgRef.current?.clientWidth ?? region.w) / region.w
  const stopIfDrawing = (e: React.MouseEvent) => { if (tool !== 'select') e.stopPropagation() }

  return (
    <>
      <svg ref={svgRef} className={`notes tool-${tool}`} viewBox={`${region.x} ${region.y} ${region.w} ${region.h}`}
        onPointerDown={onBackgroundDown} onClick={stopIfDrawing} onDoubleClick={stopIfDrawing}>
        {bounds && tool !== 'select' && (
          <rect className="note-bounds" x={bounds.x} y={bounds.y} width={bounds.w} height={bounds.h} />
        )}
        {shown.map(n => (n.kind === 'text' ? (
          <text key={n.id} x={n.x} y={n.y} fontSize={n.size} className="note-text" fill={RED} fontFamily={FONT}
            dominantBaseline="hanging" onPointerDown={e => onNoteDown(e, n)} onClick={e => tool === 'select' && e.stopPropagation()}
            onDoubleClick={e => { if (tool === 'select') { e.stopPropagation(); setEditing({ id: n.id, x: n.x, y: n.y, text: n.text, size: n.size }) } }}>
            {n.text.split('\n').map((line, i) => <tspan key={i} x={n.x} dy={i ? n.size * 1.25 : 0}>{line || ' '}</tspan>)}
          </text>
        ) : (
          <g key={n.id} onPointerDown={e => onNoteDown(e, n)} onClick={e => tool === 'select' && e.stopPropagation()} className="note-line">
            <path d={linePathD(n)} className="hit" />
            <path d={linePathD(n)} fill="none" stroke={RED} strokeWidth={LINE_WIDTH[n.kind]} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        )))}
        {draft?.id === 'draft' && draft.kind !== 'text' && (
          <path d={linePathD(draft)} fill="none" stroke={RED} strokeWidth={LINE_WIDTH[draft.kind]} strokeLinecap="round" strokeLinejoin="round" opacity={0.7} />
        )}
        {!editing && shown.filter(n => n.id !== selectedId && extraSelected?.includes(n.id)).map(n => (n.kind === 'text'
          ? (() => { const b = textBox(n); return <rect key={`sel-${n.id}`} className="note-sel" x={b.x - 2} y={b.y - 2} width={b.w + 4} height={b.h + 4} /> })()
          : (() => { const b = noteBounds(n); return <rect key={`sel-${n.id}`} className="note-sel" x={b.x0 - 3} y={b.y0 - 3} width={b.x1 - b.x0 + 6} height={b.y1 - b.y0 + 6} /> })()))}
        {selected && !editing && (selected.kind === 'text'
          ? (() => { const b = textBox(selected); return <rect className="note-sel" x={b.x - 2} y={b.y - 2} width={b.w + 4} height={b.h + 4} /> })()
          : (() => { const b = noteBounds(selected); return <rect className="note-sel" x={b.x0 - 3} y={b.y0 - 3} width={b.x1 - b.x0 + 6} height={b.y1 - b.y0 + 6} /> })())}
      </svg>
      {editing && (
        <textarea className="note-editor" autoFocus value={editing.text}
          placeholder="コメント（Enterで確定、Shift+Enterで改行、Escでやめる）"
          style={{
            left: `${((editing.x - region.x) / region.w) * 100}%`, top: `${((editing.y - region.y) / region.h) * 100}%`,
            fontSize: `${Math.max(10, editing.size * pxPerPt)}px`,
          }}
          onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}
          onChange={e => setEditing({ ...editing, text: e.target.value })}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); finishEditing(true) }
            if (e.key === 'Escape') { e.preventDefault(); finishEditing(false) }
          }}
          onBlur={() => finishEditing(true)} />
      )}
    </>
  )
}
