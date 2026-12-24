// 今のテスト（kv の 'project'）の保存。ほかのタブ・窓で開いたココデマルの、古いデータで上書きしないようにする。
//
// ココデマルを2か所で開くと、それぞれが自分の持っているデータを保存する。スリープから戻った古いほうの画面が保存すると、
// もう一方で付けた採点が消えてしまう。そこで、保存するたびに「何回目の保存か」（rev）と「どの画面が保存したか」を残し、
// 自分が知らない保存（ほかの画面の保存）が入っていたら、この画面では保存しない
import { kvGet, kvSet } from './db'
import type { Project } from '../state/project'

const REV_KEY = 'projectRev'
interface Rev { n: number; tab: string }

/** この画面（タブ・窓）の見分け */
export const TAB_ID = crypto.randomUUID()
/** この画面が知っている、いちばん新しい保存 */
let seen = 0

/** 開いたとき・読み込み直したときに、今の保存の回数を覚える */
export async function syncProjectRev(): Promise<void> {
  seen = (await kvGet<Rev>(REV_KEY))?.n ?? 0
}

async function bump(): Promise<void> {
  const n = ((await kvGet<Rev>(REV_KEY))?.n ?? 0) + 1
  await kvSet(REV_KEY, { n, tab: TAB_ID } satisfies Rev)
  seen = n
}

/** テストの切りかえ・バックアップの読み込みなど、この画面での書きこみ（確かめずに書いて、回数を進める） */
export async function writeProject(p: Project): Promise<void> {
  await kvSet('project', p)
  await bump()
}

/**
 * 自動保存：ほかの画面が、この画面の知らない保存をしていたら、保存しない（'conflict' を返す）。
 * この画面のデータは古いので、読み込み直してもらう
 */
export async function saveProjectGuarded(p: Project): Promise<'ok' | 'conflict'> {
  const cur = await kvGet<Rev>(REV_KEY)
  if (cur && cur.n !== seen && cur.tab !== TAB_ID) return 'conflict'
  await kvSet('project', p)
  await bump()
  return 'ok'
}

/** ほかの画面で、この画面の知らない保存があったか（保存しないで調べるだけ） */
export async function staleProject(): Promise<boolean> {
  const cur = await kvGet<Rev>(REV_KEY)
  return !!cur && cur.n !== seen && cur.tab !== TAB_ID
}
