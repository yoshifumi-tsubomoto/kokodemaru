// スキャンした正答例（文字のデータがない。共通テストなど印刷物で届くもの）を読み込む：
// 向きを4通り試し、外枠で傾きを直して、罫線から解答欄を見つける。いちばん多く見つかった向きを使う
import { binarize } from '../core/gray'
import { rotateImage } from '../core/rotate'
import { straighten } from '../core/straighten'
import { analyzeScannedTemplate } from '../core/template'
import type { Template } from '../core/types'
import { renderPage, type PdfDoc } from '../pdf/browser'

/** 文字のデータがほとんどないPDF（スキャンしたもの）か */
export const looksScanned = (items: { str: string }[]) => items.filter(it => it.str.trim()).length < 10

export async function analyzeScannedKey(doc: PdfDoc, scale: number, rotation?: number): Promise<{ template: Template; png: Blob }> {
  const r = await renderPage(doc, 1, scale)
  const src = { width: r.rgba.width, height: r.rgba.height, data: r.rgba.data }
  // 横向きに置いてスキャンすることが多いので、そのままの次に90°・270°、最後に180°を試す
  let best: { template: Template; rgba: ReturnType<typeof straighten>['rgba'] } | null = null
  for (const q of rotation === undefined ? [0, 1, 3, 2] : [rotation]) {
    const s = straighten(rotateImage(src, q, 4))
    const odd = q % 2 === 1
    try {
      const t = analyzeScannedTemplate({
        gray: s.gray, bin: binarize(s.gray), scale,
        pageWidth: odd ? r.pageHeight : r.pageWidth, pageHeight: odd ? r.pageWidth : r.pageHeight,
      })
      if (!best || t.questions.length > best.template.questions.length) best = { template: { ...t, rotation: q }, rgba: s.rgba }
    } catch { /* この向きでは外枠が見つからない */ }
  }
  if (!best) throw new Error('解答用紙の外枠が見つかりませんでした。外枠が全部写るようにスキャンし直してください')
  const canvas = new OffscreenCanvas(best.rgba.width, best.rgba.height)
  canvas.getContext('2d')!.putImageData(new ImageData(best.rgba.data as Uint8ClampedArray<ArrayBuffer>, best.rgba.width, best.rgba.height), 0, 0)
  return { template: best.template, png: await canvas.convertToBlob({ type: 'image/png' }) }
}
