// 記号問題の1文字を読み取る（ア〜エ、A〜D、①〜④ など）。すべて端末の中で計算する。
// 字の形の特徴（線の向きの分布と濃淡）を、小さなニューラルネット（学習済み）で読み、
// 正答例の選択肢の中から選ぶ。先生が採点した答案の字を「見本」として加え、その学校の字に合わせる。
import { cleanInk, faintDark, type RgbaLike } from './similarity'

const N = 32 // 字を縮めて置く正方形の大きさ
const CELL = 8 // 線の向きを数える区画の大きさ（N/CELL = 4 区画 × 4 区画）
const DIRS = 8 // 線の向きの数
export const GLYPH_DIM = (N / CELL) ** 2 * DIRS + 64 + 1

export interface Glyph {
  /** 何も書かれていない */
  blank: boolean
  /** 横に長すぎる（2文字以上書いてある、など）。読み取りの自信を下げる */
  wide: boolean
  vec: Float32Array
}

/** 解答欄の画像（RGBA）から特徴を取り出す。inset は inkFeature と同じ */
export function glyphFeature(img: RgbaLike, inset: number): Glyph {
  // ふだんの暗さで字が見つからないときは、紙の明るさに合わせた薄い暗さで探し直す（薄い鉛筆の字を「無答」と読まないように。
  // 無答は自信ありの✕候補になるので、見落とさない側に倒す）
  let r = cleanInk(img, inset)
  if (!r.box) r = cleanInk(img, inset, faintDark(img, inset))
  const { ink, W, box } = r
  if (!box) return { blank: true, wide: false, vec: new Float32Array(GLYPH_DIM) }
  const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1

  // 字の範囲を、縦横の比を保って N×N の中央に置く（各画素は、元の画像で受け持つ範囲の黒の割合）
  const sc = Math.max(bw, bh) / (N - 4) // 1マスあたりの元の画素数（周りに2マスの余白）
  const ox = (N - bw / sc) / 2, oy = (N - bh / sc) / 2
  // 黒の数の累積（任意の長方形の黒の数をすぐ求めるため）
  const IW = bw + 1
  const integral = new Float32Array(IW * (bh + 1))
  for (let y = 0; y < bh; y++) {
    let row = 0
    for (let x = 0; x < bw; x++) {
      row += ink[(y + box.y0) * W + x + box.x0]
      integral[(y + 1) * IW + x + 1] = integral[y * IW + x + 1] + row
    }
  }
  const area = (xa: number, ya: number, xb: number, yb: number) => {
    // 元の画像の [xa, xb) × [ya, yb) の黒の数（端は1画素単位に丸める）
    const x0 = Math.max(0, Math.min(bw, Math.floor(xa))), x1 = Math.max(0, Math.min(bw, Math.ceil(xb)))
    const y0 = Math.max(0, Math.min(bh, Math.floor(ya))), y1 = Math.max(0, Math.min(bh, Math.ceil(yb)))
    if (x1 <= x0 || y1 <= y0) return 0
    return (integral[y1 * IW + x1] - integral[y0 * IW + x1] - integral[y1 * IW + x0] + integral[y0 * IW + x0]) / ((x1 - x0) * (y1 - y0))
  }
  const img2 = new Float32Array(N * N)
  for (let v = 0; v < N; v++) {
    for (let u = 0; u < N; u++) {
      const sx = (u - ox) * sc, sy = (v - oy) * sc
      img2[v * N + u] = area(sx, sy, sx + Math.max(1, sc), sy + Math.max(1, sc))
    }
  }
  // 少しぼかす（線の太さや、小さなずれの影響を減らす）
  const g = blur(img2)

  // 線の向き：勾配の向きを 8 方向に分け、4×4 の区画ごとに強さを足す（区画の境目はなめらかに分ける）
  const cells = N / CELL
  const hog = new Float32Array(cells * cells * DIRS)
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      const gx = g[y * N + x + 1] - g[y * N + x - 1]
      const gy = g[(y + 1) * N + x] - g[(y - 1) * N + x]
      const mag = Math.hypot(gx, gy)
      if (mag < 1e-4) continue
      const a = ((Math.atan2(gy, gx) / (2 * Math.PI)) * DIRS + DIRS) % DIRS
      const d0 = Math.floor(a), dw = a - d0, d1 = (d0 + 1) % DIRS
      const cx = (x + 0.5) / CELL - 0.5, cy = (y + 0.5) / CELL - 0.5
      const ix = Math.floor(cx), iy = Math.floor(cy), fx = cx - ix, fy = cy - iy
      for (const [jx, wx] of [[ix, 1 - fx], [ix + 1, fx]]) {
        if (jx < 0 || jx >= cells) continue
        for (const [jy, wy] of [[iy, 1 - fy], [iy + 1, fy]]) {
          if (jy < 0 || jy >= cells) continue
          const base = (jy * cells + jx) * DIRS
          const w = mag * wx * wy
          hog[base + d0] += w * (1 - dw)
          hog[base + d1] += w * dw
        }
      }
    }
  }
  // 濃淡：8×8 に縮めたもの
  const dens = new Float32Array(64)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) dens[(y >> 2) * 8 + (x >> 2)] += img2[y * N + x] / 16

  const vec = new Float32Array(GLYPH_DIM)
  for (let i = 0; i < hog.length; i++) vec[i] = Math.sqrt(hog[i])
  normalize(vec, 0, hog.length)
  vec.set(dens, hog.length)
  normalize(vec, hog.length, hog.length + 64)
  const aspect = bw / bh
  vec[GLYPH_DIM - 1] = Math.max(-1.5, Math.min(1.5, Math.log(aspect)))
  return { blank: false, wide: aspect > 2.6, vec }
}

