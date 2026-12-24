// 開発用: Node上でPDFを画像化・文字抽出する（ブラウザ版と同じ core を試すため）
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createCanvas } from '@napi-rs/canvas'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rgbaToGray } from '../src/core/gray'
import type { TextItem } from '../src/core/types'

export async function openPdf(path: string) {
  const data = new Uint8Array(readFileSync(path))
  // JBIG2 などの画像を展開する部品（これがないと手書きの一部が欠ける）
  return getDocument({ data, verbosity: 0, wasmUrl: pathToFileURL(resolve('node_modules/pdfjs-dist/wasm')).href + '/' }).promise
}

type Doc = Awaited<ReturnType<typeof openPdf>>

export async function renderPage(doc: Doc, pageNo: number, scale: number, intent: 'display' | 'print' = 'display') {
  const page = await doc.getPage(pageNo)
  const vp = page.getViewport({ scale })
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.render({ canvasContext: ctx as any, canvas: canvas as any, viewport: vp, intent }).promise
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const base = page.getViewport({ scale: 1 })
  return { gray: rgbaToGray(img.data, img.width, img.height), canvas, pageWidth: base.width, pageHeight: base.height }
}

export async function textItems(doc: Doc, pageNo: number): Promise<TextItem[]> {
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
