// 待っている間の知らせ：回る印と、始めてからの秒数（AI の返事を待つ間など、止まっていないことが分かるように）
import { useEffect, useState } from 'react'
import { useWorkWait } from './workClockStore'

/** text が空でない間、回る印と経過の秒数を付けて出す（text が変わっても、待ち始めてからの秒数を数え続ける） */
export default function BusyStatus({ text }: { text: string | null | undefined }) {
  const active = !!text
  const [start, setStart] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  // 待っているあいだは、作業時間の「処理待ち」として数える（操作がなくても時計を止めない）
  useWorkWait(active)
  useEffect(() => {
    if (!active) { setStart(null); return }
    const t0 = Date.now()
    setStart(t0)
    setNow(t0)
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  if (!text) return null
  const sec = start ? Math.max(0, Math.floor((now - start) / 1000)) : 0
  return (
    <span className="status busy" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      {text}
      {sec >= 2 && <small className="elapsed">（{sec < 60 ? `${sec}秒` : `${Math.floor(sec / 60)}分${sec % 60}秒`}）</small>}
    </span>
  )
}
