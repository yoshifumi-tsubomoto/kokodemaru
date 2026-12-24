// AI読み取りの画面の「2. Claude で読み取る」（初期設定で Claude API を選んだとき）。
// 答案1枚ずつ Claude に送り、結果を自動で取り込む（PDFの保存・貼り付けはいらない。番号と画像の取り違えも起きない）
import { type Dispatch } from 'react'
import { useKept } from './keptState'
import { actualCost, BATCH_IN, CLAUDE_MODELS, estimateCost, imageTokens, yen, type ClaudeModel, type ReadKind } from '../core/claudeRead'
import { aiKey, type AiReading } from '../core/term'
import type { Template } from '../core/types'
import type { Action } from '../state/project'
import { imageBlob, imageKey } from '../store/images'
import { cropRegion } from './shared'
import { cleanAnswerBlob } from './blankSheet'
import { fieldMasks } from '../core/privacy'
import { checkBudget, errorText, isFatal, makeClient, readImage, readSymbols, spentYenThisMonth, type Usage } from './claudeClient'

/** 同時に送る数 */
const PARALLEL = 4
/** 記号の欄を1回にまとめて送る数の上限（1人分の記号の欄はふつうこれより少ない） */
const SYMBOL_BATCH = 30
/** これだけ読めたら、まとめて保存する */
const FLUSH = 8
const S = 150 / 72

/** 組・番・氏名・点数の欄と重なる所を白く塗った画像（重なりがなければ元の画像のまま） */
async function maskFields(blob: Blob, template: Template, answerRect: Template['questions'][number]['answerRect']): Promise<Blob> {
  const masks = fieldMasks(template, answerRect)
  if (!masks.length) return blob
  const bitmap = await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0)
  const k = bitmap.width / cropRegion(template, answerRect).w // 答案のポイント → 画素
  bitmap.close()
  ctx.fillStyle = '#fff'
  for (const m of masks) ctx.fillRect(m.x * k, m.y * k, m.w * k, m.h * k)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
}

type Item = { sheetId: string; qno: number; symbol?: boolean }

/** 「止める」を押したか（読み取りの途中でほかの画面に移って戻っても止められるよう、画面の外に置く） */
const stopRead = { current: false }

