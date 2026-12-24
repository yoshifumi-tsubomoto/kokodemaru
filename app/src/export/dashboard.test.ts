import { describe, expect, it } from 'vitest'
import { buildResults } from '../core/results'
import type { Question } from '../core/types'
import type { Project } from '../state/project'
import { buildManifest } from './dashboard'

const q = (no: number, points: number, viewpoint: Question['viewpoint']): Question => ({
  no, points, viewpoint, answerRect: { x: 0, y: 0, w: 1, h: 1 }, numberRect: { x: 0, y: 0, w: 1, h: 1 },
  answer: `答${no}`, kind: 'manual', choices: [],
})

const project: Project = {
  template: { pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], questions: [q(1, 2, 'knowledge'), q(2, 3, 'thinking')] },
  students: [
    { id: 'a', grade: '2', cls: 'A', num: 1, name: 'ダミー一郎', email: 'Dummy1@Example.jp ', absent: false },
    { id: 'b', grade: '2', cls: 'A', num: 2, name: 'ダミー二郎', email: 'dummy2@example.jp', absent: true },
    { id: 'c', grade: '2', cls: 'A', num: 3, name: 'ダミー三郎', email: '', absent: false },
  ],
  sheets: [
    { id: 's1', page: 1, studentId: 'a', confidence: 1, skewDeg: 0 },
    { id: 's3', page: 2, studentId: 'c', confidence: 1, skewDeg: 0 },
  ],
  marks: { s1: { 1: { result: 'correct' }, 2: { result: 'partial', score: 1 } }, s3: { 1: { result: 'wrong' } } },
}

describe('ダッシュボード用の結果の一覧', () => {
  const m = buildManifest(buildResults(project), { testId: 't1', title: '中間', showAnswers: true, now: new Date('2026-10-12T00:00:00Z') })

  it('答案があり、メールアドレスのある生徒だけを入れる（メールは小文字にそろえる）', () => {
    expect(m.students.map(s => s.email)).toEqual(['dummy1@example.jp'])
    expect(m.students[0]).toMatchObject({ label: '2年A組1番 ダミー一郎', total: 3, knowledge: 2, thinking: 1, marks: ['o', 1], image: 'images/001.jpg' })
  })

  it('平均と分布は、受けた全員（メールのない生徒も）で計算し、欠席者は数えない', () => {
    expect(m.count).toBe(2)
    expect(m.average).toBe(1.5)
    expect(m.distribution.reduce((s, b) => s + b.count, 0)).toBe(2)
  })

  it('正答を見せない設定なら、正答は入れない', () => {
    const hidden = buildManifest(buildResults(project), { testId: 't1', title: '中間', showAnswers: false })
    expect(hidden.questions.every(x => x.answer === null)).toBe(true)
  })

  it('手書きの見本は、正答を見せる設定で、見本を使う問題だけに入れる', () => {
    const t = project.template!
    const withKey: Project = { ...project, template: { ...t, handKey: true, questions: [t.questions[0], { ...t.questions[1], useHandKey: true }] } }
    const shown = buildManifest(buildResults(withKey), { testId: 't1', title: '中間', showAnswers: true, handKey: true })
    expect(shown.questions.map(x => x.keyImage)).toEqual([undefined, 'keys/q002.jpg'])
    const hidden = buildManifest(buildResults(withKey), { testId: 't1', title: '中間', showAnswers: false, handKey: true })
    expect(hidden.questions.some(x => x.keyImage)).toBe(false)
    // 見本を外したテスト（handKey がない）では、問題に印が残っていても入れない
    const off = buildManifest(buildResults(withKey), { testId: 't1', title: '中間', showAnswers: true, handKey: false })
    expect(off.questions.some(x => x.keyImage)).toBe(false)
  })
})
