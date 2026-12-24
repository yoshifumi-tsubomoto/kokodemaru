// テストの一覧：この端末に、いくつものテストを置いておく（今のテスト以外は「しまってある」テスト）。
// 今のテストは今までどおり kv の 'project' に、しまったテストは 'test:<番号>' に置く。
// 答案の画像は答案ごとの名前なので、そのまま残る。正答例・白紙の画像だけを 'tpl:<番号>:…' に移す
import { emptyProject, type Project } from '../state/project'
import { summarizeWork, sumKinds } from '../core/worktime'
import { blobDeleteMany, blobGet, blobGetPrefix, blobPutMany, kvDelete, kvGet, kvSet } from './db'
import { imageKey, imageSizes, moveImages } from './images'
import { writeProject } from './projectStore'

const INDEX_KEY = 'testIndex'
const projectKey = (id: string) => `test:${id}`
const tplKeys = (id: string): [string, string][] => [[imageKey.template, `tpl:${id}:page`], [imageKey.blank, `tpl:${id}:blank`], [imageKey.handKey, `tpl:${id}:handKey`]]

export interface TestEntry {
  id: string
  title: string
  /** しまった日時 */
  savedAt: string
  sheets: number
  /** 採点の済んだ欄の数 */
  graded: number
  /** 答案の画像を外して軽くした */
  light?: boolean
  /** 体験用のダミーのテスト */
  demo?: boolean
  /** 作業時間の合計（ミリ秒。記録がなければなし） */
  workMs?: number
  /** 作業時間を記録した版（記録に出てきた順） */
  versions?: string[]
}

/** テストの一覧に出す作業時間（合計と版） */
export function workInfo(p: Project): Pick<TestEntry, 'workMs' | 'versions'> {
  const sum = summarizeWork(p.workLog)
  const ms = sumKinds(sum.total)
  return ms ? { workMs: ms, versions: sum.byVersion.map(v => v.version) } : {}
}

/** 今のテストに、何か入っているか（何もなければ、しまわずに捨ててよい） */
export const hasContent = (p: Project) => !!p.template || p.sheets.length > 0

export const testTitle = (p: Project) => p.title?.trim() || (p.template ? `題名なしのテスト（${p.template.questions.length}問）` : '題名なしのテスト')

const gradedCount = (p: Project) => Object.values(p.marks).reduce((n, m) => n + Object.keys(m).length, 0)

export async function listTests(): Promise<TestEntry[]> {
  return (await kvGet<TestEntry[]>(INDEX_KEY)) ?? []
}

/** 今のテストを一覧にしまう（今のテストの欄は空く） */
export async function stashCurrent(p: Project): Promise<void> {
  if (!hasContent(p)) return
  const id = p.localId ?? crypto.randomUUID()
  await kvSet(projectKey(id), { ...p, localId: id })
  await moveImages(tplKeys(id))
  const entry: TestEntry = { id, title: testTitle(p), savedAt: new Date().toISOString(), sheets: p.sheets.length, graded: gradedCount(p), light: p.light, ...(p.demo ? { demo: true } : {}), ...workInfo(p) }
  await kvSet(INDEX_KEY, [entry, ...(await listTests()).filter(t => t.id !== id)])
}

/** 新しいテストの空の採点データ（名簿を引き継ぐときは、欠席の印だけ外す）。今のテストとして保存もする */
export async function freshProject(p: Project, keepRoster: boolean): Promise<Project> {
  const next: Project = { ...emptyProject, students: keepRoster ? p.students.map(st => ({ ...st, absent: false })) : [], localId: crypto.randomUUID() }
  await writeProject(next)
  return next
}

/**
 * 答案の番号を付け直す（採点データの中の、答案の番号を使うところをすべて）。
 * 番号は「"番号"」か「"番号:…」の形で出てくる（readingKey・画像の名前など）。s1-1 が s1-12 にまざらないよう、後ろの文字で見分ける
 */
export function remapSheetIds(p: Project, map: Map<string, string>): Project {
  if (!map.size) return p
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`"(${[...map.keys()].map(esc).join('|')})(?=[":])`, 'g')
  return JSON.parse(JSON.stringify(p).replace(re, (_, id: string) => `"${map.get(id)}`)) as Project
}

/** 採点だけやり直す写しの中身：〇✕・答案への書き込み・採点の段階の時間を空にする（正答例・名簿・答案・AIの読み取りは残す） */
export function regradeProject(p: Project, map: Map<string, string>, localId: string): Project {
  const q = remapSheetIds(p, map)
  return {
    ...q, marks: {}, annotations: {}, localId, testId: undefined, demo: p.demo,
    title: `${testTitle(p)}（採点やり直し）`,
    workLog: (q.workLog ?? []).filter(s => s.phase !== 'grading'),
  }
}

