// 採点画面で使う：解答欄の切り抜き画像から、字の形の特徴を取り出す（端末の中だけで計算）
// ・似ている答案をまとめるための特徴（inkFeature）
// ・記号問題の1文字を読むための特徴（glyphFeature）
import { cleanInk, faintDark, inkAmount, inkFeature, type InkFeature } from '../core/similarity'
import { splitColumns } from '../core/multi'
import { glyphFeature, type Glyph } from '../core/glyph'
import { erasePrinted } from '../core/printed'
import { CROP_MARGIN, type Question, type Template } from '../core/types'
import { cropRegion } from '../screens/shared'
import { imageKey, imageUrl } from '../store/images'

const SCALE = 150 / 72
/** 切り抜きの余白に加えて、解答欄の枠線の分（2.5pt）も除いて比べる */
export const INSET = Math.round((CROP_MARGIN + 2.5) * SCALE)

export async function imageDataOf(url: string): Promise<ImageData> {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob())
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/** 画像の URL ごとに一度だけ計算する（切り抜きを作り直すと URL が変わるので計算し直される） */
function cached<T>(fn: (img: ImageData) => T, empty: () => T) {
  const cache = new Map<string, Promise<T>>()
  return (sheetId: string, qno: number): Promise<T> => {
    const url = imageUrl(imageKey.answer(sheetId, qno))
    if (!url) return Promise.resolve(empty())
    let hit = cache.get(url)
    if (!hit) {
      hit = imageDataOf(url).then(fn)
      hit.catch(() => cache.delete(url))
      cache.set(url, hit)
    }
    return hit
  }
}

const featureOf = cached<InkFeature>(img => inkFeature(img, INSET), () => ({ blank: true, vec: new Float32Array(0), aspect: 0 }))

/** 字の量（薄い鉛筆の字も拾う暗さで調べる。0 なら何も書かれていない。「無答」と決めてよいかに使うので、見落とさない側に倒す） */
const amountOf = cached<number>(img => inkAmount(img, INSET, faintDark(img, INSET)), () => 0)

/** 答案ごとの字の形の特徴（並びは sheetIds と同じ） */
export function loadFeatures(sheetIds: string[], qno: number): Promise<InkFeature[]> {
  return Promise.all(sheetIds.map(id => featureOf(id, qno)))
}

/** 記号を読むための特徴（画像がなければ null） */
export const glyphOf = cached<Glyph | null>(img => glyphFeature(img, INSET), () => null)

const glyphCache = new Map<string, Promise<Glyph | null>>()

/**
 * 記号を読むための特徴。解答欄に文字（「最も少ないもの」「記号」など）が印刷されている問題は、その文字を消してから取る
 * （印刷の文字まで字の形に入ると、手書きの記号を読めなくなるため）
 */
export function glyphOfQuestion(sheetId: string, q: Question, template: Template): Promise<Glyph | null> {
  const tpl = q.printed?.length ? templatePixels() : null
  if (!tpl || !q.printed?.length) return glyphOf(sheetId, q.no)
  const url = imageUrl(imageKey.answer(sheetId, q.no))
  if (!url) return Promise.resolve(null)
  const printed = q.printed
  const key = `${url}|${JSON.stringify(printed)}`
  let hit = glyphCache.get(key)
  if (!hit) {
    const region = cropRegion(template, q.answerRect)
    hit = Promise.all([imageDataOf(url), tpl]).then(([img, page]) => {
      erasePrinted(img, page, region, printed)
      return glyphFeature(img, INSET)
    })
    hit.catch(() => glyphCache.delete(key))
    glyphCache.set(key, hit)
  }
  return hit
}

let templatePage: { url: string; p: Promise<ImageData> } | null = null
/** 正答例のページの画像（印刷の記号を消すのに使う） */
function templatePixels(): Promise<ImageData> | null {
  const url = imageUrl(imageKey.template)
  if (!url) return null
  if (templatePage?.url !== url) templatePage = { url, p: imageDataOf(url) }
  return templatePage.p
}

const amountCache = new Map<string, Promise<number>>()

/**
 * 答案ごとに、解答欄に何も書かれていないか（並びは sheetIds と同じ）。
 * 解答欄に記号（「B」「②」など）が印刷されている問題は、記号を消してから調べる（記号を字と数えないように）
 */
export function loadInkBlanks(sheetIds: string[], q: Question, template: Template): Promise<boolean[]> {
  return loadInkAmounts(sheetIds, q, template).then(ns => ns.map(n => n === 0))
}

/** 答案ごとの、解答欄に書かれた字の量（0 なら何も書かれていない。並びは sheetIds と同じ） */
export function loadInkAmounts(sheetIds: string[], q: Question, template: Template): Promise<number[]> {
  const tpl = q.printed?.length ? templatePixels() : null
  if (!tpl || !q.printed?.length) return Promise.all(sheetIds.map(id => amountOf(id, q.no)))
  const printed = q.printed
  const region = cropRegion(template, q.answerRect)
  return Promise.all(sheetIds.map(id => {
    const url = imageUrl(imageKey.answer(id, q.no))
    if (!url) return Promise.resolve(0)
    const key = `${url}|${JSON.stringify(printed)}`
    let hit = amountCache.get(key)
    if (!hit) {
      hit = Promise.all([imageDataOf(url), tpl]).then(([img, page]) => {
        erasePrinted(img, page, region, printed)
        return inkAmount(img, INSET, faintDark(img, INSET))
      })
      hit.catch(() => amountCache.delete(key))
      amountCache.set(key, hit)
    }
    return hit
  }))
}

const segCache = new Map<string, Promise<Glyph[]>>()

/**
 * 記号を順不同で複数答える問題：解答欄の字を、縦の切れ目で1文字ずつに分け、それぞれの字の特徴を返す（何も書かれていなければ []）。
 * 解答欄に印刷された記号（「①」など）の位置にある字は、生徒の答えではないので除く
 */
export function segmentGlyphsOf(sheetId: string, q: Question, template: Template): Promise<Glyph[]> {
  const url = imageUrl(imageKey.answer(sheetId, q.no))
  if (!url) return Promise.resolve([])
  const key = `${url}|${JSON.stringify(q.printed ?? [])}`
  let hit = segCache.get(key)
  if (!hit) {
    hit = imageDataOf(url).then(img => {
      const { ink, W, box } = cleanInk(img, INSET)
      if (!box) return []
      const ix = Math.min(INSET, img.width >> 2)
      const region = cropRegion(template, q.answerRect)
      const S = 150 / 72
      // 印刷の記号の横の範囲（切り抜きの画素の座標）
      const printedX = (q.printed ?? []).map(t => [(t.x - region.x) * S, (t.x + t.w - region.x) * S])
      return splitColumns(ink, W, box)
        .filter(seg => { const c = (seg.x0 + seg.x1) / 2 + ix; return !printedX.some(([a, b]) => c >= a && c <= b) })
        .map(seg => {
          // その1文字の範囲の外を白くして、1文字の問題と同じように特徴を取る
          const data = new Uint8ClampedArray(img.data)
          const left = seg.x0 + ix - 1, right = seg.x1 + ix + 1
          for (let y = 0; y < img.height; y++) {
            for (let x = 0; x < img.width; x++) {
              if (x >= left && x <= right) continue
              const i = (y * img.width + x) * 4
              data[i] = data[i + 1] = data[i + 2] = 255
            }
          }
          return glyphFeature({ width: img.width, height: img.height, data }, INSET)
        })
    })
    hit.catch(() => segCache.delete(key))
    segCache.set(key, hit)
  }
  return hit
}
