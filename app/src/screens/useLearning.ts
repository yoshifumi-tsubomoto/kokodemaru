// 自信の学習（core/learn.ts）を画面で使う：端末に残したほかのテストの件数と、今のテストの件数を合わせて、自信を上げ下げする
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { testKeyOf } from '../core/annotations'
import { addStats, collectStats, decide, emptyLearnStore, LEARN_KEY, type Decision, type LearnStore, type Stats } from '../core/learn'
import type { Project } from '../state/project'
import { kvGet, kvSet } from '../store/db'

// 端末に残した分（アプリを開いている間はここに持つ。読み込みが済むまでは null）
let store: LearnStore | null = null
const listeners = new Set<() => void>()
let loading: Promise<void> | null = null
function load() {
  loading ??= kvGet<LearnStore>(LEARN_KEY)
    .then(v => { store = v ?? emptyLearnStore() })
    .catch(() => { store = emptyLearnStore() })
    .then(() => listeners.forEach(f => f()))
  return loading
}
function setStore(next: LearnStore) {
  store = next
  listeners.forEach(f => f())
  kvSet(LEARN_KEY, next).catch(() => { /* 保存できなくても採点は続けられる */ })
}
export interface Learning {
  enabled: boolean
  setEnabled: (on: boolean) => void
  /** ほかのテスト（端末に残した分）と今のテストを合わせた件数 */
  stats: Stats
  /** このテストだけの件数 */
  current: Stats
  decisions: Map<string, Decision>
}

export function useLearning(project: Project): Learning {
  const s = useSyncExternalStore(f => { listeners.add(f); load(); return () => { listeners.delete(f) } }, () => store)
  const { template, sheets, marks, aiReadings } = project
  const testKey = useMemo(() => (template ? testKeyOf(template) : ''), [template])
  const ids = useMemo(() => sheets.map(sh => sh.id), [sheets])
  const current = useMemo(() => collectStats(template, aiReadings, marks, ids), [template, aiReadings, marks, ids])
  const stats = useMemo(() => {
    const others = Object.entries(s?.tests ?? {}).filter(([k]) => k !== testKey).map(([, v]) => v)
    return addStats(...others, current)
  }, [s, testKey, current])
  const enabled = s?.enabled ?? true
  const decisions = useMemo(() => (enabled ? decide(stats) : new Map<string, Decision>()), [enabled, stats])

  // このテストの件数を端末に残す（採点が落ち着いてから）
  useEffect(() => {
    if (!s || !testKey) return
    const t = setTimeout(() => {
      const before = JSON.stringify(s.tests[testKey] ?? {})
      if (before === JSON.stringify(current)) return
      const tests = { ...s.tests }
      if (Object.keys(current).length) tests[testKey] = current
      else delete tests[testKey]
      setStore({ ...s, tests })
    }, 3000)
    return () => clearTimeout(t)
  }, [s, testKey, current])

  return {
    enabled,
    setEnabled: on => { if (s) setStore({ ...s, enabled: on }) },
    stats, current, decisions,
  }
}
