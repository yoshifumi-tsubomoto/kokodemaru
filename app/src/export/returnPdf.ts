// 返却用PDF：位置補正した答案の画像に、〇✕△と合計点を赤で書き込む（すべて端末の中で作る）
import { LINE_WIDTH, notePolylines, type Annotation } from '../core/annotations'
import { getMark, scoreOf, type Mark } from '../core/grading'
import type { Question, Rect, Template } from '../core/types'
import { studentLabel, type Project, type Sheet, type Student } from '../state/project'
import { imageBlob, imageKey } from '../store/images'

const S = 150 / 72 // 答案の画像は 150dpi（1ポイント＝S画素）
const RED = 'rgba(220, 30, 30, 0.92)'
const FONT = '"Yu Gothic UI", "Yu Gothic", Meiryo, sans-serif'

export type WrongMark = 'cross' | 'check' | 'none'

export interface ReturnOptions {
  /** 不正解の印：✕ ／ ✓（レ点） ／ 書かない */
  wrong: WrongMark
  /** 点数の欄に合計点を書く */
  total: boolean
  /** 合計点の下に観点別の小計を書く */
  viewpoints: boolean
}

export const defaultReturnOptions: ReturnOptions = { wrong: 'cross', total: true, viewpoints: true }

/** 1つの解答欄に印を書く。印は欄の右寄りに、欄の高さに合わせた大きさで */
function drawMark(ctx: OffscreenCanvasRenderingContext2D, r: Rect, mark: Mark, opts: ReturnOptions) {
  const x = r.x * S, y = r.y * S, w = r.w * S, h = r.h * S
  const size = Math.min(h * 0.8, 46, w * 0.5)
  const cx = x + w - size * 0.75, cy = y + h / 2
  ctx.strokeStyle = RED
  ctx.fillStyle = RED
  ctx.lineWidth = Math.max(2.5, size * 0.1)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  if (mark.result === 'correct') {
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2)
    ctx.stroke()
  } else if (mark.result === 'wrong') {
    const d = size * 0.38
    if (opts.wrong === 'cross') {
      ctx.moveTo(cx - d, cy - d); ctx.lineTo(cx + d, cy + d)
      ctx.moveTo(cx + d, cy - d); ctx.lineTo(cx - d, cy + d)
      ctx.stroke()
    } else if (opts.wrong === 'check') {
      ctx.moveTo(cx - d, cy); ctx.lineTo(cx - d * 0.2, cy + d); ctx.lineTo(cx + d * 1.1, cy - d * 1.1)
      ctx.stroke()
    }
  } else {
    // 部分点：△と点数
    const d = size * 0.42
    ctx.moveTo(cx, cy - d); ctx.lineTo(cx + d, cy + d * 0.8); ctx.lineTo(cx - d, cy + d * 0.8); ctx.closePath()
    ctx.stroke()
    ctx.font = `bold ${Math.round(size * 0.62)}px ${FONT}`
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(mark.score ?? 0), cx - d - size * 0.12, cy + size * 0.05)
  }
}

/** 点数の欄（なければ外枠の右上）に、合計点と観点別の小計を書く */
function drawTotals(ctx: OffscreenCanvasRenderingContext2D, t: Template, sums: { total: number; max: number; k: number; kMax: number; th: number; thMax: number }, opts: ReturnOptions) {
  if (!opts.total) return
  const box = t.fields?.score ?? { x: t.frame[1].x - 100, y: Math.max(4, t.frame[1].y - 46), w: 96, h: 42 }
  const x = box.x * S, y = box.y * S, w = box.w * S, h = box.h * S
  const showSub = opts.viewpoints && h > 40 && (sums.kMax > 0 && sums.thMax > 0)
  const mainH = showSub ? h * 0.62 : h
  ctx.fillStyle = RED
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  const big = Math.round(Math.min(mainH * 0.75, w * 0.4))
  ctx.font = `bold ${big}px ${FONT}`
  const maxText = ` / ${sums.max}`
  ctx.font = `bold ${Math.round(big * 0.45)}px ${FONT}`
  const maxW = ctx.measureText(maxText).width
  ctx.fillText(maxText, x + w - 6, y + mainH * 0.6)
  ctx.font = `bold ${big}px ${FONT}`
  ctx.fillText(String(sums.total), x + w - 8 - maxW, y + mainH * 0.55)
  if (showSub) {
    ctx.font = `${Math.round(Math.min(h * 0.22, 16))}px ${FONT}`
    ctx.fillText(`知 ${sums.k}/${sums.kMax}　思 ${sums.th}/${sums.thMax}`, x + w - 6, y + mainH + (h - mainH) / 2)
  }
}

