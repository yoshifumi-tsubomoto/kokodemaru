// 答案1ページ分の重い処理（外枠検出・位置補正・切り抜き・圧縮）を画面とは別のスレッドで行う
import { detectFrame } from '../core/frame'
import { binarize, rgbaToGray } from '../core/gray'
import { homography, type Quad } from '../core/homography'
import { CROP_MARGIN as MARGIN, type Rect } from '../core/types'
import { warpImage } from '../core/warp'

export interface CropSpec { key: string; rect: Rect }

/** スキャンの1ページを補正して、答案全体と切り抜きを作る */
export interface ScanJob {
  type: 'scan'
  jobId: number
  rgba: ArrayBuffer
  width: number
  height: number
  /** テンプレートの外枠（出力画像の画素） */
  tplCorners: Quad
  outW: number
  outH: number
  scale: number
  /** 切り抜き（テンプレート座標＝ポイント） */
  crops: CropSpec[]
  pageKey: string
}

/** 補正済みの答案全体の画像から、切り抜きだけを作り直す（解答欄の範囲を直したとき） */
export interface RecropJob {
  type: 'recrop'
  jobId: number
  page: Blob
  scale: number
  crops: CropSpec[]
}

export interface ScanResult {
  jobId: number
  confidence: number
  skewDeg: number
  images: [string, Blob][]
}

function cropAll(page: OffscreenCanvas | ImageBitmap, scale: number, crops: CropSpec[]) {
  const W = page.width, H = page.height
  return Promise.all(crops.map(async c => {
    const r = c.rect
    const x = Math.max(0, Math.round((r.x - MARGIN) * scale)), y = Math.max(0, Math.round((r.y - MARGIN) * scale))
    const w = Math.min(W - x, Math.round((r.w + MARGIN * 2) * scale))
    const h = Math.min(H - y, Math.round((r.h + MARGIN * 2) * scale))
    const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h))
    canvas.getContext('2d')!.drawImage(page, x, y, w, h, 0, 0, w, h)
    return [c.key, await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })] as [string, Blob]
  }))
}

self.onmessage = async (e: MessageEvent<ScanJob | RecropJob>) => {
  const job = e.data
  if (job.type === 'recrop') {
    const bitmap = await createImageBitmap(job.page)
    const images = await cropAll(bitmap, job.scale, job.crops)
    bitmap.close()
    self.postMessage({ jobId: job.jobId, confidence: 1, skewDeg: 0, images } satisfies ScanResult)
    return
  }

  const data = new Uint8ClampedArray(job.rgba)
  const frame = detectFrame(binarize(rgbaToGray(data, job.width, job.height)))
  // 外枠が見つからないときは、補正せずに大きさだけ合わせる（画面で警告を出す）
  const H = frame
    ? homography(job.tplCorners, frame.corners)
    : [job.width / job.outW, 0, 0, 0, job.height / job.outH, 0, 0, 0, 1]
  const warped = warpImage({ width: job.width, height: job.height, data }, H, job.outW, job.outH)

  const page = new OffscreenCanvas(job.outW, job.outH)
  page.getContext('2d')!.putImageData(new ImageData(warped.data as Uint8ClampedArray<ArrayBuffer>, job.outW, job.outH), 0, 0)

  const [pageBlob, crops] = await Promise.all([
    page.convertToBlob({ type: 'image/jpeg', quality: 0.85 }),
    cropAll(page, job.scale, job.crops),
  ])
  const result: ScanResult = {
    jobId: job.jobId, confidence: frame?.confidence ?? 0, skewDeg: frame?.skewDeg ?? 0,
    images: [[job.pageKey, pageBlob], ...crops],
  }
  self.postMessage(result)
}
