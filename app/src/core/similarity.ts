// 解答欄の画像どうしの「見た目の近さ」を求め、似ている答案が隣り合うように並べる。
// 文字を読むのではなく、書かれた字の形（濃淡の分布）を比べる。すべて端末の中で計算する。

export interface InkFeature {
  /** 何も書かれていない */
  blank: boolean
  /** 字の部分を一定の大きさに縮めた濃淡（平均0・長さ1にそろえたもの） */
  vec: Float32Array
  /** 字の部分の横幅÷高さ（文字数のおおよその手がかり） */
  aspect: number
  /** 字のある範囲（画像の画素の座標）と画像の大きさ。字の部分だけを表示するのに使う */
  box?: { x: number; y: number; w: number; h: number; W: number; H: number }
}

const FW = 48, FH = 16 // 特徴の大きさ（横長の解答欄に合わせる）
const DARK = 150 // これより暗い画素を「書かれた字」とみなす

/** RGBA の画像（解答欄の切り抜き） */
export interface RgbaLike { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

/**
 * 解答欄の画像から特徴を取り出す。
 * inset: 上下左右から除く幅（画素）。切り抜きの余白と解答欄の枠線を除くため
 */
/** 解答欄に書かれた字の量（罫線などを消した後の黒の画素の数。何も書かれていなければ 0） */
export function inkAmount(img: RgbaLike, inset: number, dark = DARK): number {
  const { ink, box } = cleanInk(img, inset, dark)
  if (!box) return 0
  let n = 0
  for (let i = 0; i < ink.length; i++) n += ink[i]
  return n
}

export function inkFeature(img: RgbaLike, inset: number, dark = DARK): InkFeature {
  const { ink, W, box } = cleanInk(img, inset, dark)
  if (!box) return { blank: true, vec: new Float32Array(FW * FH), aspect: 0 }
  const { x0: bx0, y0: by0, x1: bx1, y1: by1 } = box

  // 字の範囲を、縦横の比を保ったまま FW×FH の中央に縮めて置く（1文字を横に引き伸ばさない）
  const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1
  const sc = Math.min(FW / bw, FH / bh)
  const ox = (FW - bw * sc) / 2, oy = (FH - bh * sc) / 2
  const raw = new Float32Array(FW * FH)
  for (let y = 0; y < bh; y++) {
    const fy = Math.min(FH - 1, Math.floor(oy + y * sc))
    for (let x = 0; x < bw; x++) {
      if (ink[(y + by0) * W + x + bx0]) raw[fy * FW + Math.min(FW - 1, Math.floor(ox + x * sc))]++
    }
  }
  // 3×3 でぼかして、手書きの線の位置の小さなずれを許す
  const vec = new Float32Array(FW * FH)
  for (let y = 0; y < FH; y++) {
    for (let x = 0; x < FW; x++) {
      let v = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx
        if (yy >= 0 && yy < FH && xx >= 0 && xx < FW) v += raw[yy * FW + xx] * (dx === 0 && dy === 0 ? 2 : 1)
      }
      vec[y * FW + x] = v
    }
  }
  let mean = 0
  for (let i = 0; i < vec.length; i++) mean += vec[i]
  mean /= vec.length
  let norm = 0
  for (let i = 0; i < vec.length; i++) { vec[i] -= mean; norm += vec[i] * vec[i] }
  norm = Math.sqrt(norm) || 1
  for (let i = 0; i < vec.length; i++) vec[i] /= norm
  // cleanInk は上下左右の inset を除いた範囲で数えるので、画像全体の座標に戻す
  const ix = Math.min(inset, img.width >> 2), iy = Math.min(inset, img.height >> 2)
  return { blank: false, vec, aspect: bw / bh, box: { x: bx0 + ix, y: by0 + iy, w: bw, h: bh, W: img.width, H: img.height } }
}

/** 字の部分の範囲（両端を含む画素の位置） */
export interface InkBox { x0: number; y0: number; x1: number; y1: number }

