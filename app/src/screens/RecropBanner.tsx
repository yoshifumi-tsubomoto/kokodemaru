import { useState, type Dispatch } from 'react'
import { cropSignature } from '../core/types'
import { recropSheets } from '../scan/importScans'
import type { Action, Project } from '../state/project'
import { imageBlob, imageKey, saveImages } from '../store/images'

/** 解答欄などの範囲を直したあと、読み込み済みの答案の切り抜きを作り直すための案内 */
export default function RecropBanner({ project, dispatch }: { project: Project; dispatch: Dispatch<Action> }) {
  const [status, setStatus] = useState('')
  const { template, sheets } = project
  if (!template || !sheets.length || project.croppedWith === cropSignature(template)) return null

  async function run() {
    if (!template) return
    try {
      const images = await recropSheets(sheets, template, id => imageBlob(imageKey.page(id)),
        (d, n) => setStatus(`作り直し中… ${d} / ${n} 枚`))
      await saveImages(images)
      dispatch({ type: 'setCropped', signature: cropSignature(template) })
      setStatus('')
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    }
  }

  return (
    <div className="banner">
      欄の範囲が変わりました。読み込み済みの答案（{sheets.length}枚）の切り抜きを作り直してください。採点結果は消えません。
      <button onClick={run} disabled={!!status && !status.startsWith('エラー')}>切り抜きを作り直す</button>
      <span className="status">{status}</span>
    </div>
  )
}
