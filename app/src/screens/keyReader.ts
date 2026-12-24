// スキャンした正答例から、正答を自動で読む（正答例の画像だけを使う。生徒の答案や名前は使わない）。
// ・端末の中で：1文字の記号（ア・C など）だけを、記号問題の読み取りと同じ小さなネットで読む
// ・Claude API で：すべての問題の解答欄を送って読む（初期設定で Claude API を選び、キーを入れた先生だけ）
import { estimateCost, imageTokens, type ClaudeModel } from '../core/claudeRead'
import { readKeySymbol } from '../core/keyGlyph'
import { CROP_MARGIN, type Question, type Template } from '../core/types'
import { imageBlob, imageKey } from '../store/images'
import { checkBudget, loadClaudeKey, makeClient, readAnswerKey } from './claudeClient'
import { cropRegion } from './shared'
import { loadModel } from './useSymbolReader'

const S = 150 / 72
const INSET = Math.round((CROP_MARGIN + 2.5) * S)

/** 正答がまだ入っていない問題 */
export const unanswered = (t: Template) => t.questions.filter(q => !q.answer.trim())
/** 読む問題：正答のまだ入っていない問題。全部入っていれば、全部（読み直す） */
export const readTargets = (t: Template) => (unanswered(t).length ? unanswered(t) : t.questions)

/** 正答例の解答欄の切り抜き（画素とJPEG） */
async function keyCrops(t: Template, qs: Question[]): Promise<{ q: Question; data: ImageData; jpeg: Blob }[]> {
  const page = await imageBlob(imageKey.template)
  if (!page) throw new Error('正答例の画像が見つかりません。正答例を読み込み直してください')
  const bitmap = await createImageBitmap(page)
  try {
    return await Promise.all(qs.map(async q => {
      const r = cropRegion(t, q.answerRect)
      const w = Math.max(1, Math.round(r.w * S)), h = Math.max(1, Math.round(r.h * S))
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(bitmap, Math.round(r.x * S), Math.round(r.y * S), w, h, 0, 0, w, h)
      return { q, data: ctx.getImageData(0, 0, w, h), jpeg: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 }) }
    }))
  } finally {
    bitmap.close()
  }
}

/** 端末の中で、1文字の記号の正答を読む。読めた問題だけを「番号 正答」の行で返す */
export async function readSymbolsOnDevice(t: Template): Promise<string> {
  const m = await loadModel()
  const lines: string[] = []
  for (const c of await keyCrops(t, readTargets(t))) {
    const r = readKeySymbol(m, c.data, S, INSET)
    if (r) lines.push(`${c.q.no} ${r.label}`)
  }
  return lines.join('\n')
}

/** Claude API で読むときの、費用の見積もり（ドル） */
export async function claudeKeyCost(t: Template, model: ClaudeModel): Promise<number> {
  const crops = await keyCrops(t, readTargets(t))
  return estimateCost(model, crops.map(c => ({ image: imageTokens(c.data.width, c.data.height), kind: 'term' as const, prompt: 10 })))
}

/** Claude API で、まだ正答の入っていない問題（全部入っていれば全部）を読む。「番号 正答」の行で返す */
export async function readKeyWithClaude(t: Template, model: ClaudeModel, limitYen: number): Promise<string> {
  checkBudget(limitYen)
  const crops = await keyCrops(t, readTargets(t))
  if (!crops.length) return ''
  const { text } = await readAnswerKey(makeClient(loadClaudeKey()), model, crops.map(c => ({ no: c.q.no, image: c.jpeg })))
  return text
}
