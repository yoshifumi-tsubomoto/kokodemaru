// 答案の「番」の欄の数字を、端末の中の数字のモデルで読む（ScanScreen で、割り当てと合っているかを確かめるのに使う）
import { useEffect, useState } from 'react'
import { decodeModel, type GlyphModel, type GlyphModelFile } from '../core/glyph'
import { readDigits, type DigitReading } from '../core/numberRead'
import { imageDataOf, INSET } from '../scan/inkFeatures'
import { imageKey, imageUrl } from '../store/images'

let modelPromise: Promise<GlyphModel | null> | null = null
/** 数字のモデル（使うときだけ読み込む） */
export function loadDigitModel(): Promise<GlyphModel | null> {
  modelPromise ??= import('../assets/digit-model.json')
    .then(m => decodeModel(m.default as unknown as GlyphModelFile))
    .catch(() => null)
  return modelPromise
}

// 切り抜きの画像ごとに一度だけ読む（読み込み直すと URL が変わるので読み直す）
const cache = new Map<string, Promise<DigitReading | null>>()

/** 答案ごとの「番」の欄の読み取り（答案 ID → 読み取り。番の欄がない答案は入らない）。読み終わるまでは null */
export function useNumberReads(sheetIds: string[]): Map<string, DigitReading | null> | null {
  const [reads, setReads] = useState<Map<string, DigitReading | null> | null>(null)
  const key = sheetIds.join(',')
  useEffect(() => {
    let cancelled = false
    loadDigitModel().then(async model => {
      if (!model) { if (!cancelled) setReads(new Map()); return }
      const out = new Map<string, DigitReading | null>()
      for (const id of sheetIds) {
        const url = imageUrl(imageKey.field(id, 'num'))
        if (!url) continue
        let p = cache.get(url)
        if (!p) {
          p = imageDataOf(url).then(img => readDigits(model, img, INSET)).catch(() => null)
          cache.set(url, p)
        }
        out.set(id, await p)
      }
      if (!cancelled) setReads(out)
    })
    return () => { cancelled = true }
    // sheetIds は中身（key）で比べる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return reads
}
