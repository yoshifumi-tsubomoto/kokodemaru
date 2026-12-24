import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { buildResults } from '../core/results'
import type { Question } from '../core/types'
import type { Project } from '../state/project'
import { buildWorkbook } from './excel'

const q = (no: number, points: number, viewpoint: Question['viewpoint']): Question => ({
  no, points, viewpoint, answerRect: { x: 0, y: 0, w: 1, h: 1 }, numberRect: { x: 0, y: 0, w: 1, h: 1 },
  answer: `答${no}`, kind: 'manual', choices: [],
})

const project: Project = {
  template: { pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], questions: [q(1, 2, 'knowledge'), q(2, 3, 'thinking')] },
  students: [
    { id: 'a', grade: '2', cls: 'A', num: 1, name: 'ダミー一郎', email: '', absent: false },
    { id: 'b', grade: '2', cls: 'A', num: 2, name: 'ダミー二郎', email: '', absent: true },
  ],
  sheets: [{ id: 's1', page: 1, studentId: 'a', confidence: 1, skewDeg: 0 }],
  marks: { s1: { 1: { result: 'correct' }, 2: { result: 'partial', score: 1 } } },
}

describe('Excel出力', () => {
  it('採点結果・正誤・設問の3シートを作り、欠席者の行は空欄で残す', async () => {
    const blob = await buildWorkbook(buildResults(project), 'テスト')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    expect(wb.worksheets.map(w => w.name)).toEqual(['採点結果', '正誤', '反応表', '設問', 'S-P表'])

    const ws = wb.getWorksheet('採点結果')!
    const row = (r: number) => (ws.getRow(r).values as unknown[]).slice(1)
    expect(row(1)).toEqual(['学年', '組', '番', '氏名', '問1', '問2', '合計', '知識・技能', '思考・判断・表現', '備考'])
    expect(row(3).slice(3)).toEqual(['配点', 2, 3, 5, 2, 3])
    expect(row(4)).toEqual(['2', 'A', 1, 'ダミー一郎', 2, 1, 3, 2, 1])
    // 欠席者：名前と「欠席」だけで、点数は空欄
    expect(ws.getRow(5).getCell(4).value).toBe('ダミー二郎')
    expect(ws.getRow(5).getCell(5).value).toBeNull()
    expect(ws.getRow(5).getCell(10).value).toBe('欠席')

    const ox = wb.getWorksheet('正誤')!
    expect([ox.getRow(4).getCell(5).value, ox.getRow(4).getCell(6).value]).toEqual(['〇', '△1'])
  })
})

describe('Excel出力（複数のクラス）', () => {
  it('クラスが2つ以上あれば、クラス別のシートに平均点と正答率を出す', async () => {
    const two: Project = {
      ...project,
      students: [...project.students, { id: 'c', grade: '2', cls: 'B', num: 1, name: 'ダミー三郎', email: '', absent: false }],
      sheets: [...project.sheets, { id: 's2', page: 2, studentId: 'c', confidence: 1, skewDeg: 0 }],
      marks: { ...project.marks, s2: { 1: { result: 'wrong' }, 2: { result: 'correct' } } },
    }
    const blob = await buildWorkbook(buildResults(two), 'テスト')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    expect(wb.worksheets.map(w => w.name)).toEqual(['採点結果', '正誤', '反応表', '設問', 'クラス別', 'S-P表（2年A組）', 'S-P表（2年B組）', 'S-P表（全体）'])
    const cs = wb.getWorksheet('クラス別')!
    const row = (r: number) => (cs.getRow(r).values as unknown[]).slice(1)
    expect(row(3)).toEqual(['2年A組', 1, 3, 2, 1, 1, 0])
    expect(row(4)).toEqual(['2年B組', 1, 3, 0, 3, 0, 1])
    expect(row(5)).toEqual(['全体', 2, 3, 1, 2, 0.5, 0.5])
  })

  it('1クラスだけなら、クラス別のシートは作らない', async () => {
    const blob = await buildWorkbook(buildResults(project), 'テスト')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    expect(wb.getWorksheet('クラス別')).toBeUndefined()
  })
})

describe('Excel出力（反応表）', () => {
  it('正答・誤答・無答・部分点を、決めた記号で出す', async () => {
    const p: Project = { ...project, template: { ...project.template!, questions: [...project.template!.questions, q(3, 1, 'knowledge'), q(4, 1, 'knowledge')] },
      marks: { s1: { 1: { result: 'correct' }, 2: { result: 'partial', score: 1 }, 3: { result: 'wrong', blank: true }, 4: { result: 'wrong' } } } }
    const read = async (codes?: Parameters<typeof buildWorkbook>[2]) => {
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(await (await buildWorkbook(buildResults(p), 'テスト', codes)).arrayBuffer())
      const ws = wb.getWorksheet('反応表')!
      return [5, 6, 7, 8].map(c => ws.getRow(4).getCell(c).value)
    }
    expect(await read()).toEqual([1, 4, 3, 2])
    expect(await read({ correct: 'A', wrong: '0', blank: '9', partial: '0' })).toEqual(['A', 0, 9, 0])
  })
})

describe('Excel出力（S-P表）', () => {
  it('得点の高い順・正答者の多い順に並べ、正答者数と注意係数を出す', async () => {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await (await buildWorkbook(buildResults(project), 'テスト')).arrayBuffer())
    const ws = wb.getWorksheet('S-P表')!
    const row = (r: number) => (ws.getRow(r).values as unknown[]).slice(1)
    expect(row(1).slice(0, 6)).toEqual(['順', '組', '番', '氏名', '問1', '問2'])
    // 欠席者は入れない。問1は正答、問2は部分点なので 0
    expect(row(2).slice(3, 7)).toEqual(['ダミー一郎', 1, 0, 1])
    expect(row(3).slice(3, 6)).toEqual(['正答者数', 1, 0])
  })
})

describe('Excel出力：作業時間', () => {
  it('作業時間のシートに、段階ごとの時間（分）と合計、答案1枚あたりを入れる', async () => {
    const M = 60_000
    const work = {
      ...project,
      workLog: [
        { phase: 'scan' as const, kind: 'wait' as const, start: 0, end: 2 * M, version: '1.6.0' },
        { phase: 'grading' as const, kind: 'work' as const, start: 2 * M, end: 12 * M, version: '1.6.0' },
      ],
    }
    const blob = await buildWorkbook(buildResults(project), 'テスト', undefined, work)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    const ws = wb.getWorksheet('作業時間')!
    const vals = (r: number) => (ws.getRow(r).values as unknown[]).slice(1, 6)
    expect(vals(2)).toEqual(['答案読み込み', 0, 2, 0, 2])
    expect(vals(3)).toEqual(['採点', 10, 0, 0, 10])
    expect(vals(4)).toEqual(['合計', 10, 2, 0, 12])
    expect(vals(8)).toEqual(['答案1枚あたり（全体）', 12, '分', '12分'])
  })
  it('作業時間を渡さなければ、シートを作らない', async () => {
    const blob = await buildWorkbook(buildResults(project), 'テスト')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    expect(wb.getWorksheet('作業時間')).toBeUndefined()
  })
})
