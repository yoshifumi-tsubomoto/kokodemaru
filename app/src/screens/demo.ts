// 体験用のダミーのテスト：「…/kokodemaru/?demo」を開くと、正答例・白紙の解答用紙・名簿・答案（すべて架空）を
// 読み込んだ新しいテストを作る。今のテストは消さずに、テストの一覧にしまう。
// ファイルは、公開する版では demo/（ビルドのとき samples から置く）、開発中は /__samples/ から読む
import { binarize } from '../core/gray'
import { analyzeTemplate } from '../core/template'
import { cropSignature } from '../core/types'
import { appendWork } from '../core/worktime'
import { openPdfFile, renderPage, textItems } from '../pdf/browser'
import { importScans } from '../scan/importScans'
import type { Dispatch } from 'react'
import { assignInOrder, parseRoster, type Action, type Project } from '../state/project'
import { writeProject } from '../store/projectStore'
import { imageKey, loadImages, removeImage, removeSheetImages, saveImages } from '../store/images'
import { freshProject, hasContent, listTests, stashCurrent, takeOut } from '../store/tests'
import { loadBlankSheet } from './blankSheet'
import { workClock } from './workClockStore'

const SCALE = 150 / 72
export const DEMO_TITLE = '体験用のテスト（ダミー）'
/** 名簿のうち、答案のない（欠席の）生徒の番。答案のスキャンは、この2人を除いた8人分 */
const DEMO_ABSENT = [4, 9]

/** URL に「?demo」（または #demo）が付いているか */
export const wantsDemo = (loc: Location = location) =>
  new URLSearchParams(loc.search).has('demo') || loc.hash === '#demo'

/** 「?demo」を URL から外す（読み込み直しても、もう一度作らないように） */
export function clearDemoParam() {
  const url = new URL(location.href)
  url.searchParams.delete('demo')
  if (url.hash === '#demo') url.hash = ''
  history.replaceState(null, '', url.toString())
}

const base = () => (import.meta.env.DEV ? '/__samples/' : `${import.meta.env.BASE_URL}demo/`)

async function fetchFile(name: string, type: string): Promise<File> {
  const res = await fetch(base() + name)
  if (!res.ok) throw new Error(`体験用のファイル（${name}）を読めませんでした`)
  return new File([await res.blob()], name, { type })
}

/**
 * 体験用のテストを作り、今のテストとして保存して返す。
 * current：今のテスト（何か入っていれば、テストの一覧にしまう）
 */
export async function buildDemoProject(current: Project, onProgress: (msg: string) => void): Promise<Project> {
  onProgress('体験用のファイルを読んでいます…')
  const [key, blank, roster, scan] = await Promise.all([
    fetchFile('seitourei.pdf', 'application/pdf'),
    fetchFile('kaitouyoushi.pdf', 'application/pdf'),
    fetchFile('dummy-roster.tsv', 'text/tab-separated-values'),
    fetchFile('dummy-scan.pdf', 'application/pdf'),
  ])

  // 今のテストは消さずにしまう（時計が数えている分も、そのテストに入れる）
  if (hasContent(current)) await stashCurrent({ ...current, workLog: appendWork(current.workLog, workClock.take()) })
  const fresh = await freshProject(current, false)

  onProgress('正答例を読んでいます…')
  const doc = await openPdfFile(key)
  const items = await textItems(doc, 1)
  const r = await renderPage(doc, 1, SCALE)
  const blankItems = await textItems(await openPdfFile(blank), 1)
  const analyzed = analyzeTemplate({
    gray: r.gray, bin: binarize(r.gray), scale: SCALE,
    pageWidth: r.pageWidth, pageHeight: r.pageHeight, items, blankItems,
  })
  const png = await new Promise<Blob>(res => r.canvas.toBlob(b => res(b!), 'image/png'))
  await saveImages([[imageKey.template, png]])
  const { template } = await loadBlankSheet(blank, { ...analyzed, blankLoaded: true }, { width: r.rgba.width, height: r.rgba.height, data: r.rgba.data })

  const students = parseRoster(await roster.text()).map(st => ({ ...st, absent: DEMO_ABSENT.includes(st.num) }))

  const res = await importScans(scan, template, (d, n) => onProgress(`答案を読み込んでいます… ${d} / ${n} 枚`))
  await saveImages(res.images)

  const project: Project = {
    ...fresh,
    title: DEMO_TITLE,
    template,
    students,
    sheets: assignInOrder(res.sheets, students),
    marks: {},
    croppedWith: cropSignature(template),
    demo: true,
  }
  await writeProject(project)
  await loadImages(project)
  return project
}

/**
 * ?demo で開いたとき：今のテストが体験用ならそのまま、一覧にしまってある体験用があればそれを開く。
 * どちらもなければ新しく作る（同じ端末に、体験用のテストが増えていかないように）
 */
export async function openDemo(current: Project, onProgress: (msg: string) => void): Promise<Project> {
  if (current.demo) return current
  const saved = (await listTests()).find(t => t.demo)
  if (!saved) return buildDemoProject(current, onProgress)
  onProgress('体験用のテストを開いています…')
  if (hasContent(current)) await stashCurrent({ ...current, workLog: appendWork(current.workLog, workClock.take()) })
  const p = await takeOut(saved.id)
  await loadImages(p)
  return p
}

/** 体験用のテストかどうか（ほかの画面で、本物のデータを入れようとしたときに知らせる） */
export const isDemo = (p: Project) => !!p.demo

/** 本物の名簿・答案・正答例を、体験用のテストに入れようとしたときの確かめ。OK なら体験を終える */
export const confirmEndDemo = (what: string) => confirm(
  `これは体験用のテスト（架空の生徒と答案）です。\n${what}は、体験を終えて、自分のテストで入れてください。\n\nOK：体験を終えて、自分のテストを始める（体験用のテストは消えます）\nキャンセル：体験を続ける`)

/**
 * 体験用のテストに、本物のデータ（what）を入れようとしたとき：知らせて、望めば体験を終える。
 * 体験用のテストなら true（入れる処理はしない）、そうでなければ false
 */
export async function guardDemo(p: Project, dispatch: Dispatch<Action>, what: string): Promise<boolean> {
  if (!p.demo) return false
  if (confirmEndDemo(what)) dispatch({ type: 'load', project: await endDemo(p) })
  return true
}

/** 体験を終える：体験用のテストを、答案の画像も含めて消し、空の新しいテストにする */
export async function endDemo(p: Project): Promise<Project> {
  await removeSheetImages(p.sheets.map(sh => sh.id))
  for (const k of [imageKey.template, imageKey.blank, imageKey.handKey]) await removeImage(k)
  const fresh = await freshProject(p, false)
  await loadImages(fresh)
  return fresh
}
