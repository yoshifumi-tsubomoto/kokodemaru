// 「出力」の画面で作るファイル（Excel・返却用PDF・ダッシュボード用ZIP）の保存先。
// 先生がフォルダを選んでいればそこへ、選んでいなければ自動バックアップのフォルダへ直接保存する。
// どちらもなければ（または使えなければ）ダウンロードフォルダへ。
// フォルダの場所（ハンドル）は、この端末の IndexedDB にだけ覚える
import { useSyncExternalStore } from 'react'
import { kvDelete, kvGet, kvSet } from '../store/db'
import { saveToWorkFolder, workFolderSupported } from './workFolder'

const KEY = 'outputFolder'
/** 自動バックアップのフォルダ（autoBackup.ts と同じ置き場所） */
const BACKUP_KEY = 'backupFolder'

interface PickerWindow { showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: FileSystemHandle }) => Promise<FileSystemDirectoryHandle> }
type PermHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
}

export const saveFolderSupported = workFolderSupported

let dir: FileSystemDirectoryHandle | null = null
let name: string | null = null
/** 選んでいないときに使う、自動バックアップのフォルダ */
let backupDir: FileSystemDirectoryHandle | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(f => f())

let loaded = false
async function load() {
  if (loaded) return
  loaded = true
  if (!saveFolderSupported()) return
  try { dir = (await kvGet<FileSystemDirectoryHandle>(KEY)) ?? null } catch { dir = null }
  name = dir?.name ?? null
  changed()
}

/** 自動バックアップのフォルダ（あとから選ばれることもあるので、そのつど読む） */
export async function loadBackupFolder(): Promise<FileSystemDirectoryHandle | null> {
  try { backupDir = (await kvGet<FileSystemDirectoryHandle>(BACKUP_KEY)) ?? null } catch { backupDir = null }
  return backupDir
}

/** 選んであるフォルダの名前（選んでいなければ null） */
export function useSaveFolderName(): string | null {
  return useSyncExternalStore(
    f => { listeners.add(f); void load(); return () => { listeners.delete(f) } },
    () => name,
  )
}

/** フォルダを選んでもらい、覚える（ボタンを押したときに呼ぶ） */
export async function pickSaveFolder(): Promise<string | null> {
  const pick = (window as PickerWindow).showDirectoryPicker
  if (!pick) return null
  try {
    const start = dir ?? (await loadBackupFolder())
    const d = await pick({ id: 'kokodemaru-output', mode: 'readwrite', ...(start ? { startIn: start } : {}) })
    await kvSet(KEY, d)
    dir = d
    name = d.name
    changed()
    return name
  } catch {
    return null // 選ぶのをやめたとき
  }
}

/** ダウンロードフォルダに戻す */
export async function forgetSaveFolder() {
  try { await kvDelete(KEY) } catch { /* 覚えていなくてもよい */ }
  dir = null
  name = null
  changed()
}

/**
 * 保存のボタンを押したらすぐ（ファイルを作り始める前に）呼ぶ。
 * フォルダの書き込みの許可は、ボタンを押した直後でないと頼めないため。使えるフォルダを返す（なければ null）
 */
export async function prepareSaveFolder(): Promise<FileSystemDirectoryHandle | null> {
  await load()
  const target = dir ?? (await loadBackupFolder())
  if (!target) return null
  const h = target as PermHandle
  try {
    if (!h.queryPermission || !h.requestPermission) return target
    if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return target
    return (await h.requestPermission({ mode: 'readwrite' })) === 'granted' ? target : null
  } catch {
    return null
  }
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_')

/** 保存する。フォルダに保存できたら「フォルダ名」、ダウンロードフォルダなら null を返す */
export async function saveOutput(blob: Blob, fileName: string, folder: FileSystemDirectoryHandle | null): Promise<string | null> {
  const file = safe(fileName)
  if (folder) {
    try {
      await saveToWorkFolder(folder, file, new Uint8Array(await blob.arrayBuffer()))
      return folder.name
    } catch { /* フォルダに書けなければ、ダウンロードフォルダへ */ }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = file
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  return null
}

/** 「保存しました（〇〇）」の〇〇 */
export const whereSaved = (folder: string | null) => (folder ? `「${folder}」フォルダ` : 'ダウンロードフォルダ')
