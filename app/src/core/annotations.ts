// 返却する答案への書き込み（コメント・波線）と、コメント集（再利用できるコメント）
import type { Template } from './types'

/** 答案への書き込み。座標は正答例と同じ（PDFのポイント、左上が原点） */
export type Annotation =
  | { id: string; kind: 'text'; x: number; y: number; text: string; size: number }
  | { id: string; kind: 'wave'; x1: number; y1: number; x2: number; y2: number }
  /** 二重取り消し線 */
  | { id: string; kind: 'strike'; x1: number; y1: number; x2: number; y2: number }
  /** 矢印（x1,y1 が根元、x2,y2 が先） */
  | { id: string; kind: 'arrow'; x1: number; y1: number; x2: number; y2: number }
  /** 手書きの線（マウスで動かしたとおりの点の並び） */
  | { id: string; kind: 'pen'; pts: [number, number][] }

/** 線の書き込み（波線・二重取り消し線・矢印）。始まりと終わりの2点で決まる */
export type LineNote = Extract<Annotation, { kind: 'wave' | 'strike' | 'arrow' }>
export type LineKind = LineNote['kind']
/** 文字でない書き込み（線と手書き） */
export type DrawNote = Exclude<Annotation, { kind: 'text' }>

export const LINE_LABELS: Record<DrawNote['kind'], string> = { wave: '波線', strike: '二重線', arrow: '矢印', pen: '手書きの線' }
/** 線の太さ（ポイント） */
export const LINE_WIDTH: Record<DrawNote['kind'], number> = { wave: 1.1, strike: 0.9, arrow: 1.1, pen: 1 }

/** 文字の大きさ（ポイント）。印刷しても読めるよう、小でも8ポイント */
export const TEXT_SIZES = { small: 8, medium: 10, large: 13 } as const
export const MIN_TEXT = 6, MAX_TEXT = 24

/** コメントを再利用できる範囲 */
export type CommentScope = 'global' | 'test' | 'question'

export const SCOPE_LABELS: Record<CommentScope, string> = {
  global: 'どのテストでも',
  test: '同じテスト',
  question: '同じテスト・同じ問題',
}

export interface LibraryComment {
  id: string
  text: string
  scope: CommentScope
  /** 同じテスト・同じ問題のときの、テストの見分け（testKeyOf） */
  testKey?: string
  /** 同じ問題のときの、問題の通し番号 */
  qno?: number
  /** 使った回数（よく使うものを上に並べる） */
  uses: number
}

/**
 * テストの見分け。正答例の問題と正答が同じなら同じテストとみなす
 * （枠の位置を直したり、答案を読み込み直したりしても変わらない）
 */
