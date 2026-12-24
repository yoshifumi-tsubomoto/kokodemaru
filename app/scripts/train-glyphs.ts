// 記号問題の読み取りに使う小さなネットを学習する（開発用。結果は src/assets/glyph-model.json）
// Windows に入っている書体の字を、傾き・太さ・ゆがみ・かすれを変えて手書きに似せ、解答欄の画像にして学習する。
//   npx tsx scripts/train-glyphs.ts          … 一部の書体を外して学習し、外した書体で精度を確かめる
//   npx tsx scripts/train-glyphs.ts --save   … すべての書体で学習して保存する
//   --etl <フォルダ> を付けると、ETL文字データベース（ETL1・ETL6 を展開したフォルダ）の手書き文字も使う。
//   ETL の書き手の約1割は学習に使わず、本物の手書きでの精度を確かめるのに使う
//   --digits を付けると、答案の「番」の欄を読むための数字（0〜9）だけのモデルを、書体だけで学習する（src/assets/digit-model.json）
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { writeFileSync } from 'node:fs'
import { decodeModel, encodeModel, forward, GLYPH_DIM, glyphFeature, readGlyph, unitHidden, HIGH, type Exemplar, type GlyphModel } from '../src/core/glyph'
import { CROP_MARGIN } from '../src/core/types'
import { existsSync, readFileSync } from 'node:fs'
import { ETL_H, ETL_W, readEtl, type EtlSample } from './etl'

const SAVE = process.argv.includes('--save')
/** 作った見本の画像を確かめる（--peek 出力先.png） */
const PEEK = process.argv[process.argv.indexOf('--peek') + 1] && process.argv.includes('--peek') ? process.argv[process.argv.indexOf('--peek') + 1] : ''
const peeks: { width: number; height: number; data: Uint8ClampedArray }[] = []
const SCALE = 150 / 72
const MARGIN = Math.round(CROP_MARGIN * SCALE)
const INSET = Math.round((CROP_MARGIN + 2.5) * SCALE)

const KATAKANA = [...'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン']
const UPPER = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const LOWER = [...'abcdefghijklmnopqrstuvwxyz']
const CIRCLED = Array.from({ length: 20 }, (_, k) => String.fromCharCode(0x2460 + k))
const DIGITS_MODE = process.argv.includes('--digits')
const DIGITS = [...'0123456789']
const SETS = DIGITS_MODE ? [DIGITS] : [KATAKANA, UPPER, LOWER, CIRCLED]
const CLASSES = SETS.flat()
const OUT = DIGITS_MODE ? 'src/assets/digit-model.json' : 'src/assets/glyph-model.json'

// 数字のモデルは書体だけで学習する（ETL は使わない。公開版にも入れられるように）
const ETL_DIR = !DIGITS_MODE && process.argv.includes('--etl') ? process.argv[process.argv.indexOf('--etl') + 1] : ''
/** 手書き（ETL）の字：学習用と、確かめる用（用紙の番号の下1桁が0の書き手） */
const etlTrain = new Map<string, EtlSample[]>(), etlTest = new Map<string, EtlSample[]>()
if (ETL_DIR) {
  const want = new Set([...KATAKANA, ...UPPER])
  for (const name of ['ETL1', 'ETL6']) {
    for (const [ch, list] of readEtl(`${ETL_DIR}/${name}`, want, name)) {
      for (const smp of list) {
        const m = smp.sheet % 10 === 0 ? etlTest : etlTrain
        m.set(ch, [...(m.get(ch) ?? []), smp])
      }
    }
  }
  console.log(`ETL：学習用 ${[...etlTrain.values()].reduce((a, l) => a + l.length, 0)}字、確かめる用 ${[...etlTest.values()].reduce((a, l) => a + l.length, 0)}字`)
}

