import { describe, expect, it } from 'vitest'
import { reducer, type Project } from './project'

describe('送り直した読み取りの確かめ', () => {
  const start = { project: { aiReadings: { 'a:1': { text: '熱を周囲へ出している', conf: 'high' }, 'b:1': { text: '呼吸', conf: 'high' } } } as unknown as Project, undo: [], redo: [] }
  it('送り直して前と同じ答えが返ってきた欄だけ、確かめ済みにする', () => {
    let st = reducer(start, { type: 'removeAiReadings', keys: ['a:1', 'b:1'] })
    expect(st.project.aiReadings).toEqual({})
    st = reducer(st, { type: 'mergeAiReadings', readings: { 'a:1': { text: '熱を 周囲へ出している。', conf: 'high' }, 'b:1': { text: '光合成', conf: 'high' } } })
    expect(st.project.aiConfirmed).toEqual(['a:1'])
    expect(st.project.aiRereads).toEqual({})
  })
  it('先生が確かめ済みにした欄も覚える', () => {
    const st = reducer(start, { type: 'confirmAiReadings', keys: ['b:1'] })
    expect(st.project.aiConfirmed).toEqual(['b:1'])
  })
})

describe('クラスごとの答案の割り当て', () => {
  it('クラスごとに読み込んだ答案は、そのクラスの出席者にだけ割り当てる（ずれてもほかのクラスに広がらない）', async () => {
    const { assignInOrder } = await import('./project')
    const st = (cls: string, num: number, absent = false) => ({ id: `2-${cls}-${num}`, grade: '2', cls, num, name: `${cls}-${num}`, email: '', absent })
    const students = [st('1', 1), st('1', 2, true), st('1', 3), st('2', 1), st('2', 2)]
    const sh = (id: string, cls?: string) => ({ id, page: 1, studentId: null, confidence: 1, skewDeg: 0, cls })
    // 2組を先に読み込み、1組は1枚多い（3枚：出席者は2人）
    const out = assignInOrder([sh('b1', '2-2'), sh('b2', '2-2'), sh('a1', '2-1'), sh('a2', '2-1'), sh('a3', '2-1')], students)
    expect(out.map(s => s.studentId)).toEqual(['2-2-1', '2-2-2', '2-1-1', '2-1-3', null])
  })
})

describe('名簿に足す（同じテストを別の組でも採点する）', () => {
  const st = (cls: string, num: number, absent = false) => ({ id: `1-${cls}-${num}`, grade: '1', cls, num, name: `ダミー ${cls}-${num}`, email: '', absent })
  const sh = (id: string, studentId: string | null, cls?: string) => ({ id, page: 1, studentId, confidence: 1, skewDeg: 0, cls })

  it('今の生徒の欠席の印を残し、同じ組・番の生徒は足さない', async () => {
    const { mergeRoster } = await import('./project')
    const res = mergeRoster([st('1', 1), st('1', 2, true)], [st('1', 2), st('2', 1), st('2', 2), st('2', 2)])
    expect(res.students.map(s => [s.id, s.absent])).toEqual([['1-1-1', false], ['1-1-2', true], ['1-2-1', false], ['1-2-2', false]])
    expect(res.added.map(s => s.id)).toEqual(['1-2-1', '1-2-2'])
    expect(res.dup.map(s => s.id)).toEqual(['1-1-2', '1-2-2'])
  })

  it('採点ずみの組の答案の割り当てと採点結果は動かない（名簿をまるごと貼り直すと、欠席者が出席にもどって、ずれる）', () => {
    // 1組：2番が欠席。1つのPDFで読み込み、a1→1番、a2→3番
    const project = {
      template: null, students: [st('1', 1), st('1', 2, true), st('1', 3)],
      sheets: [sh('a1', '1-1-1'), sh('a2', '1-1-3')], marks: { a1: { 1: 'o' } },
    } as unknown as Project
    const start = { project, undo: [], redo: [] }
    const added = reducer(start, { type: 'addStudents', students: [st('1', 1), st('1', 2), st('1', 3), st('2', 1)] })
    expect(added.project.sheets.map(s => s.studentId)).toEqual(['1-1-1', '1-1-3'])
    expect(added.project.students.find(s => s.id === '1-1-2')!.absent).toBe(true)
    expect(added.project.marks).toEqual(project.marks)
    // まるごと入れかえると、2番の欠席の印が消えて、a2 が2番にずれる（この直しで防ぎたいこと）
    const replaced = reducer(start, { type: 'setStudents', students: [st('1', 1), st('1', 2), st('1', 3), st('2', 1)] })
    expect(replaced.project.sheets.map(s => s.studentId)).toEqual(['1-1-1', '1-1-2'])
  })

  it('足した組の答案をクラスごとに読み込んでも、前の組の割り当ては変わらない', () => {
    const project = {
      template: null, students: [st('1', 1), st('1', 2, true), st('1', 3)],
      sheets: [sh('a1', '1-1-1'), sh('a2', '1-1-3')], marks: { a1: { 1: 'o' } },
    } as unknown as Project
    let s = reducer({ project, undo: [], redo: [] }, { type: 'addStudents', students: [st('2', 1), st('2', 2)] })
    s = reducer(s, { type: 'setClassSheets', classKey: '1-2', sheets: [sh('b1', null), sh('b2', null)], signature: '' })
    expect(s.project.sheets.map(x => [x.id, x.studentId])).toEqual([['a1', '1-1-1'], ['a2', '1-1-3'], ['b1', '1-2-1'], ['b2', '1-2-2']])
    expect(s.project.marks).toEqual(project.marks)
  })
})