/**
 * 解答欄の画像から、生徒の字だけを白黒（1が字）で取り出す。赤ペン・罫線・隣の行のはみ出しは除く。
 * box は字のある範囲（何も書かれていなければ null）。記号の読み取りでも同じ処理を使う
 */
export function cleanInk(img: RgbaLike, inset: number, dark = DARK): { ink: Uint8Array; W: number; H: number; box: InkBox | null } {
  const x0 = Math.min(inset, img.width >> 2), y0 = Math.min(inset, img.height >> 2)
  const x1 = img.width - x0, y1 = img.height - y0
  const W = x1 - x0, H = y1 - y0
  const ink = new Uint8Array(W * H)
  // 赤ペン（先生の〇やチェック）は生徒の字ではないので数えない。
  // 線の縁は薄い桃色や灰色と混ざった色になるので、赤い画素の周り（2画素）も除く
  const red = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = ((y + y0) * img.width + x + x0) * 4
      if (img.data[i] - Math.max(img.data[i + 1], img.data[i + 2]) > 25) red[y * W + x] = 1
    }
  }
  const nearRed = dilate(red, W, H, RED_GROW)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = ((y + y0) * img.width + x + x0) * 4
      const gray = (img.data[i] * 77 + img.data[i + 1] * 150 + img.data[i + 2] * 29) >> 8
      ink[y * W + x] = gray < dark && !nearRed[y * W + x] ? 1 : 0
    }
  }
  // 罫線は字ではないので消す。点線も消せるように、少しの切れ目は続いているとみなして
  // 横に長い（幅の1/4以上）・縦に長い（高さの9割以上。字の縦画は残す）黒の連なりを消す
  eraseLongRuns(ink, W, H, true, Math.max(20, W * 0.25), 3)
  eraseLongRuns(ink, W, H, false, H * 0.9, 2)
  // 上下の端から少しだけ入り込んだ線（隣の行の字のはみ出し）と、ごく小さな点を消す
  removeEdgeComponents(ink, W, H)

  // 字のある範囲。消し残しの点などを拾わないよう、黒が2画素以上ある行・列だけを数える
  const rowN = new Array<number>(H).fill(0), colN = new Array<number>(W).fill(0)
  let total = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!ink[y * W + x]) continue
      rowN[y]++
      colN[x]++
      total++
    }
  }
  const bx0 = colN.findIndex(n => n >= 2), bx1 = W - 1 - [...colN].reverse().findIndex(n => n >= 2)
  const by0 = rowN.findIndex(n => n >= 2), by1 = H - 1 - [...rowN].reverse().findIndex(n => n >= 2)
  const box = total < Math.max(12, W * H * 0.002) || bx0 < 0 || by0 < 0 || bx1 <= bx0 || by1 <= by0
    ? null : { x0: bx0, y0: by0, x1: bx1, y1: by1 }
  return { ink, W, H, box }
}

const RED_GROW = 2

/** 印のある画素の周り（r 画素以内）にも印を付ける */
function dilate(m: Uint8Array, W: number, H: number, r: number): Uint8Array {
  const row = new Uint8Array(W * H), out = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!m[y * W + x]) continue
    for (let d = Math.max(0, x - r); d <= Math.min(W - 1, x + r); d++) row[y * W + d] = 1
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!row[y * W + x]) continue
    for (let d = Math.max(0, y - r); d <= Math.min(H - 1, y + r); d++) out[d * W + x] = 1
  }
  return out
}

/**
 * つながった黒の塊のうち、上端・下端に触れていて、高さが欄の3割未満のもの（隣の行からのはみ出し）と、
 * 4画素未満の点を消す。欄いっぱいに大きく書いた字は端に触れても消さない
 */
