// 採点データを失わないための、ブラウザの保存場所の扱い（永続ストレージ・使用量・すべて消す）
import { stopDb } from './db'

export interface StorageInfo {
  /** ブラウザが「消さない」と約束した（永続ストレージ） */
  persisted: boolean
  /** 使っている量・使える量（バイト。分からなければ null） */
  usage: number | null
  quota: number | null
}

/**
 * ブラウザに「この保存は大事なので、場所が足りなくなっても消さないで」と頼む。
 * ブラウザによっては、よく使うサイトやアプリとして登録したサイトにだけ認める
 */
export async function requestPersist(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

export async function storageInfo(): Promise<StorageInfo> {
  try {
    const persisted = (await navigator.storage?.persisted?.()) ?? false
    const est = await navigator.storage?.estimate?.()
    return { persisted, usage: est?.usage ?? null, quota: est?.quota ?? null }
  } catch {
    return { persisted: false, usage: null, quota: null }
  }
}

export const formatBytes = (n: number | null) =>
  n === null ? '不明' : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, n / 1024 ** 2).toFixed(1)} MB`

/**
 * この端末のこのブラウザから、ココデマルのデータをすべて消す（採点データ・答案の画像・コメント集・初期設定・APIキー）。
 * 共用の端末で使い終わったときや、学期・年度の終わりに使う
 */
export async function eraseAllData(): Promise<void> {
  stopDb()
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('saiten.')) localStorage.removeItem(k)
  } catch { /* 消せなくても続ける */ }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('saiten')
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    // ほかのタブで開いていると、閉じるまで待たされる
    req.onblocked = () => reject(new Error('ほかのタブでココデマルが開いています。閉じてからもう一度押してください'))
  })
  try {
    for (const name of await caches.keys()) await caches.delete(name)
  } catch { /* アプリのファイルの保存場所は、消せなくてもよい */ }
}