function blur(src: Float32Array): Float32Array {
  const k = [1, 2, 1]
  const tmp = new Float32Array(N * N), out = new Float32Array(N * N)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0, w = 0
    for (let d = -1; d <= 1; d++) { const xx = x + d; if (xx >= 0 && xx < N) { s += src[y * N + xx] * k[d + 1]; w += k[d + 1] } }
    tmp[y * N + x] = s / w
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0, w = 0
    for (let d = -1; d <= 1; d++) { const yy = y + d; if (yy >= 0 && yy < N) { s += tmp[yy * N + x] * k[d + 1]; w += k[d + 1] } }
    out[y * N + x] = s / w
  }
  return out
}

function normalize(v: Float32Array, from: number, to: number) {
  let n = 0
  for (let i = from; i < to; i++) n += v[i] * v[i]
  n = Math.sqrt(n) || 1
  for (let i = from; i < to; i++) v[i] /= n
}

// ---------------------------------------------------------------------------
// 学習済みのネット（入力 → 隠れ層（ReLU）→ 文字ごとの点数）

export interface GlyphModel {
  classes: string[]
  hidden: number
  /** 入力をそろえるための平均と広がり */
  mean: Float32Array
  std: Float32Array
  w1: Float32Array // hidden × GLYPH_DIM
  b1: Float32Array
  w2: Float32Array // classes × hidden
  b2: Float32Array
}

/** ファイルに保存する形（重みは 8 ビットに縮め、行ごとの倍率を持つ） */
export interface GlyphModelFile {
  version: 1
  classes: string[]
  hidden: number
  mean: number[]
  std: number[]
  w1: string; s1: number[]; b1: number[]
  w2: string; s2: number[]; b2: number[]
}

function quantize(w: Float32Array, rows: number, cols: number): { data: string; scale: number[] } {
  const q = new Int8Array(rows * cols), scale: number[] = []
  for (let r = 0; r < rows; r++) {
    let m = 0
    for (let c = 0; c < cols; c++) m = Math.max(m, Math.abs(w[r * cols + c]))
    const s = m / 127 || 1
    scale.push(s)
    for (let c = 0; c < cols; c++) q[r * cols + c] = Math.round(w[r * cols + c] / s)
  }
  return { data: toBase64(new Uint8Array(q.buffer)), scale }
}

function dequantize(data: string, scale: number[], cols: number): Float32Array {
  const q = new Int8Array(fromBase64(data).buffer)
  const w = new Float32Array(q.length)
  for (let i = 0; i < q.length; i++) w[i] = q[i] * scale[Math.floor(i / cols)]
  return w
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function toBase64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0)
    s += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=')
  }
  return s
}
function fromBase64(s: string): Uint8Array {
  const len = (s.length / 4) * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0)
  const out = new Uint8Array(len)
  let o = 0
  for (let i = 0; i < s.length; i += 4) {
    const n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) | ((B64.indexOf(s[i + 2]) & 63) << 6) | (B64.indexOf(s[i + 3]) & 63)
    if (o < len) out[o++] = n >> 16
    if (o < len) out[o++] = (n >> 8) & 255
    if (o < len) out[o++] = n & 255
  }
  return out
}

export function encodeModel(m: GlyphModel): GlyphModelFile {
  const q1 = quantize(m.w1, m.hidden, GLYPH_DIM), q2 = quantize(m.w2, m.classes.length, m.hidden)
  const r = (a: Float32Array) => [...a].map(v => Math.round(v * 1e5) / 1e5)
  return {
    version: 1, classes: m.classes, hidden: m.hidden, mean: r(m.mean), std: r(m.std),
    w1: q1.data, s1: q1.scale, b1: r(m.b1), w2: q2.data, s2: q2.scale, b2: r(m.b2),
  }
}

