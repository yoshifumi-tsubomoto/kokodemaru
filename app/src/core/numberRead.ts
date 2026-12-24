// 答案の「番」の欄の手書きの数字を読み、スキャン順の割り当て（名簿の番）と合っているかを確かめる。
// 端末の中の小さなモデル（数字だけ。書体だけで学習）で読む。名前は読まない・外に出さない。
// 読み違いもあるので、はっきり違うと言えるときだけ「合わない」とする（割り当ての番号が分かっているので、それとの比べで決める）
import { forward, glyphFeature, type GlyphModel } from './glyph'
import { splitColumns } from './multi'
import { cleanInk, faintDark, type RgbaLike } from './similarity'

export interface DigitReading {
  /** 左から1字ずつ：いちばんありそうな数字と、0〜9 それぞれの確からしさ */
  digits: { label: string; prob: number; probs: number[] }[]
}

function softmax(v: Float32Array): number[] {
  const mx = Math.max(...v)
  const e = [...v].map(x => Math.exp(x - mx))
  const s = e.reduce((a, b) => a + b, 0)
  return e.map(x => x / s)
}

/** 欄の数字を読む。何も書いていなければ null */
export function readDigits(m: GlyphModel, img: RgbaLike, inset: number): DigitReading | null {
  let r = cleanInk(img, inset)
  if (!r.box) r = cleanInk(img, inset, faintDark(img, inset))
  if (!r.box) return null
  const segs = splitColumns(r.ink, r.W, r.box)
  if (!segs.length) return null
  const x0 = Math.min(inset, img.width >> 2)
  const digits = segs.map(seg => {
    // その字の列だけを残し、ほかは白くした画像で読む（大きさ・位置の扱いは記号の読み取りと同じ）
    const data = new Uint8ClampedArray(img.data)
    const left = seg.x0 + x0 - 1, right = seg.x1 + x0 + 1
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        if (x >= left && x <= right) continue
        const i = (y * img.width + x) * 4
        data[i] = data[i + 1] = data[i + 2] = 255
      }
    }
    const g = glyphFeature({ width: img.width, height: img.height, data }, inset)
    const probs = softmax(forward(m, g.vec).logits)
    const k = probs.indexOf(Math.max(...probs))
    return { label: m.classes[k], prob: probs[k], probs }
  })
  return { digits }
}

export type NumberVerdict = 'ok' | 'mismatch' | 'unsure' | 'blank'

/** 読んだ数字と、割り当てた生徒の番を比べる */
export function checkNumber(m: Pick<GlyphModel, 'classes'>, r: DigitReading | null, expected: number | null | undefined): { verdict: NumberVerdict; text: string } {
  if (!r) return { verdict: 'blank', text: '' }
  const text = r.digits.map(d => d.label).join('')
  if (expected === null || expected === undefined) return { verdict: 'unsure', text }
  const want = String(expected)
  if (text === want) return { verdict: 'ok', text }
  const sure = r.digits.every(d => d.prob >= 0.9)
  // 割り当ての番号として読める確からしさ（字の数が違えば、ほぼ 0）
  const pWant = r.digits.length === want.length
    ? want.split('').reduce((p, ch, k) => p * (r.digits[k].probs[m.classes.indexOf(ch)] ?? 0), 1)
    : 0
  // 字の数が違うときは、字がくっついた・欠けた読み違いのことが多いので「合わない」とは言わない
  return { verdict: sure && r.digits.length === want.length && pWant < 0.02 ? 'mismatch' : 'unsure', text }
}

/**
 * 割り当てのずれの見当：合わない答案が、隣の生徒の番として読めるとき、どこからずれているかを返す（スキャン順の番号）。
 * nums：スキャン順に、割り当てた生徒の番。reads：読んだ数字（合わない答案だけ数として）
 */
export function shiftStart(nums: (number | null)[], reads: (number | null)[], verdicts: NumberVerdict[]): number | null {
  for (let i = 0; i < nums.length; i++) {
    if (verdicts[i] !== 'mismatch' || reads[i] === null) continue
    // 次（または前）の生徒の番として読めて、その後ろにも同じ向きのずれが続く
    const dir = reads[i] === nums[i + 1] ? 1 : reads[i] === nums[i - 1] ? -1 : 0
    if (!dir) continue
    const next = i + 1 < nums.length && verdicts[i + 1] === 'mismatch' && reads[i + 1] === nums[i + 1 + dir]
    if (next) return i
  }
  return null
}
