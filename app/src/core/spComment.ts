// S-P表の結果から、決まりに沿って解説の文を作る（AI は使わない。端末の中だけで作る）。
// 類型は先生の見立ての手がかりで、生徒・保護者にそのまま見せる言葉ではない
import type { SpTable } from './sp'

export interface SpCommentSection {
  title: string
  lines: string[]
}

export interface SpCommentContext {
  /** 生徒の表示名（buildSp に渡した並びの番号 → 名前） */
  nameOf: (index: number) => string
  /** 問題の表示（buildSp に渡した並びの番号 → 「問3」など） */
  questionOf: (index: number) => string
  /** 問題の観点（buildSp に渡した並びの番号 → 知識・技能／思考・判断・表現） */
  viewpointOf: (index: number) => string
  /** 未採点の欄の数（あれば、0 として数えていることを書く） */
  ungraded?: number
}

const pct = (v: number) => `${Math.round(v * 100)}%`
const list = (xs: string[], max = 8) => (xs.length > max ? `${xs.slice(0, max).join('、')} ほか${xs.length - max}人` : xs.join('、'))

/** 類型ごとの読み方（注意係数が高い類型と、得点率の低い類型） */
const ADVICE: Record<string, string> = {
  "A'": '力はあるのに、易しい問題を落としています。うっかりミスや問題の読み違いがないか、見直しの習慣を確かめましょう',
  "B'": '理解が不安定で、正答・誤答にむらがあります。どの問題でつまずいたかを答案で確かめましょう',
  "C'": '学習がまだ定着しておらず、答え方にもむらがあります。個別に声をかけ、つまずきの元を確かめましょう',
  C: '基礎の問題から順につまずいています。易しい問題から積み上げる手だてを考えましょう',
}

export function spComments(sp: SpTable, ctx: SpCommentContext): SpCommentSection[] {
  const n = sp.students.length, m = sp.problems.length
  if (!n || !m) return []
  const out: SpCommentSection[] = []
  const avgRate = sp.students.reduce((a, s) => a + s.rate, 0) / n
  const cautionS = sp.students.filter(s => s.caution !== null && s.caution >= 0.5)
  const cautionP = sp.problems.filter(p => p.caution !== null && p.caution >= 0.5)

  // 1. 全体
  const whole = [
    `受験者 ${n}人・${m}問。平均の正答率は ${pct(avgRate)}（満点の問題だけを正答として数えています）。`,
    `注意係数が0.5以上の生徒は ${cautionS.length}人（${pct(cautionS.length / n)}）、問題は ${cautionP.length}問です。`,
    cautionS.length / n >= 0.25
      ? '注意係数の高い生徒が多く、学級の中で答え方のばらつきが大きいテストです。易しい問題を落としている生徒や、問題の作りに偏りがないかを確かめましょう。'
      : 'おおむね、易しい問題から順に正答している傾向（全体の傾向どおり）です。',
  ]
  if (ctx.ungraded) whole.unshift(`⚠ 未採点の欄が ${ctx.ungraded} あり、0（誤答）として数えています。採点を終えてから見てください。`)
  out.push({ title: '全体のようす', lines: whole })

  // 2. 気になる生徒（類型ごと）
  const byType = new Map<string, string[]>()
  for (const s of sp.students) {
    const code = s.type.split(' ')[0]
    if (!ADVICE[code]) continue
    const mark = s.caution !== null && s.caution >= 0.75 ? '（特に注意）' : ''
    byType.set(code, [...(byType.get(code) ?? []), `${ctx.nameOf(s.index)}${mark}`])
  }
  const studentLines = ["A'", "B'", "C'", 'C']
    .filter(code => byType.has(code))
    .map(code => {
      const name = sp.students.find(s => s.type.startsWith(code + ' '))!.type
      return `${name}：${list(byType.get(code)!)}。${ADVICE[code]}。`
    })
  out.push({ title: '気になる生徒', lines: studentLines.length ? studentLines : ['注意係数の高い生徒や、得点率の低い生徒はいません。'] })

  // 3. 見直したい問題（異質）
  out.push({
    title: '見直したい問題',
    lines: cautionP.length
      ? cautionP.map(p => `${ctx.questionOf(p.index)}（正答率 ${pct(p.rate)}・注意係数 ${p.caution!.toFixed(2)}）：得点の高い生徒が間違え、低い生徒が正答しています。問題文・選択肢・正答・採点のしかたを確かめましょう。`)
      : ['注意係数の高い問題はありません。問題の作りは、おおむね学級の力の順に合っています。'],
  })

  // 4. 難しかった問題
  const hard = sp.problems.filter(p => p.rate < 0.5)
  const hardLines = hard.slice(0, 10).map(p => `${ctx.questionOf(p.index)}（${ctx.viewpointOf(p.index)}）：正答率 ${pct(p.rate)}`)
  if (hard.length > 10) hardLines.push(`ほか ${hard.length - 10}問`)
  if (hard.length) {
    const think = hard.filter(p => ctx.viewpointOf(p.index) === '思考・判断・表現').length
    if (hard.length >= 2 && think / hard.length >= 0.6) hardLines.push('正答率の低い問題は、「思考・判断・表現」の問題に多くなっています。')
    else if (hard.length >= 2 && think / hard.length <= 0.4) hardLines.push('正答率の低い問題は、「知識・技能」の問題に多くなっています。基礎の定着を確かめましょう。')
  }
  out.push({ title: '正答率が50%に届かなかった問題', lines: hardLines.length ? hardLines : ['すべての問題で、半分以上の生徒が正答しています。'] })

  out.push({
    title: '使うときの注意',
    lines: ['類型や注意係数は、先生が見立てるための手がかりです。生徒や保護者にそのまま見せる言葉ではありません。答案と、ふだんのようすと合わせて読んでください。'],
  })
  return out
}