function removeEdgeComponents(ink: Uint8Array, W: number, H: number) {
  const seen = new Uint8Array(W * H)
  const stack: number[] = []
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue
    const comp: number[] = []
    let touches = false, top = H, bottom = -1
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const p = stack.pop()!
      comp.push(p)
      const x = p % W, y = (p - x) / W
      if (y === 0 || y === H - 1) touches = true
      if (y < top) top = y
      if (y > bottom) bottom = y
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
        const q = ny * W + nx
        if (ink[q] && !seen[q]) { seen[q] = 1; stack.push(q) }
      }
    }
    if ((touches && bottom - top + 1 < H * 0.3) || comp.length < 4) for (const p of comp) ink[p] = 0
  }
}

/** 0に近いほど似ている */
export function distance(a: InkFeature, b: InkFeature): number {
  if (a.blank || b.blank) return a.blank && b.blank ? 0 : 2
  let dot = 0
  for (let i = 0; i < a.vec.length; i++) dot += a.vec[i] * b.vec[i]
  return (1 - dot) + 0.3 * Math.abs(Math.log(a.aspect / b.aspect))
}

export interface SimilarOrder {
  /** 似ている順に並べた番号（features の添字） */
  order: number[]
  /** それぞれの番号が属するグループ（0から。似ている答案は同じグループ） */
  group: number[]
}

/**
 * 似ている順に並べる（平均連結の階層クラスタリング）。
 * 近いものから順に束ねていき、束ねた順のまま並べるので、似たものが隣り合う。
 * threshold より近いものを同じグループとする。何も書かれていない答案は最後にまとめる。
 */
export function similarOrder(features: InkFeature[], threshold = 0.45): SimilarOrder {
  const n = features.length
  const written = features.map((_, i) => i).filter(i => !features[i].blank)
  const blanks = features.map((_, i) => i).filter(i => features[i].blank)
  // 距離の表は最初に一度だけ作る（つまみを動かすたびに速く計算し直せるように）
  const pd = new Float64Array(n * n)
  for (const i of written) for (const j of written) if (i < j) pd[i * n + j] = pd[j * n + i] = distance(features[i], features[j])
  const dist = (i: number, j: number) => pd[i * n + j]

  // items: 並び順を保った中身、groups: threshold 以内で束ねた「同じグループ」
  type Cluster = { items: number[]; groups: number[][] }
  let clusters: Cluster[] = written.map(i => ({ items: [i], groups: [[i]] }))
  // クラスタどうしの平均距離（束ねるたびに加重平均で更新する）
  let cd: number[][] = clusters.map(a => clusters.map(b => dist(a.items[0], b.items[0])))
  while (clusters.length > 1) {
    let best = Infinity, bi = 0, bj = 1
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        if (cd[i][j] < best) { best = cd[i][j]; bi = i; bj = j }
      }
    }
    const A = clusters[bi], B = clusters[bj]
    // つなぐ向きは、つなぎ目どうしがいちばん近くなるように選ぶ（並びが自然になるように）
    const rev = (x: number[]) => [...x].reverse()
    const cand = [[A.items, B.items], [A.items, rev(B.items)], [rev(A.items), B.items], [rev(A.items), rev(B.items)]]
    const join = cand.reduce((p, c) => (dist(c[0].at(-1)!, c[1][0]) < dist(p[0].at(-1)!, p[1][0]) ? c : p))
    const merged: Cluster = {
      items: [...join[0], ...join[1]],
      groups: best <= threshold ? [[...A.groups.flat(), ...B.groups.flat()]] : [...A.groups, ...B.groups],
    }
    const na = A.items.length, nb = B.items.length
    const keep = clusters.map((_, k) => k).filter(k => k !== bi && k !== bj)
    const row = keep.map(k => (cd[bi][k] * na + cd[bj][k] * nb) / (na + nb))
    cd = [...keep.map((k, r) => [...keep.map(m => cd[k][m]), row[r]]), [...row, 0]]
    clusters = [...keep.map(k => clusters[k]), merged]
  }

  const order = [...(clusters[0]?.items ?? []), ...blanks]
  const groupOf = new Map<number, number[]>()
  for (const g of clusters[0]?.groups ?? []) for (const i of g) groupOf.set(i, g)
  // グループ番号は並び順に振る。何も書かれていない答案は最後のグループ
  const group = new Array<number>(n).fill(-1)
  const ids = new Map<number[], number>()
  for (const i of order) {
    if (features[i].blank) continue
    const g = groupOf.get(i)!
    if (!ids.has(g)) ids.set(g, ids.size)
    group[i] = ids.get(g)!
  }
  for (const i of blanks) group[i] = ids.size
  return { order, group }
}

