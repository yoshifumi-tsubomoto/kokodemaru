// 生徒ダッシュボード用のファイル（ZIP）：結果の一覧（manifest.json）と、生徒ごとの返却用の答案画像
import { binIndex, distribution, type Bin } from '../core/distribution'
import type { Results } from '../core/results'
import { CROP_MARGIN } from '../core/types'
import type { Project } from '../state/project'
import { imageBlob, imageKey } from '../store/images'
import { renderReturnPage, type ReturnOptions } from './returnPdf'

/** 生徒に渡す1問ごとの結果：'o'＝〇、'x'＝✕、数字＝部分点、null＝未採点 */
export type MarkCode = 'o' | 'x' | number | null

export interface DashboardStudent {
  email: string
  label: string
  total: number | null
  knowledge: number | null
  thinking: number | null
  marks: MarkCode[]
  /** 分布の中で自分が入る階級の番号 */
  bin: number
  /** ZIPの中の答案画像のファイル名 */
  image: string
}

export interface DashboardManifest {
  version: 1
  testId: string
  title: string
  createdAt: string
  /** keyImage：手書きの見本の画像（ZIPの中のファイル名）。正答を見せる設定で、見本を使う問題だけ */
  questions: { no: number; viewpoint: 'knowledge' | 'thinking'; points: number; answer: string | null; keyImage?: string }[]
  max: number
  maxKnowledge: number
  maxThinking: number
  /** 受けた人数と平均点（欠席者は数えない） */
  count: number
  average: number | null
  distribution: Bin[]
  students: DashboardStudent[]
}

/** 結果の一覧を作る。メールアドレスのない生徒・答案のない生徒は入れない */
export function buildManifest(results: Results, opts: { testId: string; title: string; showAnswers: boolean; handKey?: boolean; now?: Date }): DashboardManifest {
  const taken = results.rows.filter(r => !r.absent && !r.unassigned && r.student)
  const totals = taken.map(r => r.total ?? 0)
  const bins = distribution(totals, results.maxTotal)
  const students = taken.filter(r => r.student!.email).map((r, i) => ({
    email: r.student!.email.trim().toLowerCase(),
    label: `${r.grade ? `${r.grade}年` : ''}${r.cls}組${r.num}番 ${r.name}`,
    total: r.total,
    knowledge: r.knowledge,
    thinking: r.thinking,
    marks: r.marks.map((m): MarkCode => (!m ? null : m.result === 'correct' ? 'o' : m.result === 'wrong' ? 'x' : m.score ?? 0)),
    bin: binIndex(bins, r.total ?? 0),
    image: `images/${String(i + 1).padStart(3, '0')}.jpg`,
  }))
  return {
    version: 1,
    testId: opts.testId,
    title: opts.title,
    createdAt: (opts.now ?? new Date()).toISOString(),
    questions: results.questions.map(q => ({
      no: q.no, viewpoint: q.viewpoint, points: q.points, answer: opts.showAnswers ? q.answer : null,
      ...(opts.showAnswers && opts.handKey && q.useHandKey ? { keyImage: `keys/q${String(q.no).padStart(3, '0')}.jpg` } : {}),
    })),
    max: results.maxTotal,
    maxKnowledge: results.maxKnowledge,
    maxThinking: results.maxThinking,
    count: taken.length,
    average: taken.length ? totals.reduce((a, b) => a + b, 0) / taken.length : null,
    distribution: bins,
    students,
  }
}

/** ZIP を作る（答案画像は返却用PDFと同じ書き込みをしたもの） */
export async function buildDashboardZip(project: Project, results: Results, manifest: DashboardManifest, returnOpts: ReturnOptions,
  onProgress: (d: number, n: number) => void): Promise<Blob> {
  const { zipSync, strToU8 } = await import('fflate')
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    'manifest.json': [strToU8(JSON.stringify(manifest)), { level: 6 }],
  }
  const sheetOf = new Map(project.sheets.filter(s => s.studentId).map(s => [s.studentId!, s]))
  const rowsWithEmail = results.rows.filter(r => !r.absent && !r.unassigned && r.student?.email)
  for (const [i, st] of manifest.students.entries()) {
    const sheet = sheetOf.get(rowsWithEmail[i].student!.id)!
    const jpg = await renderReturnPage(project, sheet, returnOpts)
    files[st.image] = [new Uint8Array(await jpg.arrayBuffer()), { level: 0 }]
    onProgress(i + 1, manifest.students.length)
  }
  // 手書きの見本：正答例と同じ位置にそろえた画像から、その問題の解答欄を切り抜く
  const keyed = manifest.questions.filter(q => q.keyImage)
  const hand = keyed.length && project.template ? await imageBlob(imageKey.handKey) : undefined
  if (hand && project.template) {
    const t = project.template
    const page = await createImageBitmap(hand)
    try {
      const s = page.width / t.pageWidth
      for (const mq of keyed) {
        const r = t.questions.find(q => q.no === mq.no)?.answerRect
        if (!r) continue
        const x = Math.max(0, Math.round((r.x - CROP_MARGIN) * s)), y = Math.max(0, Math.round((r.y - CROP_MARGIN) * s))
        const w = Math.min(page.width - x, Math.round((r.w + CROP_MARGIN * 2) * s)), h = Math.min(page.height - y, Math.round((r.h + CROP_MARGIN * 2) * s))
        const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h))
        canvas.getContext('2d')!.drawImage(page, x, y, w, h, 0, 0, w, h)
        const jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
        files[mq.keyImage!] = [new Uint8Array(await jpg.arrayBuffer()), { level: 0 }]
      }
    } finally {
      page.close()
    }
  }
  return new Blob([zipSync(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}
