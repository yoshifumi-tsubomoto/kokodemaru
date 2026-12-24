// 打っている間は画面の中だけで持ち、欄を離れたときにテストへ書き込む入力欄。
// 1文字ごとにテスト全体を書き換えると、答案や評価が多いテストでは画面の作り直しに時間がかかり、入力が遅れるため
import { useState, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react'

type Common = { value: string; onCommit: (v: string) => void }

export function DraftInput({ value, onCommit, ...rest }: Common & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'>) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input {...rest} value={draft ?? value}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { if (draft !== null && draft !== value) onCommit(draft); setDraft(null) }} />
  )
}

export function DraftTextarea({ value, onCommit, ...rest }: Common & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'onBlur'>) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <textarea {...rest} value={draft ?? value}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { if (draft !== null && draft !== value) onCommit(draft); setDraft(null) }} />
  )
}
