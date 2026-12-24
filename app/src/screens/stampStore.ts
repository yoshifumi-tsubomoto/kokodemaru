// スタンプの一覧（core/stamps.ts）を端末に残す。どの画面からも同じ一覧を使う
import { useSyncExternalStore } from 'react'
import type { Stamp } from '../core/stamps'
import { kvGet, kvSet } from '../store/db'

export const STAMP_KEY = 'stampLibrary'

let stamps: Stamp[] = []
let loaded = false
const listeners = new Set<() => void>()
function load() {
  if (loaded) return
  loaded = true
  kvGet<Stamp[]>(STAMP_KEY)
    .then(v => { stamps = v ?? []; listeners.forEach(f => f()) })
    .catch(() => { /* 読めなくても、新しく作るスタンプは使える */ })
}

export function setStamps(next: Stamp[]) {
  stamps = next
  listeners.forEach(f => f())
  kvSet(STAMP_KEY, next).catch(() => { /* 保存できなくても採点は続けられる */ })
}

export function useStamps(): Stamp[] {
  return useSyncExternalStore(f => { listeners.add(f); load(); return () => { listeners.delete(f) } }, () => stamps)
}

export const stampId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