/** 先生の書き込み（コメント・波線）。画面と同じく赤で、文字は白で縁取って読みやすく */
function drawNotes(ctx: OffscreenCanvasRenderingContext2D, notes: Annotation[]) {
  for (const n of notes) {
    if (n.kind === 'text') {
      const px = n.size * S
      ctx.font = `${px}px ${FONT}`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.lineJoin = 'round'
      n.text.split('\n').forEach((line, i) => {
        const x = n.x * S, y = (n.y + i * n.size * 1.25) * S
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'
        ctx.lineWidth = Math.max(2, px * 0.22)
        ctx.strokeText(line, x, y)
        ctx.fillStyle = RED
        ctx.fillText(line, x, y)
      })
    } else {
      ctx.strokeStyle = RED
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      // 波線・二重線・矢印・手書きの線：画面と同じ折れ線で描く
      ctx.lineWidth = LINE_WIDTH[n.kind] * S
      for (const line of notePolylines(n)) line.forEach(([x, y], i) => (i ? ctx.lineTo(x * S, y * S) : ctx.moveTo(x * S, y * S)))
      ctx.stroke()
    }
  }
}

/** 1人分の返却用の答案画像（JPEG）を作る */
export async function renderReturnPage(project: Project, sheet: Sheet, opts: ReturnOptions): Promise<Blob> {
  const t = project.template!
  const page = await imageBlob(imageKey.page(sheet.id))
  if (!page) throw new Error(`${sheet.page}枚目の答案の画像が見つかりません。答案を読み込み直してください`)
  const bmp = await createImageBitmap(page)
  const canvas = new OffscreenCanvas(bmp.width, bmp.height)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()

  const sum = (qs: Question[]) => qs.reduce((s, q) => s + (scoreOf(getMark(project.marks, sheet.id, q.no), q.points) ?? 0), 0)
  const pts = (qs: Question[]) => qs.reduce((s, q) => s + q.points, 0)
  for (const q of t.questions) {
    const m = getMark(project.marks, sheet.id, q.no)
    if (m) drawMark(ctx, q.answerRect, m, opts)
  }
  drawNotes(ctx, project.annotations?.[sheet.id] ?? [])
  const k = t.questions.filter(q => q.viewpoint === 'knowledge'), th = t.questions.filter(q => q.viewpoint === 'thinking')
  drawTotals(ctx, t, { total: sum(t.questions), max: pts(t.questions), k: sum(k), kMax: pts(k), th: sum(th), thMax: pts(th) }, opts)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
}

/** 返却する答案（名簿の生徒に割り当て済みのもの）を名簿の順に */
export function returnTargets(project: Project, ordered: Sheet[]): { sheet: Sheet; student: Student }[] {
  const byId = new Map(project.students.map(s => [s.id, s]))
  return ordered.filter(s => s.studentId && byId.has(s.studentId)).map(s => ({ sheet: s, student: byId.get(s.studentId!)! }))
}

/** ファイル名：2年A組01番_氏名.pdf */
export function returnFileName(st: Student): string {
  const num = String(st.num).padStart(2, '0')
  const name = st.name.replace(/\s+/g, '')
  return `${st.grade ? `${st.grade}年` : ''}${st.cls}組${num}番_${name}.pdf`.replace(/[\\/:*?"<>|]/g, '_')
}

async function pagesToPdf(t: Template, jpgs: Blob[], title: string): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  for (const jpg of jpgs) {
    const img = await pdf.embedJpg(await jpg.arrayBuffer())
    const page = pdf.addPage([t.pageWidth, t.pageHeight])
    page.drawImage(img, { x: 0, y: 0, width: t.pageWidth, height: t.pageHeight })
  }
  return pdf.save()
}

/** 全員分を1つのPDFに（印刷用） */
export async function buildCombinedPdf(project: Project, targets: { sheet: Sheet; student: Student }[], opts: ReturnOptions,
  onProgress: (d: number, n: number) => void): Promise<Blob> {
  const jpgs: Blob[] = []
  for (const [i, { sheet }] of targets.entries()) {
    jpgs.push(await renderReturnPage(project, sheet, opts))
    onProgress(i + 1, targets.length)
  }
  const bytes = await pagesToPdf(project.template!, jpgs, project.title ?? '返却用答案')
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
}

/** 生徒ごとのPDFをZIPにまとめる（ファイル名は組・番・氏名） */
export async function buildPerStudentZip(project: Project, targets: { sheet: Sheet; student: Student }[], opts: ReturnOptions,
  onProgress: (d: number, n: number) => void): Promise<Blob> {
  const { zipSync } = await import('fflate')
  const files: Record<string, Uint8Array> = {}
  for (const [i, { sheet, student }] of targets.entries()) {
    const jpg = await renderReturnPage(project, sheet, opts)
    let name = returnFileName(student)
    for (let n = 2; files[name]; n++) name = name.replace(/(_\d+)?\.pdf$/, `_${n}.pdf`) // 同じ名前の答案が2枚あるとき
    files[name] = await pagesToPdf(project.template!, [jpg], `${project.title ?? ''} ${studentLabel(student)}`)
    onProgress(i + 1, targets.length)
  }
  // PDF はすでに圧縮されているので、ZIP では圧縮しない（速い）
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: 0 }]])))
  return new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}