// 書体（日本語の書体は全部の文字、英字だけの書体は英字だけ）。holdout は確かめるときに学習から外す
const F = 'C:/Windows/Fonts/'
const JP: [string, string, boolean?][] = [
  ['UDDigiKyokashoN-R.ttc', 'kyo-r'], ['UDDigiKyokashoN-B.ttc', 'kyo-b'], ['HGRKK.TTC', 'hg-kyo'],
  ['YuGothR.ttc', 'yug-r'], ['YuGothM.ttc', 'yug-m'], ['YuGothB.ttc', 'yug-b'], ['YuGothL.ttc', 'yug-l'],
  ['meiryo.ttc', 'meiryo'], ['meiryob.ttc', 'meiryo-b'], ['msgothic.ttc', 'msgothic'], ['BIZ-UDGothicR.ttc', 'biz-g'],
  ['BIZ-UDGothicB.ttc', 'biz-gb'], ['HGRGM.TTC', 'hg-gm'], ['HGRGE.TTC', 'hg-ge'], ['HGRSGU.TTC', 'hg-sgu'],
  ['HGRSKP.TTF', 'hg-pop'], ['HGRPP1.TTC', 'hg-pop2'], ['HGRSMP.TTF', 'hg-pres'], ['yumin.ttf', 'yumin'],
  ['msmincho.ttc', 'msmincho'], ['BIZ-UDMinchoM.ttc', 'biz-m'], ['HGRME.TTC', 'hg-me'],
  ['HGRPRE.TTC', 'hg-sei', true], ['HGRGY.TTC', 'hg-gyo', true],
]
const LATIN_ONLY: [string, string, boolean?][] = [
  ['segoesc.ttf', 'segoesc'], ['segoescb.ttf', 'segoescb'], ['segoeprb.ttf', 'segoeprb'], ['comic.ttf', 'comic'],
  ['comicbd.ttf', 'comicbd'], ['mvboli.ttf', 'mvboli'], ['arial.ttf', 'arial'], ['calibri.ttf', 'calibri'],
  ['tahoma.ttf', 'tahoma'], ['verdana.ttf', 'verdana'], ['georgia.ttf', 'georgia'], ['times.ttf', 'times'],
  ['Gabriola.ttf', 'gabriola'],
  ['Inkfree.ttf', 'inkfree', true], ['segoepr.ttf', 'segoepr', true],
]
for (const [file, alias] of [...JP, ...LATIN_ONLY]) GlobalFonts.registerFromPath(F + file, alias)

function fontsFor(ch: string, holdout: boolean): string[] {
  const latin = /[A-Za-z0-9]/.test(ch)
  const list = latin ? [...JP, ...LATIN_ONLY] : JP
  return list.filter(f => SAVE || !!f[2] === holdout).map(f => f[1])
}

// ---- 乱数（毎回同じ結果になるように種を決める）
let seed = 12345
function rand() {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const between = (a: number, b: number) => a + rand() * (b - a)
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand())

// ---- 字を描く（96×96、黒の濃さ 0〜1）
const G = 96
const glyphCanvas = createCanvas(G, G)
const gctx = glyphCanvas.getContext('2d')
function renderGlyph(ch: string, font: string): Float32Array {
  gctx.fillStyle = '#fff'
  gctx.fillRect(0, 0, G, G)
  gctx.fillStyle = '#000'
  gctx.strokeStyle = '#000'
  gctx.font = `56px "${font}"`
  gctx.textAlign = 'center'
  gctx.textBaseline = 'middle'
  gctx.fillText(ch, G / 2, G / 2)
  const bold = rand()
  if (bold < 0.35) { gctx.lineWidth = between(1, 4); gctx.strokeText(ch, G / 2, G / 2) }
  const d = gctx.getImageData(0, 0, G, G).data
  const a = new Float32Array(G * G)
  for (let i = 0; i < a.length; i++) a[i] = 1 - d[i * 4] / 255
  return a
}

/** ETL の手書きの字を、書体の字と同じくらいの大きさで 96×96 の中央に置く */
function renderEtl(smp: EtlSample): Float32Array {
  const a = new Float32Array(G * G)
  const sc = 1.15
  const ox = (G - ETL_W * sc) / 2, oy = (G - ETL_H * sc) / 2
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const sx = (x - ox) / sc, sy = (y - oy) / sc
    const ix = Math.floor(sx), iy = Math.floor(sy)
    if (ix < 0 || iy < 0 || ix >= ETL_W - 1 || iy >= ETL_H - 1) continue
    const tx = sx - ix, ty = sy - iy
    const p = (xx: number, yy: number) => { const v = smp.ink[yy * ETL_W + xx]; return v < 0.25 ? 0 : v } // 地のざらつきは消す
    a[y * G + x] = (p(ix, iy) * (1 - tx) + p(ix + 1, iy) * tx) * (1 - ty) + (p(ix, iy + 1) * (1 - tx) + p(ix + 1, iy + 1) * tx) * ty
  }
  return a
}