export function testKeyOf(t: Template): string {
  const s = t.questions.map(q => `${q.no}:${q.answer}`).join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

/** 今の問題で使えるコメント（狭い範囲のものを先に、同じ範囲ならよく使うものを先に） */
export function usableComments(lib: LibraryComment[], testKey: string, qno: number | null): LibraryComment[] {
  const rank: Record<CommentScope, number> = { question: 0, test: 1, global: 2 }
  return lib
    .filter(c => c.scope === 'global'
      || (c.scope === 'test' && c.testKey === testKey)
      || (c.scope === 'question' && c.testKey === testKey && c.qno === qno))
    .sort((a, b) => rank[a.scope] - rank[b.scope] || b.uses - a.uses)
}

/** コメント集に入れる（同じ文で同じ範囲のものがあれば、使った回数だけ増やす） */
export function addToLibrary(lib: LibraryComment[], text: string, scope: CommentScope, testKey: string, qno: number | null,
  newId: () => string): LibraryComment[] {
  const t = text.trim()
  if (!t) return lib
  const same = (c: LibraryComment) => c.text === t && c.scope === scope
    && (scope === 'global' || c.testKey === testKey) && (scope !== 'question' || c.qno === qno)
  const hit = lib.find(same)
  if (hit) return lib.map(c => (c === hit ? { ...c, uses: c.uses + 1 } : c))
  return [...lib, {
    id: newId(), text: t, scope, uses: 1,
    ...(scope !== 'global' ? { testKey } : {}),
    ...(scope === 'question' && qno !== null ? { qno } : {}),
  }]
}

/** 再利用の範囲を変える（同じテスト・同じ問題に戻すときは、その問題を覚え直す） */
export function changeScope(c: LibraryComment, scope: CommentScope, testKey: string, qno: number | null): LibraryComment {
  return {
    id: c.id, text: c.text, uses: c.uses, scope,
    ...(scope !== 'global' ? { testKey: c.testKey ?? testKey } : {}),
    ...(scope === 'question' ? { qno: c.qno ?? qno ?? undefined } : {}),
  }
}

/** 波線の点の並び（p1 から p2 へ。振れ幅 amp、1つの波の長さ wl。単位は座標と同じ） */
export function wavePoints(x1: number, y1: number, x2: number, y2: number, amp = 1.4, wl = 5): [number, number][] {
  const len = Math.hypot(x2 - x1, y2 - y1)
  if (len < 0.5) return [[x1, y1], [x2, y2]]
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len // 進む向き
  const nx = -uy, ny = ux // 振れる向き
  const steps = Math.max(8, Math.ceil(len / wl * 12))
  const pts: [number, number][] = []
  for (let i = 0; i <= steps; i++) {
    const d = (len * i) / steps
    const off = Math.sin((d / wl) * Math.PI * 2) * amp
    pts.push([x1 + ux * d + nx * off, y1 + uy * d + ny * off])
  }
  return pts
}

/** 二重取り消し線の2本の線分（p1 から p2 への線を、左右に gap/2 ずつずらしたもの） */
export function strikeSegments(x1: number, y1: number, x2: number, y2: number, gap = 2.2): [[number, number], [number, number]][] {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1
  const nx = (-(y2 - y1) / len) * (gap / 2), ny = ((x2 - x1) / len) * (gap / 2)
  return [
    [[x1 + nx, y1 + ny], [x2 + nx, y2 + ny]],
    [[x1 - nx, y1 - ny], [x2 - nx, y2 - ny]],
  ]
}

/** 矢印の線と、先の「く」の字（先の長さは、矢印の長さの4割まで） */
export function arrowLines(x1: number, y1: number, x2: number, y2: number, head = 4): [number, number][][] {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1
  const h = Math.min(head, len * 0.4)
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len
  const a = Math.PI / 6.5
  const side = (s: number): [number, number] => [x2 - h * (ux * Math.cos(a) - s * uy * Math.sin(a)), y2 - h * (uy * Math.cos(a) + s * ux * Math.sin(a))]
  return [[[x1, y1], [x2, y2]], [side(1), [x2, y2], side(-1)]]
}

/** 文字でない書き込みを描く折れ線の並び（画面の SVG と返却の画像で同じ形にする） */
export function notePolylines(a: DrawNote): [number, number][][] {
  if (a.kind === 'pen') return [a.pts]
  if (a.kind === 'strike') return strikeSegments(a.x1, a.y1, a.x2, a.y2)
  if (a.kind === 'arrow') return arrowLines(a.x1, a.y1, a.x2, a.y2)
  return [wavePoints(a.x1, a.y1, a.x2, a.y2)]
}

const f = (v: number) => v.toFixed(2)

/** 線の書き込みを描くための SVG の path */
export function linePathD(a: DrawNote): string {
  return notePolylines(a).map(line => line.map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)},${f(y)}`).join(' ')).join(' ')
}

/** 文字でない書き込みの外枠 */
export function noteBounds(a: DrawNote): { x0: number; y0: number; x1: number; y1: number } {
  const pts = a.kind === 'pen' ? a.pts : [[a.x1, a.y1], [a.x2, a.y2]]
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}

/** 文字でない書き込みを動かす */
export function moveNote<T extends DrawNote>(a: T, dx: number, dy: number): T {
  if (a.kind === 'pen') return { ...a, pts: a.pts.map(([x, y]) => [x + dx, y + dy] as [number, number]) }
  return { ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy }
}

/** 手書きの点を間引く（前の点から min ポイント未満しか動いていない点は捨てる。最後の点は残す） */
export function thinPoints(pts: [number, number][], min = 0.6): [number, number][] {
  const out: [number, number][] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= min) out.push([Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100])
  }
  const end = pts[pts.length - 1], last = out[out.length - 1]
  if (end && last && (end[0] !== last[0] || end[1] !== last[1])) out.push([Math.round(end[0] * 100) / 100, Math.round(end[1] * 100) / 100])
  return out
}
