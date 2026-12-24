// スキャンした問題用紙（文字のデータがない）の問題文を、Claude API で読む（初期設定で Claude API を選び、キーを入れた先生だけ）。
// A3 に2ページずつ並んだ用紙（楽譜綴じなど）は、左右に分けて送り、小さな字も読めるようにする
import { estimateCost, imageTokens, type ClaudeModel } from '../core/claudeRead'
import { openPdfFile, renderPage } from '../pdf/browser'
import { imageBlob, imageKey } from '../store/images'
import { checkBudget, loadClaudeKey, makeClient, readQuestionPaper } from './claudeClient'

/** Claude に送る画像の長い辺（画素）。これより大きい画像は、Claude 側で縮められる */
const LONG = 1568

/** 問題用紙のPDFを、送る画像（JPEG）にする。横長のページは左右の2枚に分ける */
export async function paperImages(file: File): Promise<{ jpeg: Blob; w: number; h: number }[]> {
  const doc = await openPdfFile(file)
  const out: { jpeg: Blob; w: number; h: number }[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const vp = page.getViewport({ scale: 1 })
    const halves = vp.width > vp.height ? 2 : 1
    // 分けたあとの1枚の長い辺が LONG になる大きさで描く
    const scale = LONG / Math.max(vp.width / halves, vp.height)
    const r = await renderPage(doc, p, scale)
    const w = Math.floor(r.canvas.width / halves), h = r.canvas.height
    for (let k = 0; k < halves; k++) {
      const c = new OffscreenCanvas(w, h)
      c.getContext('2d')!.drawImage(r.canvas, k * w, 0, w, h, 0, 0, w, h)
      out.push({ jpeg: await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }), w, h })
    }
  }
  return out
}

/** 費用の見積もり（ドル）。出力は問題文の一覧なので多めに見る */
export function paperCost(images: { w: number; h: number }[], model: ClaudeModel): number {
  return estimateCost(model, images.map(i => ({ image: imageTokens(i.w, i.h), kind: 'explain' as const, prompt: 20 })))
}

/** 解答用紙（正答例）の画像を、長い辺が LONG の JPEG にする（問題用紙に通し番号がないとき、大問・小問と通し番号を見比べるのに送る） */
export async function sheetImage(): Promise<{ jpeg: Blob; w: number; h: number } | null> {
  const page = await imageBlob(imageKey.template)
  if (!page) return null
  const bitmap = await createImageBitmap(page)
  const s = Math.min(1, LONG / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * s), h = Math.round(bitmap.height * s)
  const c = new OffscreenCanvas(w, h)
  c.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  return { jpeg: await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }), w, h }
}

/** 問題用紙の画像（と解答用紙の画像）を送り、「番号 問題文」の行で受け取る */
export async function readPaperWithClaude(images: { jpeg: Blob }[], sheet: { jpeg: Blob } | null, model: ClaudeModel, limitYen: number, prompt: string): Promise<string> {
  checkBudget(limitYen)
  const { text } = await readQuestionPaper(makeClient(loadClaudeKey()), model, images.map(i => i.jpeg), sheet?.jpeg ?? null, prompt)
  return text
}
