// 白紙の解答用紙（答えを書いていないもの）の読み込みと、それを使った「生徒の字だけ」の切り抜き
import { blankMatch, cleanByBlank, searchRect } from '../core/blankDiff'
import type { Pixels } from '../core/printed'
import { fieldMasksIn } from '../core/privacy'
import { printedFromBlank } from '../core/template'
import type { Question, Template } from '../core/types'
import { openPdfFile, renderPage, textItems } from '../pdf/browser'
import { imageBlob, imageKey, saveImages } from '../store/images'
import { alignScannedPage } from '../scan/importScans'
import { cropRegion } from './shared'

const S = 150 / 72
/** 白紙と正答例の線がこれ以上合っていれば、白紙と比べる処理に使う */
const MATCH_OK = 0.9

async function pixelsOf(blob: Blob, sx?: number, sy?: number, sw?: number, sh?: number): Promise<Pixels> {
  const bitmap = sw && sh ? await createImageBitmap(blob, sx ?? 0, sy ?? 0, sw, sh) : await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(sw ?? bitmap.width, sh ?? bitmap.height)
  const ctx = canvas.getContext('2d')!
  // ページの外（透明）は白にする
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { width: img.width, height: img.height, data: img.data }
}

/**
 * 白紙の解答用紙のPDFを読み込む：解答欄に印刷された記号の位置と、ページの画像（白紙と比べる処理に使う）。
 * key：正答例のページの画像（線の位置が合っているかを確かめる）。持っていなければ保存してある画像を使う
 */
export async function loadBlankSheet(file: File, template: Template, key?: Pixels): Promise<{ template: Template; message: string }> {
  const doc = await openPdfFile(file)
  let questions = template.questions
  let page: Pixels, png: Blob
  if (template.scanned) {
    // スキャンした正答例のテスト：白紙もスキャンなので、答案と同じように正答例の向きと位置へそろえる（印刷の文字のデータはない）
    const a = await alignScannedPage(file, template)
    if (a.confidence < 0.5) {
      return { template, message: '白紙の解答用紙の外枠が見つからず、位置を合わせられませんでした。外枠が全部写るようにスキャンし直してください' }
    }
    png = a.image
    page = await pixelsOf(png)
  } else {
    const r = await renderPage(doc, 1, S)
    questions = printedFromBlank(template.questions, await textItems(doc, 1))
    png = await new Promise<Blob>(res => r.canvas.toBlob(b => res(b!), 'image/png'))
    page = { width: r.rgba.width, height: r.rgba.height, data: r.rgba.data }
  }
  await saveImages([[imageKey.blank, png]])
  blankCache = null
  const keyPx = key ?? await imageBlob(imageKey.template).then(b => (b ? pixelsOf(b) : null))
  const match = keyPx ? blankMatch(keyPx, page) : 0
  const ok = match >= MATCH_OK
  const marks = questions.filter(q => q.printed?.length).length
  return {
    template: { ...template, questions, blankLoaded: true, blankDiff: ok, blankMatch: Math.round(match * 1000) / 1000 },
    message: ok
      ? `白紙の解答用紙を読み込みました。AI に渡す画像は、印刷の線や記号を消して、生徒の字だけにします${marks ? `（記号の印刷された解答欄 ${marks}問）` : ''}`
      : `白紙の解答用紙を読み込みましたが、正答例と線の位置が合いません（${Math.round(match * 100)}%）。同じ版の白紙の解答用紙を選んでください（それまでは、印刷の記号の位置だけを使います）`,
  }
}

let blankCache: Promise<Pixels | null> | null = null
const blankPixels = () => (blankCache ??= imageBlob(imageKey.blank).then(b => (b ? pixelsOf(b) : null)))

/**
 * 白紙と比べて、生徒が書いた字だけを残した解答欄の画像（JPEG）。組・番・氏名・点数の欄と重なる所は白くする。
 * 白紙の解答用紙が入っていない（または線が合わない）ときは null
 */
export async function cleanAnswerBlob(template: Template, sheetId: string, q: Question): Promise<Blob | null> {
  if (!template.blankDiff) return null
  const [blank, pageBlob] = await Promise.all([blankPixels(), imageBlob(imageKey.page(sheetId))])
  if (!blank || !pageBlob) return null
  const crop = cropRegion(template, q.answerRect)
  const search = searchRect(crop, template.pageWidth, template.pageHeight)
  const area = await pixelsOf(pageBlob, Math.round(search.x * S), Math.round(search.y * S), Math.round(search.w * S), Math.round(search.h * S))
  const c = cleanByBlank(area, search, blank, crop, q.answerRect)
  const canvas = new OffscreenCanvas(c.pixels.width, c.pixels.height)
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(new Uint8ClampedArray(c.pixels.data), c.pixels.width, c.pixels.height), 0, 0)
  ctx.fillStyle = '#fff'
  for (const m of fieldMasksIn(template, c.rect)) ctx.fillRect(m.x * S, m.y * S, m.w * S, m.h * S)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
}
