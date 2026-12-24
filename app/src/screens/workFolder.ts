// Gemini に渡す読み取り用PDFを置く「作業用フォルダ」（Chrome・Edge・Chromebook の File System Access API）。
// 先生が選んだフォルダにだけ保存し、答えを読み込み終えたPDFは、ココデマルがそのフォルダから消す（ダウンロードフォルダに答案の切り抜きをためない）。
// フォルダの場所（ハンドル）は、この端末の IndexedDB にだけ覚える
import { kvDelete, kvGet, kvSet } from '../store/db'

const KEY = 'aiWorkFolder'
/** ココデマルが作るファイルの名前（これ以外のファイルには触らない） */
export const packFileName = (id: string) => `読み取り用_${id}.pdf`
const isPackFile = (name: string) => /^読み取り用_[A-Za-z]+\.pdf$/.test(name)

interface PickerWindow { showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: FileSystemHandle }) => Promise<FileSystemDirectoryHandle> }
type PermHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
}

export const workFolderSupported = () => typeof (window as PickerWindow).showDirectoryPicker === 'function'

/** 覚えているフォルダ（なければ null） */
export async function loadWorkFolder(): Promise<FileSystemDirectoryHandle | null> {
  try { return (await kvGet<FileSystemDirectoryHandle>(KEY)) ?? null } catch { return null }
}

/** フォルダを選んでもらい、覚える（ボタンを押したときに呼ぶ） */
export async function pickWorkFolder(): Promise<FileSystemDirectoryHandle | null> {
  const pick = (window as PickerWindow).showDirectoryPicker
  if (!pick) return null
  try {
    // 選ぶ画面は、自動バックアップのフォルダから開く
    const start = await kvGet<FileSystemDirectoryHandle>('backupFolder').catch(() => undefined)
    const dir = await pick({ id: 'kokodemaru-ai', mode: 'readwrite', ...(start ? { startIn: start } : {}) })
    await kvSet(KEY, dir)
    return dir
  } catch {
    return null // 選ぶのをやめたとき
  }
}

export async function forgetWorkFolder() {
  try { await kvDelete(KEY) } catch { /* 覚えていなくてもよい */ }
}

/** 書き込みの許可があるか確かめ、なければ頼む（ブラウザを開き直したあとは、もう一度許可が要る。ボタンを押したときに呼ぶ） */
export async function ensurePermission(dir: FileSystemDirectoryHandle): Promise<boolean> {
  const h = dir as PermHandle
  if (!h.queryPermission || !h.requestPermission) return true
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true
  return (await h.requestPermission({ mode: 'readwrite' })) === 'granted'
}

export async function saveToWorkFolder(dir: FileSystemDirectoryHandle, name: string, bytes: Uint8Array) {
  const file = await dir.getFileHandle(name, { create: true })
  const w = await file.createWritable()
  await w.write(bytes as BlobPart)
  await w.close()
}

/** 作業用フォルダから、ココデマルが作ったPDFを消す。ids を渡せばそのPDFだけ、渡さなければすべて。消した数を返す */
export async function removeFromWorkFolder(dir: FileSystemDirectoryHandle, ids?: string[]): Promise<number> {
  const names = ids ? ids.map(packFileName) : await listPackFiles(dir)
  let n = 0
  for (const name of names) {
    if (!isPackFile(name)) continue
    try { await dir.removeEntry(name); n++ } catch { /* もうない */ }
  }
  return n
}

async function listPackFiles(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const out: string[] = []
  const entries = (dir as FileSystemDirectoryHandle & { keys?: () => AsyncIterable<string> }).keys?.()
  if (!entries) return out
  for await (const name of entries) if (isPackFile(name)) out.push(name)
  return out
}