function blurG(a: Float32Array, r: number): Float32Array {
  if (r <= 0) return a
  let cur = a
  for (let pass = 0; pass < r; pass++) {
    const out = new Float32Array(G * G)
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      let s = 0, n = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx
        if (yy >= 0 && yy < G && xx >= 0 && xx < G) { s += cur[yy * G + xx]; n++ }
      }
      out[y * G + x] = s / n
    }
    cur = out
  }
  return cur
}

/** 手書き風に崩した字を、解答欄の切り抜き（RGBA）にして返す */
function sample(ch: string, font: string | EtlSample) {
  const src = typeof font === 'string' ? blurG(renderGlyph(ch, font), Math.floor(rand() * 3)) : blurG(renderEtl(font), Math.floor(rand() * 2))
  const thr = between(0.25, 0.7) // 低いほど線が太くなる

  const boxW = Math.round(between(60, 260)), boxH = Math.round(between(42, 78))
  const W = boxW + 2 * MARGIN, H = boxH + 2 * MARGIN
  const charH = Math.max(18, between(0.5, 0.95) * boxH)
  const s = charH / 56
  const sx = s * between(0.85, 1.15), sy = s * between(0.85, 1.15)
  const rot = gauss() * 0.09, shear = gauss() * 0.12
  const half = charH * 0.6
  const cx = MARGIN + between(Math.min(half + 4, boxW / 2), Math.max(boxW / 2, boxW - half - 4))
  const cy = MARGIN + boxH / 2 + gauss() * boxH * 0.08
  // 出力の座標 → 字の座標（逆向きの変換）
  const cos = Math.cos(rot), sin = Math.sin(rot)
  // ゆがみ：粗い格子のずれをなめらかにつなぐ
  const GR = 4
  const dispX = Array.from({ length: (GR + 1) ** 2 }, () => gauss() * 2.2)
  const dispY = Array.from({ length: (GR + 1) ** 2 }, () => gauss() * 2.2)
  const disp = (gx: number, gy: number, arr: number[]) => {
    const fx = Math.max(0, Math.min(GR - 1e-6, (gx / G) * GR)), fy = Math.max(0, Math.min(GR - 1e-6, (gy / G) * GR))
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy
    const at = (x: number, y: number) => arr[y * (GR + 1) + x]
    return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty
  }
  const sampleSrc = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= G - 1 || y >= G - 1) return 0
    const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy
    const p = (xx: number, yy: number) => src[yy * G + xx]
    return (p(ix, iy) * (1 - tx) + p(ix + 1, iy) * tx) * (1 - ty) + (p(ix, iy + 1) * (1 - tx) + p(ix + 1, iy + 1) * tx) * ty
  }

  const bg = between(225, 255), inkGray = between(15, 110), noise = between(0, 10)
  const data = new Uint8ClampedArray(W * H * 4)
  const reach = charH * 1.4 // 字が届く範囲（その外は背景だけ）
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const n = (rand() - 0.5) * 3.4 * noise
      if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach) { data[i] = data[i + 1] = data[i + 2] = bg + n; data[i + 3] = 255; continue }
      // 回転・ずらし・拡大の逆
      let u = x - cx, v = y - cy
      const ru = cos * u + sin * v, rv = -sin * u + cos * v
      u = ru - shear * rv
      v = rv
      let gx = u / sx + G / 2, gy = v / sy + G / 2
      gx += disp(gx, gy, dispX); gy += disp(gx, gy, dispY)
      const val = sampleSrc(gx, gy)
      const inkV = Math.max(0, Math.min(1, (val - thr) / 0.12 + 0.5))
      const g = bg - inkV * (bg - inkGray) + n
      data[i] = data[i + 1] = data[i + 2] = g
      data[i + 3] = 255
    }
  }
  // 解答欄の枠線
  const lw = rand() < 0.5 ? 1 : 2, lg = between(0, 90)
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue
      const i = (y * W + x) * 4
      data[i] = data[i + 1] = data[i + 2] = lg
    }
  }
  line(MARGIN, MARGIN, W - MARGIN, MARGIN + lw - 1)
  line(MARGIN, H - MARGIN - lw, W - MARGIN, H - MARGIN - 1)
  line(MARGIN, MARGIN, MARGIN + lw - 1, H - MARGIN)
  line(W - MARGIN - lw, MARGIN, W - MARGIN - 1, H - MARGIN)
  // ごみ（小さな点）
  if (rand() < 0.15) for (let k = 0; k < 3; k++) {
    const px = Math.floor(between(MARGIN, W - MARGIN)), py = Math.floor(between(MARGIN, H - MARGIN))
    line(px, py, px + 1, py + 1)
  }
  if (PEEK) peeks.push({ width: W, height: H, data })
  return glyphFeature({ width: W, height: H, data }, INSET)
}