export function decodeModel(f: GlyphModelFile): GlyphModel {
  return {
    classes: f.classes, hidden: f.hidden, mean: Float32Array.from(f.mean), std: Float32Array.from(f.std),
    w1: dequantize(f.w1, f.s1, GLYPH_DIM), b1: Float32Array.from(f.b1),
    w2: dequantize(f.w2, f.s2, f.hidden), b2: Float32Array.from(f.b2),
  }
}

/** 隠れ層の値（見本と比べるときにも使う）と、文字ごとの点数 */
export function forward(m: GlyphModel, vec: Float32Array): { h: Float32Array; logits: Float32Array } {
  const D = GLYPH_DIM
  const x = new Float32Array(D)
  for (let i = 0; i < D; i++) x[i] = (vec[i] - m.mean[i]) / m.std[i]
  const h = new Float32Array(m.hidden)
  for (let j = 0; j < m.hidden; j++) {
    let s = m.b1[j]
    const row = j * D
    for (let i = 0; i < D; i++) s += m.w1[row + i] * x[i]
    h[j] = s > 0 ? s : 0
  }
  const C = m.classes.length
  const logits = new Float32Array(C)
  for (let c = 0; c < C; c++) {
    let s = m.b2[c]
    const row = c * m.hidden
    for (let j = 0; j < m.hidden; j++) s += m.w2[row + j] * h[j]
    logits[c] = s
  }
  return { h, logits }
}

// ---------------------------------------------------------------------------
// 読み取り

/** 先生が採点・修正した答案の字（隠れ層の値を長さ1にしたもの）。その学校の生徒の字の見本 */
export interface Exemplar { label: string; h: Float32Array }

export type Confidence = 'high' | 'mid' | 'low'

export interface Reading {
  /** 読み取った文字。'' は無答 */
  label: string
  /** 選択肢の中での確からしさ（0〜1） */
  prob: number
  level: Confidence
}

/** 自信「高」とみなす確からしさ（これ以上のものだけを自動採点する） */
export const HIGH = 0.97
const MID = 0.8
/** 見本とよく似ているときに、その文字の点数に足す量（似ている度合いが SIM_FROM を超えた分 × EX_GAIN） */
const SIM_FROM = 0.75, EX_GAIN = 40

export function unitHidden(h: Float32Array): Float32Array {
  let n = 0
  for (const v of h) n += v * v
  n = Math.sqrt(n) || 1
  return h.map(v => v / n)
}

/**
 * 1文字を、選択肢（choices）の中から読む。exemplars は先生が採点した答案の字の見本。
 * 見本とよく似ている字は、その見本の文字の点数を上げる
 */
export function readGlyph(m: GlyphModel, g: Glyph, choices: string[], exemplars: Exemplar[] = []): Reading {
  if (g.blank) return { label: '', prob: 1, level: 'high' }
  const { h, logits } = forward(m, g.vec)
  const u = unitHidden(h)
  const cand = choices.filter(c => m.classes.includes(c))
  if (!cand.length) return { label: '', prob: 0, level: 'low' }
  const score = cand.map(c => {
    let s = logits[m.classes.indexOf(c)]
    let best = -1
    for (const e of exemplars) {
      if (e.label !== c) continue
      let d = 0
      for (let i = 0; i < u.length; i++) d += u[i] * e.h[i]
      if (d > best) best = d
    }
    if (best > SIM_FROM) s += (best - SIM_FROM) * EX_GAIN
    return s
  })
  const mx = Math.max(...score)
  const ex = score.map(s => Math.exp(s - mx))
  const sum = ex.reduce((a, b) => a + b, 0)
  let bi = 0
  for (let i = 1; i < cand.length; i++) if (ex[i] > ex[bi]) bi = i
  const prob = ex[bi] / sum
  // 見本だけを頼りに「高」にはしない（〇の答案＝正答の字ばかりが見本だと、正答に引き寄せられて
  // 誤答に〇がつくおそれがあるため）。見本を使わない読みも同じ字で、自信が中以上のときだけ「高」
  let base = 0
  for (let i = 1; i < cand.length; i++) if (logits[m.classes.indexOf(cand[i])] > logits[m.classes.indexOf(cand[base])]) base = i
  const baseProb = 1 / cand.reduce((a, c) => a + Math.exp(logits[m.classes.indexOf(c)] - logits[m.classes.indexOf(cand[base])]), 0)
  const agree = base === bi && baseProb >= MID
  // 2文字以上書いてありそうなときは、自動では採点しない
  const level: Confidence = g.wide ? 'low' : prob >= HIGH && agree ? 'high' : prob >= MID ? 'mid' : 'low'
  return { label: cand[bi], prob, level }
}
