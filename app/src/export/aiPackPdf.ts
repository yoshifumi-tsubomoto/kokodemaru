// Gemini に渡す読み取り用PDF：解答欄の切り抜きを、通し番号を付けて縦に並べる（すべて端末の中で作る）。
// 名前・組・番・問題番号は入れない。どの欄が誰の答案かは、端末に残した対応表でしか分からない。
// 画像を作り直すと、ブラウザのタブが裏に回ったときにとても遅くなるので、答案の画像はそのまま入れ、
// 印刷の記号はその上に白い線を重ねて消す。確認用の欄も画像にせず、PDFに直接書く
import { packHeader, type AiPack } from '../core/term'
import { printedRuns, type Pixels } from '../core/printed'
import type { Template } from '../core/types'
import { cropRegion } from '../screens/shared'
import { cleanAnswerBlob } from '../screens/blankSheet'
import { fieldMasks } from '../core/privacy'
import { imageBlob, imageKey } from '../store/images'

const PAGE_W = 595, PAGE_H = 842 // A4 縦（ポイント）
const MARGIN = 36
const LABEL_W = 64 // 番号の列の幅
const MAX_H = 110 // 1欄の画像の高さの上限
const GAP = 8
const S = 150 / 72 // 切り抜き・正答例の画像は 150dpi（1ポイント＝S画素）
const CHECK_H = 34 // 確認用の欄の高さ（ポイント）
const BAND = 20 // 番号を書く帯の高さ（ポイント）
const CODE_W = 48 // 記号を書く所の幅（ポイント）
const DARKEN = 2 // 字を濃くするために重ねる回数

async function pixelsOf(blob: Blob): Promise<Pixels> {
  const bitmap = await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/** ページの画像から範囲（ポイント）を切り抜いて JPEG にする（確認用の欄に、正答例の解答欄を使うため） */
async function cropJpeg(px: Pixels, r: { x: number; y: number; w: number; h: number }): Promise<Blob> {
  const sx = Math.round(r.x * S), sy = Math.round(r.y * S), sw = Math.round(r.w * S), sh = Math.round(r.h * S)
  const src = new OffscreenCanvas(px.width, px.height)
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0)
  const out = new OffscreenCanvas(sw, sh)
  out.getContext('2d')!.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh)
  return out.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
}