function makeSet(perClass: number, holdout: boolean) {
  const xs: Float32Array[] = [], ys: number[] = []
  CLASSES.forEach((ch, c) => {
    const fonts = fontsFor(ch, holdout)
    if (!fonts.length) return
    const hand = etlTrain.get(ch) ?? []
    for (let k = 0; k < perClass; k++) {
      const g = sample(ch, hand.length && k % 10 < 7 ? hand[Math.floor(rand() * hand.length)] : fonts[k % fonts.length])
      if (g.blank) continue
      xs.push(g.vec)
      ys.push(c)
    }
  })
  return { xs, ys }
}

// ---- 学習（隠れ層1つのネット、Adam）
function train(xs: Float32Array[], ys: number[], hidden: number, epochs: number): GlyphModel {
  const D = GLYPH_DIM, C = CLASSES.length, n = xs.length
  const mean = new Float32Array(D), std = new Float32Array(D)
  for (const x of xs) for (let i = 0; i < D; i++) mean[i] += x[i] / n
  for (const x of xs) for (let i = 0; i < D; i++) std[i] += (x[i] - mean[i]) ** 2 / n
  for (let i = 0; i < D; i++) std[i] = Math.sqrt(std[i]) + 1e-3
  const X = xs.map(x => x.map((v, i) => (v - mean[i]) / std[i]))

  const w1 = Float32Array.from({ length: hidden * D }, () => gauss() * Math.sqrt(2 / D)), b1 = new Float32Array(hidden)
  const w2 = Float32Array.from({ length: C * hidden }, () => gauss() * Math.sqrt(1 / hidden)), b2 = new Float32Array(C)
  const params = [w1, b1, w2, b2]
  const m1 = params.map(p => new Float32Array(p.length)), m2 = params.map(p => new Float32Array(p.length))
  const grads = params.map(p => new Float32Array(p.length))
  const B = 64, b1m = 0.9, b2m = 0.999
  let step = 0
  const idx = Array.from({ length: n }, (_, i) => i)
  const h = new Float32Array(hidden), mask = new Float32Array(hidden), dh = new Float32Array(hidden), logit = new Float32Array(C)
  for (let ep = 0; ep < epochs; ep++) {
    const lr = 2e-3 * 0.5 * (1 + Math.cos((Math.PI * ep) / epochs))
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]] }
    let loss = 0, correct = 0
    for (let bs = 0; bs < n; bs += B) {
      for (const g of grads) g.fill(0)
      const end = Math.min(n, bs + B)
      for (let k = bs; k < end; k++) {
        const x = X[idx[k]], y = ys[idx[k]]
        for (let j = 0; j < hidden; j++) {
          let s = b1[j]
          const row = j * D
          for (let i = 0; i < D; i++) s += w1[row + i] * x[i]
          mask[j] = s > 0 && rand() > 0.2 ? 1 / 0.8 : 0 // 隠れ層を2割ずつ休ませる（覚えすぎを防ぐ）
          h[j] = s * mask[j]
        }
        let mx = -Infinity
        for (let c = 0; c < C; c++) {
          let s = b2[c]
          const row = c * hidden
          for (let j = 0; j < hidden; j++) s += w2[row + j] * h[j]
          logit[c] = s
          if (s > mx) mx = s
        }
        let sum = 0
        for (let c = 0; c < C; c++) { logit[c] = Math.exp(logit[c] - mx); sum += logit[c] }
        let best = 0
        for (let c = 0; c < C; c++) { logit[c] /= sum; if (logit[c] > logit[best]) best = c }
        if (best === y) correct++
        loss -= Math.log(logit[y] + 1e-9)
        logit[y] -= 1
        dh.fill(0)
        for (let c = 0; c < C; c++) {
          const d = logit[c]
          grads[3][c] += d
          const row = c * hidden
          for (let j = 0; j < hidden; j++) { grads[2][row + j] += d * h[j]; dh[j] += d * w2[row + j] }
        }
        for (let j = 0; j < hidden; j++) {
          const d = dh[j] * mask[j]
          if (!d) continue
          grads[1][j] += d
          const row = j * D
          for (let i = 0; i < D; i++) grads[0][row + i] += d * x[i]
        }
      }
      step++
      const bc1 = 1 - b1m ** step, bc2 = 1 - b2m ** step
      params.forEach((p, pi) => {
        const g = grads[pi], a = m1[pi], v = m2[pi]
        const decay = pi === 0 || pi === 2 ? 1e-4 : 0
        for (let i = 0; i < p.length; i++) {
          const gi = g[i] / (end - bs) + decay * p[i]
          a[i] = b1m * a[i] + (1 - b1m) * gi
          v[i] = b2m * v[i] + (1 - b2m) * gi * gi
          p[i] -= (lr * (a[i] / bc1)) / (Math.sqrt(v[i] / bc2) + 1e-8)
        }
      })
    }
    console.log(`学習 ${ep + 1}/${epochs}：損失 ${(loss / n).toFixed(3)}、正解率 ${((100 * correct) / n).toFixed(1)}%`)
  }
  return { classes: CLASSES, hidden, mean, std, w1, b1, w2, b2 }
}

