// 画面を移っても消えない状態。Claude や Gemini への問い合わせ・答案の読み込みなど、裏で続く処理の進み具合と知らせに使う
// （画面の中の状態だと、ほかの画面に移って戻ったときに消え、ボタンをもう一度押して同じものを二重に送ってしまうため）。
// アプリを開いている間だけ覚え、読み込み直すと消える
import { useCallback, useSyncExternalStore } from 'react'

const values = new Map<string, unknown>()
const listeners = new Map<string, Set<() => void>>()

function setKept<T>(key: string, v: T) {
  values.set(key, v)
  listeners.get(key)?.forEach(f => f())
}

/** useState と同じ使い方で、key ごとに画面の外に覚える状態 */
export function useKept<T>(key: string, init: T): [T, (v: T | ((prev: T) => T)) => void] {
  const subscribe = useCallback((f: () => void) => {
    let set = listeners.get(key)
    if (!set) listeners.set(key, (set = new Set()))
    set.add(f)
    return () => { set!.delete(f) }
  }, [key])
  const value = useSyncExternalStore(subscribe, () => (values.has(key) ? values.get(key) as T : init))
  const set = useCallback((v: T | ((prev: T) => T)) => {
    const prev = values.has(key) ? values.get(key) as T : init
    setKept(key, typeof v === 'function' ? (v as (p: T) => T)(prev) : v)
  }, [key, init])
  return [value, set]
}