export default function ClaudeReadPanel({ items, template, model, apiKey, limitYen, dispatch }: {
  /** これから読み取る欄（symbol：端末の読み取りに自信のない記号の欄。1人分をまとめて、選択肢を知らせて読ませる） */
  items: { sheetId: string; qno: number; symbol?: boolean }[]
  template: Template
  model: ClaudeModel
  apiKey: string
  /** 1か月の利用額の上限（円） */
  limitYen: number
  dispatch: Dispatch<Action>
}) {
  // 読み取りの進み具合と知らせは、ほかの画面に移って戻っても残す（読み取りは裏で続いている）
  const [run, setRun] = useKept<{ done: number; total: number; errors: number; usage: Usage } | null>('claudeRead.run', null)
  const [msg, setMsg] = useKept('claudeRead.msg', '')
  const stop = stopRead
  const label = CLAUDE_MODELS.find(m => m.id === model)?.label ?? model

  const qOf = new Map(template.questions.map(q => [q.no, q]))
  // 送る単位：用語・説明は1欄ずつ、記号は1人分をまとめて
  const units: Item[][] = []
  const symBySheet = new Map<string, Item[]>()
  for (const it of items) {
    if (!it.symbol) { units.push([it]); continue }
    let list = symBySheet.get(it.sheetId)
    if (!list || list.length >= SYMBOL_BATCH) { list = []; symBySheet.set(it.sheetId, list); units.push(list) }
    list.push(it)
  }
  const est = estimateCost(model, units.flatMap(u => u.map((it, i) => {
    const q = qOf.get(it.qno)
    const kind: ReadKind = it.symbol ? 'symbol' : q?.kind === 'explain' ? 'explain' : 'term'
    const prompt = i === 0 ? undefined : BATCH_IN
    if (!q) return { image: 0, kind, prompt }
    const r = cropRegion(template, q.answerRect)
    return { image: imageTokens(r.w * S, r.h * S), kind, prompt }
  })))

  async function start() {
    if (!apiKey) { setMsg('初期設定で、Claude の APIキーを入れてください'); return }
    try { checkBudget(limitYen) } catch (e) { setMsg(errorText(e)); return }
    if (limitYen > 0 && spentYenThisMonth() + est * 150 > limitYen
      && !confirm(`費用の目安（${yen(est)}）を足すと、今月の上限（${limitYen.toLocaleString('ja-JP')}円）を超えそうです。上限に達したところで止まります。始めますか？`)) return
    const list = [...units]
    const cellCount = items.length
    const client = makeClient(apiKey)
    stop.current = false
    const usage: Usage = { input: 0, output: 0 }
    let done = 0, errors = 0, fatal = ''
    let lastError = ''
    let buf: Record<string, AiReading> = {}
    const flush = () => { if (Object.keys(buf).length) { dispatch({ type: 'mergeAiReadings', readings: buf }); buf = {} } }
    setRun({ done, total: cellCount, errors, usage })
    setMsg('')
    let next = 0
    const worker = async () => {
      while (!stop.current && !fatal && next < list.length) {
        const unit = list[next++]
        /** 送る前に白く塗った画像 */
        const imageOf = async (it: Item) => {
          const q = qOf.get(it.qno)
          // 白紙の解答用紙があれば、印刷の線や記号を消して生徒の字だけにする（組・番・氏名の欄も白くしてある）
          const cleaned = q ? await cleanAnswerBlob(template, it.sheetId, q) : null
          if (cleaned) return cleaned
          const blob = await imageBlob(imageKey.answer(it.sheetId, it.qno))
          if (!blob) throw new Error('解答欄の画像が見つかりません')
          return q ? maskFields(blob, template, q.answerRect) : blob
        }
        try {
          checkBudget(limitYen)
          if (unit[0].symbol) {
            const cells = await Promise.all(unit.map(async it => ({ image: await imageOf(it), choices: qOf.get(it.qno)?.choices ?? [] })))
            const r = await readSymbols(client, model, cells)
            usage.input += r.usage.input
            usage.output += r.usage.output
            r.readings.forEach((rd, i) => { if (rd) buf[aiKey(unit[i].sheetId, unit[i].qno)] = rd; else errors++ })
            if (r.readings.some(rd => !rd)) lastError = '答えの抜けた欄がありました'
          } else {
            const it = unit[0]
            const r = await readImage(client, model, await imageOf(it))
            usage.input += r.usage.input
            usage.output += r.usage.output
            buf[aiKey(it.sheetId, it.qno)] = r.reading
          }
          if (Object.keys(buf).length >= FLUSH) flush()
        } catch (e) {
          errors += unit.length
          lastError = errorText(e)
          if (isFatal(e)) fatal = lastError
        }
        done += unit.length
        setRun({ done, total: cellCount, errors, usage: { ...usage } })
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, worker))
    flush()
    const cost = actualCost(model, usage.input, usage.output)
    setMsg([
      fatal ? `止めました：${fatal}。` : stop.current ? `途中で止めました（${done}/${cellCount}欄）。もう一度押すと、残りを読み取ります。` : `${done - errors}欄を読み取りました。`,
      errors && !fatal ? `${errors}欄は読み取れませんでした（${lastError}）。もう一度押すと、その欄だけ送り直します。` : '',
      `使った費用：${yen(cost)}（$${cost.toFixed(3)}）`,
    ].join(''))
    setRun(null)
  }

  return (
    <div className="claudeflow">
      <p className="hint-inline">モデル：{label}。解答欄を1つずつ（記号問題は1人分をまとめて）送り、読み取った結果を自動で取り込みます（PDFの保存や貼り付けはいりません）。
        今月の利用額：{yen(spentYenThisMonth() / 150)}{limitYen > 0 ? ` ／ 上限 ${limitYen.toLocaleString('ja-JP')}円` : ''}</p>
      {run ? (
        <div className="claudeprog">
          <div className="progress"><i style={{ width: `${(run.done / Math.max(1, run.total)) * 100}%` }} /></div>
          <span>{run.done}/{run.total}欄{run.errors ? `（読めなかった ${run.errors}欄）` : ''}　費用 {yen(actualCost(model, run.usage.input, run.usage.output))}</span>
          <button onClick={() => { stop.current = true }}>止める</button>
        </div>
      ) : (
        <button className="primary big" disabled={!items.length} onClick={start}>
          {items.length ? `読み取りを始める（${items.length}欄・費用の目安 ${yen(est)}）` : '読み取る欄はありません'}
        </button>
      )}
      {msg && <p className="packmsg">{msg}</p>}
    </div>
  )
}