/** 実際の選択肢（ア〜エ、正答がそれより後ろなら正答まで）で読んだときの精度 */
function evaluate(model: GlyphModel, xs: Float32Array[], ys: number[], exemplars: Exemplar[] = [], label = '') {
  let ok = 0, high = 0, highOk = 0, total = 0
  const confusions = new Map<string, number>()
  xs.forEach((vec, k) => {
    const ch = CLASSES[ys[k]]
    const set = SETS.find(s => s.includes(ch))!
    const i = set.indexOf(ch)
    // 正答がこの字のときの選択肢と、この字が誤答として書かれるとき（ア〜エ）の両方を試す
    const choices = DIGITS_MODE ? set : set.slice(0, Math.max(4, i + 1))
    const r = readGlyph(model, { blank: false, wide: false, vec }, choices, exemplars)
    total++
    if (r.label === ch) ok++
    else confusions.set(`${ch}→${r.label}`, (confusions.get(`${ch}→${r.label}`) ?? 0) + 1)
    if (r.level === 'high') { high++; if (r.label === ch) highOk++ }
  })
  console.log(`${label}読み取り ${((100 * ok) / total).toFixed(1)}%（${total}字）／自信「高」${((100 * high) / total).toFixed(1)}% のうち正しい ${((100 * highOk) / Math.max(1, high)).toFixed(2)}%`)
  console.log('  よくある読み違い：' + [...confusions].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k}×${v}`).join(' '))
}

if (PEEK) {
  for (const ch of DIGITS_MODE ? DIGITS : ['ア', 'イ', 'ウ', 'エ', 'A', 'B', 'b', '③']) for (let k = 0; k < 6; k++) { const f = fontsFor(ch, false); sample(ch, f[Math.floor(rand() * f.length)]) }
  const cw = 340, ch = 110, cols = 6
  const out = createCanvas(cw * cols, ch * Math.ceil(peeks.length / cols))
  const octx = out.getContext('2d')
  peeks.forEach((im, k) => {
    const id = octx.createImageData(im.width, im.height)
    id.data.set(im.data)
    octx.putImageData(id, (k % cols) * cw, Math.floor(k / cols) * ch)
  })
  writeFileSync(PEEK, out.toBuffer('image/png'))
  process.exit(0)
}
if (process.argv.includes('--eval-only') && etlTest.size) {
  // 保存したモデルを、本物の手書きで確かめるだけ（4択の問題＝ア〜エ・A〜D の字だけでも）
  const m = decodeModel(JSON.parse(readFileSync('src/assets/glyph-model.json', 'utf8')))
  const xs: Float32Array[] = [], ys: number[] = [], x4: Float32Array[] = [], y4: number[] = []
  for (const [ch, list] of etlTest) for (const smp of list.slice(0, 60)) {
    const g = sample(ch, smp)
    if (g.blank) continue
    xs.push(g.vec); ys.push(CLASSES.indexOf(ch))
    if ('アイウエABCD'.includes(ch)) { x4.push(g.vec); y4.push(CLASSES.indexOf(ch)) }
  }
  evaluate(m, xs, ys, [], '本物の手書き（すべての字）：')
  evaluate(m, x4, y4, [], '本物の手書き（4択：ア〜エ・A〜D）：')
  process.exit(0)
}
const t0 = Date.now()
const trainSet = makeSet(DIGITS_MODE ? (SAVE ? 1600 : 1400) : SAVE ? 420 : 360, false)
console.log(`見本 ${trainSet.xs.length}字を作りました（${((Date.now() - t0) / 1000).toFixed(0)}秒）`)
const model = decodeModel(encodeModel(train(trainSet.xs, trainSet.ys, DIGITS_MODE ? 128 : 192, SAVE ? 24 : 20)))
evaluate(model, trainSet.xs.slice(0, 4000), trainSet.ys.slice(0, 4000), [], '学習に使った字：')
if (!SAVE) {
  const test = makeSet(DIGITS_MODE ? 200 : 60, true)
  evaluate(model, test.xs, test.ys, [], '学習に使っていない書体：')
  // その学校の字の見本（先生が採点した答案）があるときを試す：各字の最初の5つを見本に、残りを読む
  const exemplars: Exemplar[] = [], restX: Float32Array[] = [], restY: number[] = []
  const used = new Map<number, number>()
  test.xs.forEach((x, k) => {
    const c = test.ys[k]
    if ((used.get(c) ?? 0) < 5) { used.set(c, (used.get(c) ?? 0) + 1); exemplars.push({ label: CLASSES[c], h: unitHidden(forward(model, x).h) }) }
    else { restX.push(x); restY.push(c) }
  })
  evaluate(model, restX, restY, [], '見本なし（同じ字）：')
  evaluate(model, restX, restY, exemplars, '見本5つずつ：')
  // 正答の字にだけ見本があるとき（〇をつけた答案だけが見本になる、よくある場合）
  if (!DIGITS_MODE) {
    const answerOnly = exemplars.filter(e => ['ウ', 'B', 'b', '③'].includes(e.label))
    evaluate(model, restX, restY, answerOnly, '正答（ウ・B・b・③）だけに見本：')
  }
}
if (etlTest.size) {
  const xs: Float32Array[] = [], ys: number[] = []
  for (const [ch, list] of etlTest) {
    for (const smp of list.slice(0, 60)) {
      const g = sample(ch, smp)
      if (g.blank) continue
      xs.push(g.vec)
      ys.push(CLASSES.indexOf(ch))
    }
  }
  evaluate(model, xs, ys, [], '本物の手書き（学習に使っていない書き手）：')
  const old = 'src/assets/glyph-model.json'
  if (existsSync(old)) evaluate(decodeModel(JSON.parse(readFileSync(old, 'utf8'))), xs, ys, [], '　〃　書体だけで学習した今のモデル：')
}
if (SAVE) {
  const file = encodeModel(model)
  writeFileSync(OUT, JSON.stringify(file))
  console.log(`保存しました：${OUT}（${(JSON.stringify(file).length / 1024).toFixed(0)}KB）、自信「高」の基準 ${HIGH}`)
}
