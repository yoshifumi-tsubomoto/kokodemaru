// 自動バックアップ：先生が選んだフォルダに、採点データが変わったら10分おきにバックアップのファイル（書き出すと同じ zip）を保存する。
// ブラウザのデータが突然消えたときに備える。フォルダの場所（ハンドル）は、この端末の IndexedDB にだけ覚える。
// テストごとに「最新」と「1つ前」の2つだけを残す（フォルダがファイルであふれないように）
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { buildBackup, LAST_BACKUP_KEY } from '../export/backup'
import type { Project } from '../state/project'
import { kvDelete, kvGet, kvSet } from '../store/db'
import { ensurePermission, saveToWorkFolder, workFolderSupported } from './workFolder'

const KEY = 'backupFolder'
/** 自動で書き出す間（データが変わったときだけ） */
export const AUTO_INTERVAL_MS = 10 * 60 * 1000

interface PickerWindow { showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle> }
type PermHandle = FileSystemDirectoryHandle & { queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState> }

export type AutoStatus = 'unsupported' | 'none' | 'needPermission' | 'ok' | 'saving' | 'error'
export interface AutoState {
  status: AutoStatus; folder: string | null; lastAt: string | null; message: string
  /** 端末に覚えたフォルダを調べ終えたか（調べ終わるまでは、選んでいないのか分からない） */
  checked: boolean
}

let state: AutoState = { status: workFolderSupported() ? 'none' : 'unsupported', folder: null, lastAt: null, message: '', checked: !workFolderSupported() }
let dir: FileSystemDirectoryHandle | null = null
const listeners = new Set<() => void>()
const set = (patch: Partial<AutoState>) => { state = { ...state, ...patch }; listeners.forEach(f => f()) }
export const autoBackupSupported = workFolderSupported

let loaded = false
async function load() {
  if (loaded) return
  loaded = true
  if (!workFolderSupported()) return
  try {
    dir = (await kvGet<FileSystemDirectoryHandle>(KEY)) ?? null
    const lastAt = (await kvGet<string>('autoBackupAt')) ?? null
    if (!dir) { set({ status: 'none', lastAt, checked: true }); return }
    set({ folder: dir.name, lastAt, status: (await granted(dir)) ? 'ok' : 'needPermission', checked: true })
  } catch { set({ status: 'none', checked: true }) }
}

/** 許可があるか（聞かずに確かめるだけ。ブラウザを開き直したあとは、ボタンを押してもらって許可を頼む） */
async function granted(d: FileSystemDirectoryHandle): Promise<boolean> {
  const h = d as PermHandle
  if (!h.queryPermission) return true
  try { return (await h.queryPermission({ mode: 'readwrite' })) === 'granted' } catch { return false }
}

export const safeName = (s: string) => (s || 'テスト').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)
export const latestName = (title: string) => `ココデマル_バックアップ_${safeName(title)}_最新.zip`
export const previousName = (title: string) => `ココデマル_バックアップ_${safeName(title)}_1つ前.zip`

/** バックアップのフォルダを選ぶ（ボタンを押したときに呼ぶ）。選んだら、すぐ1回書き出す */
export async function chooseBackupFolder(title: string): Promise<boolean> {
  const pick = (window as PickerWindow).showDirectoryPicker
  if (!pick) return false
  try {
    dir = await pick({ id: 'kokodemaru-backup', mode: 'readwrite' })
  } catch {
    return false // 選ぶのをやめたとき
  }
  await kvSet(KEY, dir)
  set({ folder: dir.name, status: 'ok' })
  await runBackup(title)
  return true
}

/** ブラウザを開き直したあとの許可（ボタンを押したときに呼ぶ） */
export async function grantBackupFolder(title: string): Promise<boolean> {
  if (!dir) return false
  const ok = await ensurePermission(dir)
  set({ status: ok ? 'ok' : 'needPermission' })
  if (ok) await runBackup(title)
  return ok
}

export async function stopAutoBackup() {
  dir = null
  try { await kvDelete(KEY) } catch { /* 覚えていなくてもよい */ }
  set({ status: workFolderSupported() ? 'none' : 'unsupported', folder: null, message: '' })
}

/** 手で書き出したバックアップの名前（自動バックアップと見分けがつくように、日時を入れる。上書きしない） */
export const manualName = (title: string, stamp: string) => `ココデマル_手で書き出し_${safeName(title)}_${stamp}.zip`

/** 手で書き出したバックアップを、自動バックアップのフォルダに保存する（フォルダが使えなければ false） */
export async function saveManualToFolder(title: string, stamp: string, bytes: Uint8Array): Promise<string | null> {
  if (!dir || !(await granted(dir))) return null
  const name = manualName(title, stamp)
  await saveToWorkFolder(dir, name, bytes)
  return name
}

/** 今すぐ書き出す：今の「最新」を「1つ前」に写してから、新しい「最新」を保存する */
export async function runBackup(title: string): Promise<boolean> {
  if (!dir || state.status === 'saving') return false
  if (!(await granted(dir))) { set({ status: 'needPermission' }); return false }
  set({ status: 'saving' })
  try {
    const bytes = await buildBackup()
    try {
      const old = await (await dir.getFileHandle(latestName(title))).getFile()
      await saveToWorkFolder(dir, previousName(title), new Uint8Array(await old.arrayBuffer()))
    } catch { /* はじめての保存（「最新」がまだない） */ }
    await saveToWorkFolder(dir, latestName(title), bytes)
    const at = new Date().toISOString()
    await kvSet('autoBackupAt', at)
    await kvSet(LAST_BACKUP_KEY, at)
    window.dispatchEvent(new Event('saiten-backup'))
    set({ status: 'ok', lastAt: at, message: '' })
    return true
  } catch (e) {
    set({ status: 'error', message: `自動バックアップを保存できませんでした：${(e as Error).message}` })
    return false
  }
}

export function useAutoBackupState(): AutoState {
  return useSyncExternalStore(f => { listeners.add(f); load(); return () => { listeners.delete(f) } }, () => state)
}

/**
 * 採点データが変わったら、10分おきに自動で書き出す（App で1回だけ使う）。
 * ready：端末に保存してあった前回の続きを読み込み終えたか（読み込みは変化に数えない）
 */
export function useAutoBackup(project: Project, ready: boolean) {
  const s = useAutoBackupState()
  const dirty = useRef(false)
  const first = useRef(true)
  const titleRef = useRef(project.title)
  useEffect(() => { titleRef.current = project.title }, [project.title])
  useEffect(() => {
    if (!ready) return
    if (first.current) { first.current = false; return }
    dirty.current = true
  }, [project, ready])
  useEffect(() => {
    const id = setInterval(() => {
      if (!dirty.current || state.status !== 'ok') return
      const last = state.lastAt ? new Date(state.lastAt).getTime() : 0
      if (Date.now() - last < AUTO_INTERVAL_MS) return
      dirty.current = false
      // 保存に失敗したら、次の機会にもう一度
      runBackup(titleRef.current ?? '').then(ok => { if (!ok) dirty.current = true })
    }, 60 * 1000)
    return () => clearInterval(id)
  }, [])
  return s
}
