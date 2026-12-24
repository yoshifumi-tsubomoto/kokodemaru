import { describe, expect, it } from 'vitest'
import { emptyProject, readingKey, type Project } from '../state/project'
import { regradeProject, remapSheetIds } from './tests'

const sheet = (id: string) => ({ id, page: 1, studentId: 'A-1', confidence: 1, skewDeg: 0 })

describe('採点だけやり直す写し', () => {
  const p: Project = {
    ...emptyProject,
    title: '期末',
    localId: 'old',
    testId: 'dash',
    sheets: [sheet('s9-1'), sheet('s9-12')],
    marks: { 's9-1': { 1: { result: 'correct' } } } as unknown as Project['marks'],
    annotations: { 's9-12': [] },
    aiReadings: { [readingKey('s9-1', 3)]: { text: 'きこう' }, [readingKey('s9-12', 3)]: { text: 'ようぶん' } } as unknown as Project['aiReadings'],
    workLog: [
      { phase: 'ai', kind: 'work', start: 0, end: 1000, version: '1.7.6' },
      { phase: 'grading', kind: 'work', start: 1000, end: 5000, version: '1.7.6' },
    ],
  }
  const map = new Map([['s9-1', 'c1-1'], ['s9-12', 'c1-2']])

  it('答案の番号を付け直す（s9-1 が s9-12 にまざらない）', () => {
    const q = remapSheetIds(p, map)
    expect(q.sheets.map(s => s.id)).toEqual(['c1-1', 'c1-2'])
    expect(Object.keys(q.aiReadings ?? {}).sort()).toEqual(['c1-1:3', 'c1-2:3'])
    expect(q.aiReadings?.['c1-2:3']).toEqual({ text: 'ようぶん' })
  })

  it('〇✕・書き込み・採点の時間を空にし、ほかは残す', () => {
    const q = regradeProject(p, map, 'new')
    expect(q.marks).toEqual({})
    expect(q.annotations).toEqual({})
    expect(q.localId).toBe('new')
    expect(q.testId).toBeUndefined()
    expect(q.title).toBe('期末（採点やり直し）')
    expect(q.workLog?.map(s => s.phase)).toEqual(['ai'])
    expect(q.sheets.map(s => s.studentId)).toEqual(['A-1', 'A-1'])
    // 元のテストは変わらない
    expect(p.sheets[0].id).toBe('s9-1')
    expect(Object.keys(p.marks)).toEqual(['s9-1'])
  })
})
