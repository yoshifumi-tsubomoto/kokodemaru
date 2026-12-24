import { describe, expect, it } from 'vitest'
import { applyChanges, markFromScore, scoreOf } from './grading'
import { assignInOrder, countIssues, countMessage, parseRoster, reducer, type State } from '../state/project'

describe('採点結果', () => {
  it('数字の入力：配点と同じなら〇、0なら✕、それ以外は部分点', () => {
    expect(markFromScore(3, 3)).toEqual({ result: 'correct' })
    expect(markFromScore(0, 3)).toEqual({ result: 'wrong' })
    expect(markFromScore(2, 3)).toEqual({ result: 'partial', score: 2 })
    expect(scoreOf({ result: 'correct' }, 4)).toBe(4)
    expect(scoreOf(undefined, 4)).toBeNull()
  })

  it('変更の適用と取り消し', () => {
    const changes = [{ sheetId: 'a', qno: 1, after: { result: 'correct' as const } }]
    const m = applyChanges({}, changes, 'forward')
    expect(m.a[1]).toEqual({ result: 'correct' })
    expect(applyChanges(m, changes, 'backward').a[1]).toBeUndefined()
  })

  it('アンドゥ・リドゥ', () => {
    let s: State = { project: { template: null, students: [], sheets: [], marks: {} }, undo: [], redo: [] }
    s = reducer(s, { type: 'grade', entry: { description: 'x', changes: [{ sheetId: 'a', qno: 1, after: { result: 'wrong' } }] } })
    expect(s.project.marks.a[1].result).toBe('wrong')
    s = reducer(s, { type: 'undo' })
    expect(s.project.marks.a[1]).toBeUndefined()
    s = reducer(s, { type: 'redo' })
    expect(s.project.marks.a[1].result).toBe('wrong')
  })
})

describe('名簿', () => {
  it('Excelからの貼り付けを読み、見出し行は飛ばす', () => {
    const st = parseRoster('組\t番\t氏名\tメール\n１\t２\tダミー 太郎\ty@example.jp\n')
    expect(st).toHaveLength(1)
    expect(st[0]).toMatchObject({ grade: '', cls: '1', num: 2, name: 'ダミー 太郎', email: 'y@example.jp' })
  })

  it('学年の列があっても読める（「2年」「1組」のような書き方も可）', () => {
    const st = parseRoster('学年\t組\t番\t氏名\tメール\n2\t3\t15\tダミー 花子\th@example.jp\n２年\t１組\t１番\tダミー 一\t')
    expect(st).toHaveLength(2)
    expect(st[0]).toMatchObject({ id: '2-3-15', grade: '2', cls: '3', num: 15, name: 'ダミー 花子', email: 'h@example.jp' })
    expect(st[1]).toMatchObject({ grade: '2', cls: '1', num: 1, name: 'ダミー 一' })
  })

  it('組が「A」のような文字でも読める', () => {
    const st = parseRoster('2\tA\t3\tダミー 三\t\nA組\t4\tダミー 四\t')
    expect(st[0]).toMatchObject({ grade: '2', cls: 'A', num: 3, name: 'ダミー 三' })
    expect(st[1]).toMatchObject({ grade: '', cls: 'A', num: 4, name: 'ダミー 四' })
  })

  it('欠席者を飛ばしてスキャン順に割り当てる', () => {
    const students = parseRoster('1\t1\tA\n1\t2\tB\n1\t3\tC').map(s => ({ ...s, absent: s.num === 2 }))
    const sheets = [1, 2].map(p => ({ id: `s${p}`, page: p, studentId: null, confidence: 1, skewDeg: 0 }))
    expect(assignInOrder(sheets, students).map(s => s.studentId)).toEqual(['1-1', '1-3'])
  })
})

describe('答案の枚数と出席者の数', () => {
  const students = parseRoster('2\t1\t1\tダミー 一\t\n2\t1\t2\tダミー 二\t\n2\t2\t1\tダミー 三\t').map(s => ({ ...s, absent: s.name === 'ダミー 二' }))
  const sheet = (i: number, x: object = {}) => ({ id: `s${i}`, page: i, studentId: null, confidence: 1, skewDeg: 0, ...x })
  it('1つのPDFで読み込んだ答案が多い・少ない・同じ', () => {
    expect(countIssues([sheet(1), sheet(2), sheet(3)], students)).toEqual([{ label: '', sheets: 3, present: 2 }])
    expect(countIssues([sheet(1)], students)).toEqual([{ label: '', sheets: 1, present: 2 }])
    expect(countIssues([sheet(1), sheet(2)], students)).toEqual([])
  })
  it('クラスごとに比べ、追加で読み込んだ答案は数えない', () => {
    const r = countIssues([sheet(1, { cls: '2-1' }), sheet(2, { cls: '2-1' }), sheet(3, { cls: '2-2' }), sheet(4, { late: true })], students)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ sheets: 2, present: 1 })
    expect(countMessage(r[0])).toContain('1枚多く')
    expect(countMessage({ label: '', sheets: 1, present: 3 })).toContain('2枚少なく')
  })
})

describe('答案の追加読み込みと手で決めた割り当て', () => {
  const base = (): State => {
    const students = parseRoster('1\t1\tA\n1\t2\tB\n1\t3\tC').map(s => ({ ...s, absent: s.num === 2 }))
    const sheets = [1, 2].map(p => ({ id: `s${p}`, page: p, studentId: null, confidence: 1, skewDeg: 0 }))
    let s: State = { project: { template: null, students: [], sheets: [], marks: {} }, undo: [], redo: [] }
    s = reducer(s, { type: 'setStudents', students })
    s = reducer(s, { type: 'setSheets', sheets, signature: '' })
    return reducer(s, { type: 'grade', entry: { description: '', changes: [{ sheetId: 's1', qno: 1, after: { result: 'correct' } }] } })
  }

  it('追加した答案は、答案のない欠席者に割り当て、採点結果は消さない', () => {
    const s = reducer(base(), { type: 'addSheets', sheets: [{ id: 'late1', page: 1, studentId: null, confidence: 1, skewDeg: 0 }] })
    expect(s.project.sheets.map(x => x.studentId)).toEqual(['1-1', '1-3', '1-2'])
    expect(s.project.sheets[2]).toMatchObject({ manual: true, late: true })
    expect(s.project.marks.s1[1].result).toBe('correct')
  })

  it('欠席のチェックを変えても、追加した答案・手で決めた割り当ては動かない', () => {
    let s = reducer(base(), { type: 'addSheets', sheets: [{ id: 'late1', page: 1, studentId: null, confidence: 1, skewDeg: 0 }] })
    s = reducer(s, { type: 'toggleAbsent', studentId: '1-2' }) // B の欠席を外す
    expect(s.project.sheets.map(x => x.studentId)).toEqual(['1-1', '1-3', '1-2'])
    s = reducer(s, { type: 'assignSheet', sheetId: 's2', studentId: '1-1' })
    s = reducer(s, { type: 'toggleAbsent', studentId: '1-3' })
    expect(s.project.sheets.find(x => x.id === 's2')!.studentId).toBe('1-1')
  })
})
