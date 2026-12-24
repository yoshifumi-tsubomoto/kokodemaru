// 作業時間の時計（画面の外に1つだけ置く）。操作・タブの切りかえ・アプリの処理を受け取り、
// 数え終わった分を sink（App が採点データに足す）へ渡す。数え方は core/worktime.ts
import { useEffect, useId, useSyncExternalStore } from 'react'
import { APP_VERSION } from '../appInfo'
import * as wt from '../core/worktime'

let state: wt.ClockState = wt.initialClock('template')
/** 数え終わった分を受け取る先（今のテストの localId と一緒に渡す） */
let sink: ((segments: wt.WorkSegment[], localId: string | undefined) => void) | null = null
let localId: string | undefined
const listeners = new Set<() => void>()
/** 処理中のもの（画面ごとの名前）。1つでもあれば処理待ち */
const waits = new Set<string>()

/** 「止める」を押したテスト（localId）。読み込み直しても止まったままにする */
const STOPPED_KEY = 'kokodemaru.workStopped'
function stoppedIds(): string[] {
  try { const v = JSON.parse(localStorage.getItem(STOPPED_KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
function rememberStopped(id: string | undefined, on: boolean) {
  if (!id) return
  try {
    const ids = stoppedIds().filter(x => x !== id)
    localStorage.setItem(STOPPED_KEY, JSON.stringify(on ? [...ids, id].slice(-50) : ids))
  } catch { /* 覚えられなくても、時計は止まる */ }
}

function apply(r: { state: wt.ClockState; out: wt.WorkSegment[] }) {
  const changed = r.state !== state
  state = r.state
  if (r.out.length) sink?.(r.out, localId)
  if (changed) listeners.forEach(f => f())
}
const now = () => Date.now()

export const workClock = {
  subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } },
  snapshot: () => state,
  /** App が、数え終わった分の受け取り先と、今のテストを知らせる */
  connect(f: typeof sink, id: string | undefined) { sink = f; localId = id },
  /** テストが入れかわった：前のテストの分は、切りかえる前に flush で受け取っておく */
  setTest(id: string | undefined) {
    if (id === localId) return
    localId = id
    apply({ state: { ...state, open: null, stopped: !!id && stoppedIds().includes(id) }, out: [] })
  },
  activity() { apply(wt.activity(state, now(), APP_VERSION)) },
  setPhase(phase: wt.WorkPhase) { apply(wt.setPhase(state, phase, now(), APP_VERSION)) },
  setHidden(hidden: boolean) { apply(wt.setHidden(state, hidden, now(), APP_VERSION)) },
  tick() { apply(wt.tick(state, now(), APP_VERSION)) },
  /** 先生が「止める」を押した（このテストは「再開」を押すまで数えない） */
  stop() { apply(wt.stop(state, now(), APP_VERSION)); rememberStopped(localId, true) },
  /** 先生が「再開」を押した */
  resume() { apply(wt.resume(state, now(), APP_VERSION)); rememberStopped(localId, false) },
  /** 今数えている分を止めて、渡さずに返す（テストを一覧にしまう前に、そのテストの記録に入れるため） */
  take(): wt.WorkSegment[] {
    const r = wt.flush(state, now(), APP_VERSION)
    state = r.state
    listeners.forEach(f => f())
    return r.out
  },
  /** 今数えている分を止めて、受け取り先へ渡す（タブを閉じるとき） */
  flush() { apply(wt.flush(state, now(), APP_VERSION)) },
  setWait(key: string, on: boolean) {
    if (on) waits.add(key); else waits.delete(key)
    apply(wt.setWaiting(state, waits.size > 0, now(), APP_VERSION))
  },
}

/** active のあいだ、アプリが処理していることを時計に知らせる（処理待ちとして数える） */
export function useWorkWait(active: boolean) {
  const key = useId()
  useEffect(() => {
    if (!active) return
    workClock.setWait(key, true)
    return () => workClock.setWait(key, false)
  }, [active, key])
}

/** App で1回だけ使う：操作・タブを隠す・1秒ごとの見回りを時計に伝える */
export function useWorkClockEvents() {
  useEffect(() => {
    const act = () => workClock.activity()
    const vis = () => workClock.setHidden(document.visibilityState === 'hidden')
    const bye = () => workClock.flush()
    const opts = { capture: true, passive: true } as const
    window.addEventListener('keydown', act, opts)
    window.addEventListener('pointerdown', act, opts)
    window.addEventListener('wheel', act, opts)
    document.addEventListener('visibilitychange', vis)
    window.addEventListener('pagehide', bye)
    const id = setInterval(() => workClock.tick(), 1000)
    vis()
    return () => {
      window.removeEventListener('keydown', act, opts)
      window.removeEventListener('pointerdown', act, opts)
      window.removeEventListener('wheel', act, opts)
      document.removeEventListener('visibilitychange', vis)
      window.removeEventListener('pagehide', bye)
      clearInterval(id)
    }
  }, [])
}

/** 時計の状態（画面の時計で使う） */
export const useClockState = () => useSyncExternalStore(workClock.subscribe, workClock.snapshot)