/**
 * 採点だけやり直す：今のテストを一覧にしまい、〇✕を空にした写しを今のテストにする。
 * 答案の画像は新しい番号で複製する（どちらかを消したり軽くしたりしても、もう一方に響かないように）
 */
export async function makeRegradeCopy(p: Project): Promise<Project> {
  const origId = p.localId ?? crypto.randomUUID()
  const stamp = Date.now()
  const map = new Map(p.sheets.map((sh, i) => [sh.id, `c${stamp}-${i + 1}`]))
  // 答案の画像を、新しい番号で複製する（先に済ませる。途中で止まっても、元のテストは変わらない）
  const blobs = await blobGetPrefix(p.sheets.map(sh => `${sh.id}:`))
  const copies: [string, Blob][] = []
  for (const [k, b] of blobs) {
    const i = k.indexOf(':')
    const to = map.get(k.slice(0, i))
    if (to) copies.push([to + k.slice(i), b])
  }
  await blobPutMany(copies)
  // 元のテストをしまう（正答例・白紙の画像は 'tpl:<番号>:…' に移る）。写しのために、今の欄へ写し戻す
  await stashCurrent({ ...p, localId: origId })
  for (const [cur, saved] of tplKeys(origId)) {
    const b = await blobGet(saved)
    if (b) await blobPutMany([[cur, b]])
  }
  const next = regradeProject(p, map, crypto.randomUUID())
  await writeProject(next)
  return next
}

/** しまってあるテストを取り出す（一覧からは外れる。今のテストは先に stashCurrent でしまっておく） */
export async function takeOut(id: string): Promise<Project> {
  const p = await kvGet<Project>(projectKey(id))
  if (!p) throw new Error('そのテストが見つかりません')
  await moveImages(tplKeys(id).map(([cur, saved]) => [saved, cur] as [string, string]))
  // 今のテストとして先に保存してから、しまってあった分を消す（途中でタブを閉じても、なくならないように）
  await writeProject({ ...p, localId: id })
  await kvDelete(projectKey(id))
  await kvSet(INDEX_KEY, (await listTests()).filter(t => t.id !== id))
  return { ...p, localId: id }
}

/** しまってあるテストの答案の画像を外して軽くする（採点結果・名簿・正答例は残す） */
export async function lighten(id: string): Promise<void> {
  const p = await kvGet<Project>(projectKey(id))
  if (!p) return
  await deleteSheetImages(p)
  await kvSet(projectKey(id), { ...p, light: true })
  await kvSet(INDEX_KEY, (await listTests()).map(t => (t.id === id ? { ...t, light: true } : t)))
}

/** しまってあるテストを消す（採点結果・答案の画像とも） */
export async function deleteTest(id: string): Promise<void> {
  const p = await kvGet<Project>(projectKey(id))
  if (p) await deleteSheetImages(p)
  await blobDeleteMany(tplKeys(id).map(([, saved]) => saved))
  await kvDelete(projectKey(id))
  await kvSet(INDEX_KEY, (await listTests()).filter(t => t.id !== id))
}

async function deleteSheetImages(p: Project) {
  const ids = new Set(p.sheets.map(sh => sh.id))
  const keys = [...(await imageSizes()).keys()].filter(k => ids.has(k.slice(0, k.indexOf(':'))))
  await blobDeleteMany(keys)
}

/** テストの画像の量（バイト）。total：全部、answers：そのうち答案の画像（「画像を外して軽くする」で消える分） */
export interface TestSize { total: number; answers: number }

/** テストごとの画像の量。key：しまったテストの番号、'current'：今のテスト */
export async function testSizes(current: Project, tests: TestEntry[]): Promise<Map<string, TestSize>> {
  const sizes = await imageSizes()
  const owner = new Map<string, string>()
  for (const sh of current.sheets) owner.set(sh.id, 'current')
  for (const t of tests) {
    const p = await kvGet<Project>(projectKey(t.id))
    for (const sh of p?.sheets ?? []) owner.set(sh.id, t.id)
  }
  const out = new Map<string, TestSize>()
  for (const [k, n] of sizes) {
    const tpl = k.startsWith('template:') || k.startsWith('tpl:')
    const o = k.startsWith('template:') ? 'current' : k.startsWith('tpl:') ? k.split(':')[1] : owner.get(k.slice(0, k.indexOf(':')))
    if (!o) continue
    const v = out.get(o) ?? { total: 0, answers: 0 }
    out.set(o, { total: v.total + n, answers: v.answers + (tpl ? 0 : n) })
  }
  return out
}
