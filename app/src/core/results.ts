// 採点結果の一覧表（Excel出力・集計用）を作る。名簿のすべての生徒を名簿の順に並べ、欠席者の行も空欄で残す
import type { Project, Student } from '../state/project'
import { getMark, scoreOf, type Mark } from './grading'
import type { Question } from './types'

export interface ResultRow {
  grade: string
  cls: string
  num: number | null
  name: string
  /** 名簿の生徒（未割り当ての答案なら undefined） */
  student?: Student
  /** 答案がない（欠席・未提出） */
  absent: boolean
  /** 答案はあるが名簿の生徒に割り当てられていない */
  unassigned: boolean
  marks: (Mark | undefined)[]
  /** 答案の ID（答案がなければ undefined）。S-P表から、その生徒の答案を開くのに使う */
  sheetId?: string
  /** 問題ごとの得点。欠席・未採点は null */
  scores: (number | null)[]
  total: number | null
  knowledge: number | null
  thinking: number | null
  /** 未採点の問題の数 */
  ungraded: number
}

export interface QuestionStat {
  /** 採点済みの人数 */
  graded: number
  average: number | null
  /** 満点（〇）の割合 0〜1 */
  correctRate: number | null
}

export interface Results {
  questions: Question[]
  rows: ResultRow[]
  stats: QuestionStat[]
  maxTotal: number
  maxKnowledge: number
  maxThinking: number
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

export function buildResults(project: Project): Results {
  const questions = project.template?.questions ?? []
  const sheetOfStudent = new Map(project.sheets.filter(s => s.studentId).map(s => [s.studentId!, s]))

  const rowFor = (base: Omit<ResultRow, 'marks' | 'scores' | 'total' | 'knowledge' | 'thinking' | 'ungraded' | 'sheetId'>, sheetId?: string): ResultRow => {
    if (!sheetId) {
      return { ...base, marks: questions.map(() => undefined), scores: questions.map(() => null), total: null, knowledge: null, thinking: null, ungraded: 0 }
    }
    const marks = questions.map(q => getMark(project.marks, sheetId, q.no))
    const scores = questions.map((q, i) => scoreOf(marks[i], q.points))
    const part = (vp: Question['viewpoint']) => sum(scores.filter((s, i) => s !== null && questions[i].viewpoint === vp) as number[])
    return {
      ...base, sheetId, marks, scores,
      total: sum(scores.filter(s => s !== null) as number[]),
      knowledge: part('knowledge'),
      thinking: part('thinking'),
      ungraded: scores.filter(s => s === null).length,
    }
  }

  const rows: ResultRow[] = project.students.map(st => {
    const sheet = sheetOfStudent.get(st.id)
    return rowFor({ grade: st.grade, cls: st.cls, num: st.num, name: st.name, student: st, absent: !sheet, unassigned: false }, sheet?.id)
  })
  // 名簿の生徒に割り当てられていない答案も、取りこぼさないように最後に並べる
  for (const sh of project.sheets.filter(s => !s.studentId)) {
    rows.push(rowFor({ grade: '', cls: '', num: null, name: `（未割り当て：${sh.page}枚目）`, absent: false, unassigned: true }, sh.id))
  }

  const stats = questions.map((_, i) => {
    const got = rows.filter(r => !r.absent && r.scores[i] !== null)
    return {
      graded: got.length,
      average: got.length ? sum(got.map(r => r.scores[i]!)) / got.length : null,
      correctRate: got.length ? got.filter(r => r.marks[i]?.result === 'correct').length / got.length : null,
    }
  })
  const maxOf = (vp?: Question['viewpoint']) => sum(questions.filter(q => !vp || q.viewpoint === vp).map(q => q.points))
  return { questions, rows, stats, maxTotal: maxOf(), maxKnowledge: maxOf('knowledge'), maxThinking: maxOf('thinking') }
}
