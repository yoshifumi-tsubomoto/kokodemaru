// 画像（答案ページ・解答欄の切り抜き）を表示用URLで持つ。元データは IndexedDB に保存
import type { FieldKey } from '../core/types'
import { blobDeleteMany, blobGet, blobGetAll, blobGetPrefix, blobPutMany } from './db'

const urls = new Map<string, string>()

export const imageKey = {
  template: 'template:page',
  /** 白紙の解答用紙のページ */
  blank: 'template:blank',
  /** 手書きの見本（図やグラフの正答を書いた解答用紙のスキャン。正答例と同じ位置にそろえたもの） */
  handKey: 'template:handKey',
  page: (sheetId: string) => `${sheetId}:page`,
  header: (sheetId: string) => `${sheetId}:header`,
  field: (sheetId: string, key: FieldKey) => `${sheetId}:f:${key}`,
  answer: (sheetId: string, qno: number) => `${sheetId}:q${qno}`,
}

export function imageUrl(key: string): string | undefined {
  return urls.get(key)
}

function put(key: string, blob: Blob) {
  const old = urls.get(key)
  if (old) URL.revokeObjectURL(old)
  urls.set(key, URL.createObjectURL(blob))
}

/** 保存してある画像そのもの（切り抜きの作り直しに使う） */
export function imageBlob(key: string): Promise<Blob | undefined> {
  return blobGet(key)
}

/**
 * 開いているテストの画像（正答例・白紙と、そのテストの答案）だけを、表示用に読み込む。
 * 一覧にしまってあるテストの画像は読まない（テストがたまっても、開く速さとメモリが変わらないように）
 */
export async function loadImages(project: { sheets: { id: string }[] }) {
  for (const u of urls.values()) URL.revokeObjectURL(u)
  urls.clear()
  for (const [k, b] of await blobGetPrefix(['template:', ...project.sheets.map(sh => `${sh.id}:`)])) put(k, b)
}

export async function saveImages(entries: [string, Blob][]) {
  for (const [k, b] of entries) put(k, b)
  await blobPutMany(entries)
}

export async function removeImage(key: string) {
  const old = urls.get(key)
  if (old) { URL.revokeObjectURL(old); urls.delete(key) }
  await blobDeleteMany([key])
}

/**
 * 画像の保存名を変える（テストを一覧にしまうとき・開くときに、正答例・白紙の画像を入れかえる）。
 * 移す先に画像があれば上書きし、移す元がなければ、移す先を消す
 */
export async function moveImages(pairs: [from: string, to: string][]) {
  for (const [from, to] of pairs) {
    const blob = await blobGet(from)
    if (blob) {
      await blobPutMany([[to, blob]])
      put(to, blob)
    } else {
      const old = urls.get(to)
      if (old) { URL.revokeObjectURL(old); urls.delete(to) }
      await blobDeleteMany([to])
    }
    const u = urls.get(from)
    if (u) { URL.revokeObjectURL(u); urls.delete(from) }
    await blobDeleteMany([from])
  }
}

/** 保存してある画像の、名前と大きさ（テストごとの使っている量を出すため） */
export async function imageSizes(): Promise<Map<string, number>> {
  return new Map([...(await blobGetAll())].map(([k, b]) => [k, b.size]))
}

/** 指定した答案の画像を消す（クラスの答案を読み込み直すとき） */
export async function removeSheetImages(sheetIds: string[]) {
  if (!sheetIds.length) return
  const prefixes = sheetIds.map(id => `${id}:`)
  const keys = [...urls.keys()].filter(k => prefixes.some(pre => k.startsWith(pre)))
  for (const k of keys) { URL.revokeObjectURL(urls.get(k)!); urls.delete(k) }
  await blobDeleteMany(keys)
}