/** 横（または縦）方向に、gap 画素以下の切れ目を許して minLen 以上続く黒を消す */
function eraseLongRuns(ink: Uint8Array, W: number, H: number, horizontal: boolean, minLen: number, gap: number) {
  const lines = horizontal ? H : W, len = horizontal ? W : H
  const at = (line: number, i: number) => (horizontal ? line * W + i : i * W + line)
  for (let line = 0; line < lines; line++) {
    let start = -1, last = -1
    for (let i = 0; i <= len; i++) {
      const dark = i < len && ink[at(line, i)] === 1
      if (dark) {
        if (start < 0) start = i
        last = i
      } else if (start >= 0 && i - last > gap) {
        if (last - start + 1 >= minLen) for (let k = start; k <= last; k++) ink[at(line, k)] = 0
        start = -1
      }
    }
  }
}

/**
 * 同じグループの答案を、ほかと似ていない順に並べる（字の形の平均から遠いものを先に）。
 * odd：特に外れているもの（グループの中の真ん中の近さより、margin 以上離れているもの）。3人以上のグループだけ
 */
export function oddFirst(ids: string[], featureOf: (id: string) => InkFeature | undefined, margin = 0.1): { order: string[]; odd: Set<string> } {
  const written = ids.filter(id => { const f = featureOf(id); return f && !f.blank })
  const odd = new Set<string>()
  if (written.length < 3) return { order: ids, odd }
  const dim = featureOf(written[0])!.vec.length
  const mean = new Float32Array(dim)
  for (const id of written) { const v = featureOf(id)!.vec; for (let i = 0; i < dim; i++) mean[i] += v[i] }
  const norm = Math.sqrt(mean.reduce((a, x) => a + x * x, 0)) || 1
  const sim = new Map(written.map(id => {
    const v = featureOf(id)!.vec
    let d = 0
    for (let i = 0; i < dim; i++) d += v[i] * mean[i]
    return [id, d / norm] as const
  }))
  const sorted = [...sim.values()].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  for (const [id, v] of sim) if (v < median - margin) odd.add(id)
  // 何も書かれていない答案は最後に
  const order = [...written].sort((a, b) => sim.get(a)! - sim.get(b)!).concat(ids.filter(id => !sim.has(id)))
  return { order, odd }
}

/**
 * 薄い鉛筆の字も拾うための、字とみなす暗さ（「何も書かれていないか」を調べるときに使う）。
 * 解答欄の中の紙の地の明るさ（いちばん多い明るさ）を測り、それより少しでも暗ければ字とみなす。
 * いつもの暗さ（DARK）より明るい線も拾うが、紙の汚れを拾いすぎないよう、地より FAINT_GAP 以上暗いものだけ
 */
export function faintDark(img: RgbaLike, inset: number): number {
  const x0 = Math.min(inset, img.width >> 2), y0 = Math.min(inset, img.height >> 2)
  const hist = new Array<number>(256).fill(0)
  for (let y = y0; y < img.height - y0; y++) {
    for (let x = x0; x < img.width - x0; x++) {
      const i = (y * img.width + x) * 4
      hist[(img.data[i] * 77 + img.data[i + 1] * 150 + img.data[i + 2] * 29) >> 8]++
    }
  }
  const paper = hist.indexOf(Math.max(...hist))
  return Math.max(DARK, Math.min(FAINT_MAX, paper - FAINT_GAP))
}
const FAINT_GAP = 45
const FAINT_MAX = 215
