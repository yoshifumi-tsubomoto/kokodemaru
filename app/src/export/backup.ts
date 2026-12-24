// 採点データのバックアップ：採点データ・答案の画像・コメント集・記号の見本・自信の学習を1つのファイル（zip）にまとめる／読み込む。
// 採点データはこの端末のブラウザの中だけにあるので、ブラウザのデータを消したときや、別の端末に移すときに使う。
// ファイルには生徒の答案と名前が入る（どこに保存するかは先生が決める。アプリは外へは送らない）
import type { LibraryComment } from '../core/annotations'
import { emptyLearnStore, LEARN_KEY, mergeLearnStore, type LearnStore } from '../core/learn'
import { mergeStamps, type Stamp } from '../core/stamps'
import type { Project } from '../state/project'
import { blobDeleteMany, blobGetAll, blobPutMany, kvGet, kvSet } from '../store/db'
import { writeProject } from '../store/projectStore'

/** 今のテストの画像か（正答例・白紙と、今のテストの答案の画像） */
function ofProject(p: Project | undefined) {
  const ids = new Set((p?.sheets ?? []).map(sh => sh.id))
  return (key: string) => key.startsWith('template:') || ids.has(key.slice(0, key.indexOf(':')))
}

const FORMAT = 'saiten-backup'
const VERSION = 1
/** 書き出した日時（「前回の書き出し」の表示に使う） */
export const LAST_BACKUP_KEY = 'lastBackupAt'

interface BackupMeta {
  format: string
  version: number
  savedAt: string
  /** 画像：保存の名前（IndexedDB のキー）→ zip の中のファイル */
  images: { key: string; file: string; type: string }[]
}

type ExemplarStore = Record<string, unknown[]>

/** 書き出す。答案の画像はもとから JPEG なので、圧縮しない（速さを優先） */
export async function buildBackup(onProgress?: (msg: string) => void): Promise<Uint8Array> {
  const { zipSync, strToU8 } = await import('fflate')
  const files: Record<string, Uint8Array> = {}
  const meta: BackupMeta = { format: FORMAT, version: VERSION, savedAt: new Date().toISOString(), images: [] }
  for (const k of ['project', 'commentLibrary', 'glyphExemplars', LEARN_KEY, 'stampLibrary']) {
    const v = await kvGet(k)
    if (v !== undefined) files[`${k}.json`] = strToU8(JSON.stringify(v))
  }
  // 一覧にしまったほかのテストの画像は入れない（テストごとに書き出す）
  const mine = ofProject(await kvGet<Project>('project'))
  const blobs = [...(await blobGetAll()).entries()].filter(([key]) => mine(key))
  for (const [i, [key, blob]] of blobs.entries()) {
    if (i % 50 === 0) onProgress?.(`画像をまとめています… ${i} / ${blobs.length}`)
    const file = `images/${String(i).padStart(5, '0')}`
    files[file] = new Uint8Array(await blob.arrayBuffer())
    meta.images.push({ key, file, type: blob.type })
  }
  files['backup.json'] = strToU8(JSON.stringify(meta))
  onProgress?.('ファイルを作っています…')
  return zipSync(files, { level: 0 })
}

/** 読んだバックアップの中身（置きかえる前に、先生に確かめてもらうため） */
export interface BackupContents {
  savedAt: string
  project: Project
  library?: LibraryComment[]
  exemplars?: ExemplarStore
  /** 自信の学習（組ごとの件数だけ。生徒の情報は入らない） */
  learning?: LearnStore
  /** スタンプ（先生の書き込みのまとまり。生徒の情報は入らない） */
  stamps?: Stamp[]
  images: [string, Blob][]
}

export async function readBackup(data: Uint8Array): Promise<BackupContents> {
  const { unzipSync, strFromU8 } = await import('fflate')
  let files: Record<string, Uint8Array>
  try { files = unzipSync(data) } catch { throw new Error('zip のファイルとして読めませんでした') }
  const json = <T>(name: string): T | undefined => (files[name] ? JSON.parse(strFromU8(files[name])) as T : undefined)
  const meta = json<BackupMeta>('backup.json')
  if (!meta || meta.format !== FORMAT) throw new Error('ココデマル（採点アプリ）のバックアップのファイルではありません')
  if (meta.version > VERSION) throw new Error('新しい版のココデマルで書き出したファイルです。開き直して新しい版にしてから読み込んでください')
  const project = json<Project>('project.json')
  if (!project) throw new Error('採点データが入っていません')
  return {
    savedAt: meta.savedAt,
    project,
    library: json<LibraryComment[]>('commentLibrary.json'),
    exemplars: json<ExemplarStore>('glyphExemplars.json'),
    learning: json<LearnStore>(`${LEARN_KEY}.json`),
    stamps: json<Stamp[]>('stampLibrary.json'),
    images: meta.images.filter(m => files[m.file]).map(m => [m.key, new Blob([files[m.file] as BlobPart], { type: m.type })]),
  }
}

/**
 * 読み込む：採点データと答案の画像は置きかえる。
 * コメント集・記号の見本・自信の学習は、どのテストでも使うものなので、今の端末の分と合わせる（今の端末の分を優先）
 */
export async function restoreBackup(c: BackupContents): Promise<void> {
  // 今のテストの画像だけを消して入れかえる（一覧にしまったほかのテストの画像は残す）
  const mine = ofProject(await kvGet<Project>('project'))
  await blobDeleteMany([...(await blobGetAll()).keys()].filter(mine))
  await blobPutMany(c.images)
  await writeProject(c.project)
  if (c.library) {
    const now = (await kvGet<LibraryComment[]>('commentLibrary')) ?? []
    const ids = new Set(now.map(x => x.id))
    await kvSet('commentLibrary', [...now, ...c.library.filter(x => !ids.has(x.id))])
  }
  if (c.exemplars) {
    const now = (await kvGet<ExemplarStore>('glyphExemplars')) ?? {}
    await kvSet('glyphExemplars', { ...c.exemplars, ...now })
  }
  // 自信の学習も、どのテストでも使うものなので、今の端末の分と合わせる（別の端末で進めた学習を持ってくる）
  if (c.learning?.tests) {
    const now = (await kvGet<LearnStore>(LEARN_KEY)) ?? emptyLearnStore()
    await kvSet(LEARN_KEY, mergeLearnStore(now, c.learning))
  }
  if (c.stamps) await kvSet('stampLibrary', mergeStamps((await kvGet<Stamp[]>('stampLibrary')) ?? [], c.stamps))
}
