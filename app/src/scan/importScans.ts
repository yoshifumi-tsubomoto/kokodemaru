// 答案スキャンPDFを読み込む。ページの画像化は画面側で行い、位置補正・切り抜きは
// 複数のワーカー（別スレッド）で並行して行う
import type { Quad } from '../core/homography'
import { rotateImage } from '../core/rotate'
import type { FieldKey, Rect, Template } from '../core/types'
import { openPdfFile, renderPage } from '../pdf/browser'
import type { Sheet } from '../state/project'
import { imageKey } from '../store/images'
import type { CropSpec, RecropJob, ScanJob, ScanResult } from './scanWorker'

const SCALE = 150 / 72

/** 外枠より上の、組・番・氏名が書かれた帯（組・番・氏名の欄が見つからないときの代わり） */
export function headerRect(t: Template): Rect {
  const [tl, tr] = t.frame
  const h = Math.min(45, tl.y)
  return { x: tl.x, y: tl.y - h, w: tr.x - tl.x, h }
}

/** 1枚の答案から作る切り抜きの一覧 */
function cropSpecs(t: Template, sheetId: string): CropSpec[] {
  const fields = (['cls', 'num', 'name'] as FieldKey[])
    .filter(k => t.fields?.[k])
    .map(k => ({ key: imageKey.field(sheetId, k), rect: t.fields![k]! }))
  return [
    ...(fields.length ? fields : [{ key: imageKey.header(sheetId), rect: headerRect(t) }]),
    ...t.questions.map(q => ({ key: imageKey.answer(sheetId, q.no), rect: q.answerRect })),
  ]
}

/** CPUの数に合わせたワーカーの集まり（Chromebookでも動くよう最大3つ） */
function workerPool() {
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1))
  const workers = Array.from({ length: n }, () =>
    new Worker(new URL('./scanWorker.ts', import.meta.url), { type: 'module' }))
  const idle = [...workers]
  const waiting: ((w: Worker) => void)[] = []
  const acquire = () => new Promise<Worker>(res => {
    const w = idle.pop()
    if (w) res(w)
    else waiting.push(res)
  })
  const release = (w: Worker) => {
    const next = waiting.shift()
    if (next) next(w)
    else idle.push(w)
  }
  /** 空いているワーカーで実行する（なければ空くまで待つ。メモリを使いすぎないように） */
  const run = async (prepare: () => Promise<{ job: ScanJob | RecropJob; transfer: Transferable[] }>) => {
    const worker = await acquire()
    const { job, transfer } = await prepare()
    return new Promise<ScanResult>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<ScanResult>) => { release(worker); resolve(e.data) }
      worker.onerror = ev => { release(worker); reject(new Error(ev.message || '答案の処理中にエラーが発生しました')) }
      worker.postMessage(job, transfer)
    })
  }
  return { run, terminate: () => workers.forEach(w => w.terminate()) }
}

/** スキャンした正答例から作ったテストでは、答案も正答例と同じ向きに回す */
function upright(r: { rgba: { width: number; height: number; data: Uint8ClampedArray } }, template: Template) {
  if (!template.rotation) return r
  return { rgba: rotateImage({ width: r.rgba.width, height: r.rgba.height, data: r.rgba.data }, template.rotation, 4) }
}

export interface ImportResult {
  sheets: Sheet[]
  images: [string, Blob][]
}

export async function importScans(
  file: File, template: Template, onProgress: (done: number, total: number) => void,
): Promise<ImportResult> {
  const doc = await openPdfFile(file)
  const outW = Math.round(template.pageWidth * SCALE), outH = Math.round(template.pageHeight * SCALE)
  const tplCorners = template.frame.map(p => ({ x: p.x * SCALE, y: p.y * SCALE })) as Quad
  const stamp = Date.now().toString(36)
  const total = doc.numPages
  const pool = workerPool()

  const sheets: Sheet[] = []
  const images: [string, Blob][] = []
  const pending: Promise<void>[] = []
  let done = 0
  try {
    for (let p = 1; p <= total; p++) {
      const id = `s${stamp}-${p}`
      // ページの画像化はワーカーが空いてから行う（先に全部画像化するとメモリが足りなくなる）
      let started!: () => void
      const ready = new Promise<void>(res => { started = res })
      pending.push(pool.run(async () => {
        const r = upright(await renderPage(doc, p, SCALE), template)
        started()
        const job: ScanJob = {
          type: 'scan', jobId: p, rgba: r.rgba.data.buffer as ArrayBuffer, width: r.rgba.width, height: r.rgba.height,
          tplCorners, outW, outH, scale: SCALE, pageKey: imageKey.page(id), crops: cropSpecs(template, id),
        }
        return { job, transfer: [job.rgba] }
      }).then(res => {
        sheets.push({ id, page: p, studentId: null, confidence: res.confidence, skewDeg: res.skewDeg })
        images.push(...res.images)
        onProgress(++done, total)
      }))
      await ready
    }
    await Promise.all(pending)
  } finally {
    pool.terminate()
  }
  sheets.sort((a, b) => a.page - b.page)
  return { sheets, images }
}

/**
 * スキャンした用紙（手書きの見本・スキャンした白紙の解答用紙）の1ページ目を、答案と同じように正答例の向きと位置へそろえる
 */
export async function alignScannedPage(file: File, template: Template): Promise<{ image: Blob; confidence: number; pages: number }> {
  const doc = await openPdfFile(file)
  const pool = workerPool()
  try {
    const res = await pool.run(async () => {
      const r = upright(await renderPage(doc, 1, SCALE), template)
      const job: ScanJob = {
        type: 'scan', jobId: 1, rgba: r.rgba.data.buffer as ArrayBuffer, width: r.rgba.width, height: r.rgba.height,
        tplCorners: template.frame.map(p => ({ x: p.x * SCALE, y: p.y * SCALE })) as Quad,
        outW: Math.round(template.pageWidth * SCALE), outH: Math.round(template.pageHeight * SCALE),
        scale: SCALE, pageKey: 'aligned', crops: [],
      }
      return { job, transfer: [job.rgba] }
    })
    return { image: res.images[0][1], confidence: res.confidence, pages: doc.numPages }
  } finally {
    pool.terminate()
  }
}

/** 解答欄の範囲を直したあと、保存してある答案全体の画像から切り抜きを作り直す */
export async function recropSheets(
  sheets: Sheet[], template: Template, pageBlob: (sheetId: string) => Promise<Blob | undefined>,
  onProgress: (done: number, total: number) => void,
): Promise<[string, Blob][]> {
  const pool = workerPool()
  const images: [string, Blob][] = []
  let done = 0
  try {
    await Promise.all(sheets.map((sh, i) => pool.run(async () => {
      const page = await pageBlob(sh.id)
      if (!page) throw new Error(`${sh.page}枚目の答案の画像が見つかりません。答案を読み込み直してください`)
      const job: RecropJob = { type: 'recrop', jobId: i, page, scale: SCALE, crops: cropSpecs(template, sh.id) }
      return { job, transfer: [] }
    }).then(res => {
      images.push(...res.images)
      onProgress(++done, sheets.length)
    })))
  } finally {
    pool.terminate()
  }
  return images
}