export async function buildPackPdf(pack: AiPack, template: Template | null, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb, BlendMode } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.HelveticaBold)
  const small = await pdf.embedFont(StandardFonts.Helvetica)
  const maxW = PAGE_W - MARGIN * 2
  const questions = new Map((template?.questions ?? []).map(q => [q.no, q]))
  // 説明問題だけのPDFは、1ページに1欄にする（縦に長い答案を何枚も並べると、Gemini が番号と画像の組を取り違えるため）
  const answers = pack.items.filter(it => !it.check)
  const onePerPage = answers.length > 0 && answers.every(it => questions.get(it.qno)?.kind === 'explain')
  // 正答例のページの画像（印刷の記号を消すときだけ使う）
  let page0: Promise<Pixels | null> | null = null
  const templatePixels = () => (page0 ??= imageBlob(imageKey.template).then(b => (b ? pixelsOf(b) : null)))

  let page = pdf.addPage([PAGE_W, PAGE_H])
  // 1ページ目の上に、番号の範囲と個数（指示文はこれを見て、何個読めばよいかを知る）
  page.drawText(packHeader(pack), { x: MARGIN, y: PAGE_H - MARGIN - 16, size: 18, font })
  // 見出しと最初の欄の間をあけて、二重線で区切る（Gemini が最初の欄を見出しの一部とみなして読み飛ばさないように）
  page.drawLine({ start: { x: MARGIN, y: PAGE_H - MARGIN - 28 }, end: { x: PAGE_W - MARGIN, y: PAGE_H - MARGIN - 28 }, thickness: 1, color: rgb(0, 0, 0) })
  page.drawLine({ start: { x: MARGIN, y: PAGE_H - MARGIN - 31 }, end: { x: PAGE_W - MARGIN, y: PAGE_H - MARGIN - 31 }, thickness: 1, color: rgb(0, 0, 0) })
  let y = PAGE_H - MARGIN - 48
  const pages = [page]
  /** 今のページに置いた欄の数 */
  let onPage = 0
  const newPageIfNeeded = (h: number) => {
    if (y - h >= MARGIN + 14 && !(onePerPage && onPage > 0)) return
    page = pdf.addPage([PAGE_W, PAGE_H])
    pages.push(page)
    y = PAGE_H - MARGIN
    onPage = 0
  }
  const separator = (h: number) => {
    y -= h + GAP / 2
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) })
    y -= GAP / 2
  }

  /** 正答例の解答欄の切り抜き（確認用の欄に使う。問題ごとに1回だけ作る） */
  const keyJpg = new Map<number, Promise<Blob | null>>()
  const keyImage = (qno: number) => {
    let hit = keyJpg.get(qno)
    if (!hit) {
      const q = questions.get(qno)
      hit = q && template ? templatePixels().then(px => (px ? cropJpeg(px, cropRegion(template, q.answerRect)) : null)) : Promise.resolve(null)
      keyJpg.set(qno, hit)
    }
    return hit
  }
  /**
   * 番号と画像の組：画像のすぐ上の帯に番号を書き、帯と画像をまとめて枠で囲む
   * （上から下へ「番号 → その答案」の順に読めるので、Gemini が隣の画像と取り違えにくい）
   */
  const drawRow = async (id: string, code: string | undefined, jpg: ArrayBuffer, after?: (x: number, top: number, w: number, h: number, imgW: number) => void) => {
    const img = await pdf.embedJpg(jpg)
    const w0 = img.width / S, h0 = img.height / S
    // 1ページに1欄のときは、ページいっぱいまで大きくする
    const maxH = onePerPage ? PAGE_H - MARGIN * 2 - 80 - BAND : MAX_H
    const cw = code ? CODE_W : 0
    const sc = Math.min(onePerPage ? 1.6 : 1.2, (maxW - cw) / w0, maxH / h0)
    const w = Math.max(w0 * sc, 120) + cw, ih = h0 * sc
    newPageIfNeeded(BAND + ih)
    onPage++
    const left = MARGIN, x = left + cw
    page.drawRectangle({ x: left - 3, y: y - BAND - ih - 3, width: w + 6, height: BAND + ih + 3, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 1.2 })
    page.drawRectangle({ x: left - 3, y: y - BAND, width: w + 6, height: BAND, color: rgb(0.88, 0.88, 0.88) })
    page.drawText(id, { x: left + 4, y: y - BAND + 5, size: 14, font })
    // 記号：画像のすぐ左（同じ枠の中、間に線を入れない）。画像の高さの真ん中に置く
    if (code) page.drawText(code, { x: left + 2, y: y - BAND - Math.min(ih, 60) / 2 - 6, size: 15, font })
    page.drawImage(img, { x, y: y - BAND - ih, width: w0 * sc, height: ih })
    after?.(x, y - BAND, w0 * sc, ih, img.width)
    separator(BAND + ih + 4)
    return img
  }

  for (const [i, it] of pack.items.entries()) {
    onProgress?.(i + 1, pack.items.length)
    // 確認用の欄（正答例の画像）：答案と同じ形で並べる。答えは分かっているので、番号と画像のずれを見つけられる
    if (it.checkQ) {
      const blob = await keyImage(it.checkQ)
      if (blob) { await drawRow(it.id, it.code, await blob.arrayBuffer()); continue }
    }
    // 確認用の欄：答えの分かっている欄（番号と答案のずれを見つけるため）。「CHECK」と英単語を印刷する
    if (it.check) {
      newPageIfNeeded(CHECK_H)
      page.drawText(it.id, { x: MARGIN, y: y - CHECK_H / 2 - 6, size: 15, font })
      page.drawRectangle({ x: MARGIN + LABEL_W, y: y - CHECK_H, width: 300, height: CHECK_H, borderColor: rgb(0, 0, 0), borderWidth: 1 })
      page.drawText('CHECK', { x: MARGIN + LABEL_W + 8, y: y - CHECK_H / 2 - 4, size: 10, font: small })
      page.drawText(it.check, { x: MARGIN + LABEL_W + 60, y: y - CHECK_H / 2 - 7, size: 20, font })
      separator(CHECK_H)
      continue
    }
    const q = questions.get(it.qno)
    // 白紙の解答用紙があれば、印刷の線や記号を消して生徒の字だけにした画像を使う（組・番・氏名の欄も白くしてある）
    const cleaned = template && q ? await cleanAnswerBlob(template, it.sheetId, q) : null
    const blob = cleaned ?? await imageBlob(imageKey.answer(it.sheetId, it.qno))
    if (!blob) continue
    const tpl = !cleaned && template && q?.printed?.length ? await templatePixels() : null
    let drawn: { x: number; top: number; w: number; h: number; imgW: number } | null = null
    const img = await drawRow(it.id, it.code, await blob.arrayBuffer(), (x, top, w, h, imgW) => { drawn = { x, top, w, h, imgW } })
    const d = drawn as { x: number; top: number; w: number; h: number; imgW: number } | null
    if (!d) continue
    // 薄い鉛筆の字を濃くする：同じ画像を「乗算」で重ねる（白は白のまま、灰色の線だけが濃くなる。0.7 → 0.34）
    // （枠を描いた後なので、次の欄の位置は動いている。描いた位置 d を使う）
    for (let k = 0; k < DARKEN; k++) pages[pages.length - 1].drawImage(img, { x: d.x, y: d.top - d.h, width: d.w, height: d.h, blendMode: BlendMode.Multiply })
    // 解答欄に印刷された記号（「B」「②」など）を、印刷の線のある所だけ白い線で消す。AI が答えの一部として読まないように
    if (!cleaned && template && q?.printed?.length && tpl) {
      const k = d.w / d.imgW // 画素 → ポイント
      for (const r of printedRuns(tpl, cropRegion(template, q.answerRect), q.printed, img.width, img.height)) {
        // 上下左右に半画素ずつ重ねて塗る（細い線を並べただけだと、すきまに記号の輪郭がうっすら残る）
        pages[pages.length - 1].drawRectangle({ x: d.x + (r.x - 0.5) * k, y: d.top - (r.y + 1.5) * k, width: (r.w + 1) * k, height: 2 * k, color: rgb(1, 1, 1) })
      }
    }
    // 組・番・氏名・点数の欄と重なる所は白く塗る（名前などが写り込まないように）
    if (!cleaned && template && q) {
      const sc = d.w / cropRegion(template, q.answerRect).w // 答案のポイント → PDFのポイント
      for (const m of fieldMasks(template, q.answerRect)) {
        pages[pages.length - 1].drawRectangle({ x: d.x + m.x * sc, y: d.top - (m.y + m.h) * sc, width: m.w * sc, height: m.h * sc, color: rgb(1, 1, 1) })
      }
    }
  }
  pages.forEach((pg, k) => pg.drawText(`${pack.id}  ${k + 1}/${pages.length}`, { x: PAGE_W - MARGIN - 50, y: MARGIN / 2, size: 9, font: small, color: rgb(0.5, 0.5, 0.5) }))
  return pdf.save()
}
