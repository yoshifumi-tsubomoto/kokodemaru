// 解答用紙の外枠（いちばん外側の表の罫線）を、傾き・ずれがあっても見つける。
// 外側から内側へ走査して最初に当たる「長い線」の点を集め、RANSACで直線を当てはめる。
import type { BinImage } from './gray'
import type { Pt, Quad } from './homography'

/** x = a*y + b（縦線）または y = a*x + b（横線） */
interface Fit { a: number; b: number; inlierRatio: number }

export interface FrameResult {
  corners: Quad
  /** 4辺それぞれ、直線に乗った点の割合（1に近いほど確実） */
  confidence: number
  /** 傾き（度） */
  skewDeg: number
}

function darkAt(bin: BinImage, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < bin.width && y < bin.height && bin.data[y * bin.width + x] === 1
}

/** (x,y) を中心に、横（または縦）方向へ長く黒が続いているか。傾きを考え上下1画素も見る */
function isStroke(bin: BinImage, x: number, y: number, half: number, horizontal: boolean): boolean {
  let dark = 0
  for (let d = -half; d <= half; d++) {
    const px = horizontal ? x + d : x, py = horizontal ? y : y + d
    if (horizontal
      ? darkAt(bin, px, py) || darkAt(bin, px, py - 1) || darkAt(bin, px, py + 1)
      : darkAt(bin, px, py) || darkAt(bin, px - 1, py) || darkAt(bin, px + 1, py)) dark++
  }
  return dark >= (2 * half + 1) * 0.85
}

function ransac(points: Pt[], tol: number): Fit | null {
  // 縦線用: x を y の一次式として当てはめる（呼び出し側で座標を入れ替える）
  if (points.length < 5) return null
  let best: Pt[] = []
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const p = points[i], q = points[j]
      if (q.y === p.y) continue
      const a = (q.x - p.x) / (q.y - p.y), b = p.x - a * p.y
      const inl = points.filter(r => Math.abs(a * r.y + b - r.x) <= tol)
      if (inl.length > best.length) best = inl
    }
  }
  if (best.length < 2) return null
  // 外れ値を除いた点で最小二乗法
  const n = best.length
  const my = best.reduce((s, p) => s + p.y, 0) / n, mx = best.reduce((s, p) => s + p.x, 0) / n
  let sxy = 0, syy = 0
  for (const p of best) { sxy += (p.y - my) * (p.x - mx); syy += (p.y - my) ** 2 }
  const a = syy === 0 ? 0 : sxy / syy
  return { a, b: mx - a * my, inlierRatio: n / points.length }
}

type Side = 'left' | 'right' | 'top' | 'bottom'

function edgePoints(bin: BinImage, side: Side, samples: number): Pt[] {
  const { width: W, height: H } = bin
  const horizontal = side === 'top' || side === 'bottom'
  const half = Math.round((horizontal ? W : H) * 0.015)
  const margin = Math.round((horizontal ? H : W) * 0.01)
  const limit = Math.round((horizontal ? H : W) * 0.4)
  const pts: Pt[] = []
  for (let k = 1; k <= samples; k++) {
    const along = Math.round(((horizontal ? W : H) * (0.08 + 0.84 * k / (samples + 1))))
    let seenWhite = false
    for (let s = margin; s < limit; s++) {
      const x = side === 'left' ? s : side === 'right' ? W - 1 - s : along
      const y = side === 'top' ? s : side === 'bottom' ? H - 1 - s : along
      // 縁に接した黒（スキャナーの影）は飛ばす：一度白を通ってから最初の線を採る
      if (!darkAt(bin, x, y)) { seenWhite = true; continue }
      if (seenWhite && isStroke(bin, x, y, half, horizontal)) {
        // 縦線の点は (x,y)、横線の点は座標を入れ替えて (y,x) として返す
        pts.push(horizontal ? { x: y, y: x } : { x, y })
        break
      }
    }
  }
  return pts
}

export function detectFrame(bin: BinImage): FrameResult | null {
  const tol = Math.max(2, bin.width * 0.002)
  const fits = {} as Record<Side, Fit>
  for (const side of ['left', 'right', 'top', 'bottom'] as Side[]) {
    const f = ransac(edgePoints(bin, side, 40), tol)
    if (!f) return null
    fits[side] = f
  }
  // 縦線 x = aV*y + bV と 横線 y = aH*x + bH の交点
  const cross = (v: Fit, h: Fit): Pt => {
    const y = (h.a * v.b + h.b) / (1 - h.a * v.a)
    return { x: v.a * y + v.b, y }
  }
  const corners: Quad = [
    cross(fits.left, fits.top), cross(fits.right, fits.top),
    cross(fits.right, fits.bottom), cross(fits.left, fits.bottom),
  ]
  const confidence = Math.min(...Object.values(fits).map(f => f.inlierRatio))
  const skewDeg = Math.atan(fits.top.a) * 180 / Math.PI
  return { corners, confidence, skewDeg }
}
