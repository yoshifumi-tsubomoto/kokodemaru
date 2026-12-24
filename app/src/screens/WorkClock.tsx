// 上の段の時計：今の段階と、このテスト全体の作業時間（操作・処理待ち・ほかの画面を合わせたもの）
import { useEffect, useMemo, useState } from 'react'
import { formatClock, pendingMs, PHASES, running, summarizeWork, sumKinds, type WorkSegment } from '../core/worktime'
import { useClockState, workClock } from './workClockStore'

export default function WorkClock({ log, onOpen, onHide }: { log: WorkSegment[] | undefined; onOpen: () => void; onHide: () => void }) {
  const clock = useClockState()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const sum = useMemo(() => summarizeWork(log), [log])
  const extra = pendingMs(clock, now)
  const phase = sumKinds(sum.byPhase[clock.phase]) + extra
  const total = sumKinds(sum.total) + extra
  const on = running(clock, now)
  const label = PHASES.find(p => p.id === clock.phase)?.label ?? ''
  const stopped = !!clock.stopped
  return (
    <span className="workclock-wrap">
      <button className={`settings-btn workclock${on ? '' : ' paused'}${stopped ? ' stopped' : ''}`} onClick={e => { onOpen(); e.currentTarget.blur() }}
        title={stopped ? '作業時間（このテスト）。止めてあります。▶ を押すと、また数えます。押すと、段階ごとの時間を見られます（「出力」の画面）'
          : `作業時間（このテスト）。操作が2分なければ止まり、また操作すると動きます。${on ? '' : '今は止まっています。'}押すと、段階ごとの時間を見られます（「出力」の画面）`}>
        {stopped ? '⏹ 停止中' : on ? '⏱' : '⏸'} {label} {formatClock(phase)}／全体 {formatClock(total)}
      </button>
      {stopped
        ? <button className="settings-btn workclock-stop" onClick={e => { workClock.resume(); e.currentTarget.blur() }}
            title="時計を再開します（押したところから、また数えます）" aria-label="時計を再開する">▶</button>
        : <button className="settings-btn workclock-stop" onClick={e => { workClock.stop(); e.currentTarget.blur() }}
            title="時計を止めます（採点が終わったときなど）。▶ を押すまで、このテストの時間は数えません" aria-label="時計を止める">⏹</button>}
      <button className="settings-btn workclock-hide" onClick={e => { onHide(); e.currentTarget.blur() }}
        title="時計を隠します（時間の記録は続けます）。右上の ⏱ を押すと、また出ます" aria-label="時計を隠す">×</button>
    </span>
  )
}

/** 時計を隠しているときの、小さなボタン（押すと時計を出す） */
export function WorkClockShow({ onShow }: { onShow: () => void }) {
  return (
    <button className="settings-btn workclock-show" onClick={e => { onShow(); e.currentTarget.blur() }}
      title="作業時間の時計を出します（隠しているあいだも、時間は記録しています）" aria-label="時計を出す">⏱</button>
  )
}
