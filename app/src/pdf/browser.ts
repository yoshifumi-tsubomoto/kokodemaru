// ブラウザでPDFを読み込み、画像化と文字の取り出しを行う（ファイルは端末の外へ送らない）
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'
import { rgbaToGray, type GrayImage } from '../core/gray'
import type { TextItem } from '../core/types'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type PdfDoc = pdfjs.PDFDocumentProxy

/** JBIG2 などの画像を展開する部品の置き場所（vite.config.ts の pdfjsWasm で用意） */
const WASM_URL = new URL('pdfjs/wasm/', document.baseURI).href

export async function openPdfFile(file: File): Promise<PdfDoc> {
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: WASM_URL }).promise
}

export async function renderPage(doc: PdfDoc, pageNo: number, scale: number) {
  const page = await doc.getPage(pageNo)
  const vp = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(vp.width)
  canvas.height = Math.ceil(vp.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  // intent: 'print' にすると requestAnimationFrame を使わないため、
  // 別のタブを見ている間（画面が非表示の間）も読み込みが止まらない
  await page.render({ canvas, canvasContext: ctx, viewport: vp, intent: 'print' }).promise
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const base = page.getViewport({ scale: 1 })
  const gray: GrayImage = rgbaToGray(img.data, img.width, img.height)
  return { canvas, rgba: img, gray, pageWidth: base.width, pageHeight: base.height }
}

export async function textItems(doc: PdfDoc, pageNo: number): Promise<TextItem[]> {
  const page = await doc.getPage(pageNo)
  const H = page.getViewport({ scale: 1 }).height
  const tc = await page.getTextContent()
  const out: TextItem[] = []
  for (const it of tc.items) {
    if (!('str' in it) || !it.str.trim()) continue
    const [, , , , e, f] = it.transform
    out.push({ str: it.str, x: e, y: H - f - it.height, w: it.width, h: it.height, font: it.fontName })
  }
  return out
}
