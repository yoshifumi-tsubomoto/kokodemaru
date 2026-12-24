// 画面で見る S-P表（Excel の S-P表と同じ中身）と、決まりに沿った解説。端末の中だけで作り、外には送らない
import { useMemo, useState } from 'react'
import type { Results } from '../core/results'
import { buildSp } from '../core/sp'
import { spComments } from '../core/spComment'

const pct = (v: number) => `${Math.round(v * 100)}%`
const VIEW = { knowledge: '知識・技能', thinking: '思考・判断・表現' } as const

export default function SpView({ results, onOpenSheet }: {
  /** 採点結果（実名を隠す設定なら、仮の名前の名簿で作ったもの） */
  results: Results
  /** 生徒の名前を押したら、その生徒の答案を開く */
  onOpenSheet?: (sheetId: string) => void
}) {
  const { questions, rows } = results
  const classes = useMemo(() => {
    const keys = [...new Set(rows.filter(r => r.student).map(r => `${r.grade}-${r.cls}`))]
    return keys.map(k => {
      const r = rows.find(x => x.student && `${x.grade}-${x.cls}` === k)!
      return { key: k, label: `${r.grade ? `${r.grade}年` : ''}${r.cls}組` }
    })
  }, [rows])
  const [cls, setCls] = useState<string>('')
  const took = useMemo(() => rows.filter(r => !r.absent && !r.unassigned && (!cls || `${r.grade}-${r.cls}` === cls)), [rows, cls])
  const sp = useMemo(() => buildSp(took.map(r => r.marks), questions.length), [took, questions.length])
  const comments = useMemo(() => spComments(sp, {
    nameOf: i => took[i].name,
    questionOf: j => `問${questions[j].no}`,
    viewpointOf: j => VIEW[questions[j].viewpoint],
    ungraded: took.reduce((n, r) => n + r.marks.filter(x => !x).length, 0),
  }), [sp, took, questions])

  if (!took.length || !questions.length) return <p className="hint">採点した答案がまだありません。</p>
  const warn = (c: number | null) => (c === null ? '' : c >= 0.75 ? ' warn2' : c >= 0.5 ? ' warn1' : '')

  return (
    <div className="spview">
      {classes.length > 1 && (
        <div className="row">
          <label>クラス <select value={cls} onChange={e => setCls(e.target.value)}>
            <option value="">全体</option>
            {classes.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select></label>
        </div>
      )}
      <div className="spscroll">
        <table className="sptable">
          <thead>
            <tr>
              <th>順</th><th>組</th><th>番</th><th className="name">氏名</th>
              {sp.problems.map(p => <th key={p.index} className={questions[p.index].viewpoint === 'thinking' ? 'think' : ''}>問{questions[p.index].no}</th>)}
              <th>得点</th><th>正答率</th><th>注意係数</th><th className="type">生徒の類型</th>
            </tr>
          </thead>
          <tbody>
            {sp.students.map((st, k) => {
              const r = took[st.index]
              return (
                <tr key={st.index}>
                  <td>{k + 1}</td><td>{r.cls}</td><td>{r.num ?? ''}</td>
                  <td className={`name${st.score === 0 ? ' sline' : ''}`}>
                    {onOpenSheet && r.sheetId ? <button className="link" title="この生徒の答案を開く" onClick={() => onOpenSheet(r.sheetId!)}>{r.name}</button> : r.name}
                  </td>
                  {st.row.map((u, j) => (
                    <td key={j} className={[u ? 'one' : 'zero', j === st.score - 1 && 'sline', k === sp.problems[j].correct - 1 && 'pline'].filter(Boolean).join(' ')}>{u}</td>
                  ))}
                  <td>{st.score}</td><td>{pct(st.rate)}</td>
                  <td className={warn(st.caution)}>{st.caution === null ? '' : st.caution.toFixed(2)}</td>
                  <td className="type">{st.type}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr><td colSpan={4}>正答者数</td>{sp.problems.map(p => <td key={p.index}>{p.correct}</td>)}<td colSpan={4} /></tr>
            <tr><td colSpan={4}>正答率</td>{sp.problems.map(p => <td key={p.index}>{pct(p.rate)}</td>)}<td colSpan={4} /></tr>
            <tr><td colSpan={4}>注意係数</td>{sp.problems.map(p => <td key={p.index} className={warn(p.caution)}>{p.caution === null ? '' : p.caution.toFixed(2)}</td>)}<td colSpan={4} /></tr>
            <tr><td colSpan={4}>問題の類型</td>{sp.problems.map(p => <td key={p.index} title={p.type}>{p.type.split(' ')[0]}</td>)}<td colSpan={4} /></tr>
          </tfoot>
        </table>
      </div>
      <p className="hint">赤の縦線＝S 曲線（生徒の得点の位置）、青の横線＝P 曲線（問題の正答者数の位置）。注意係数 0.5 以上は黄、0.75 以上は橙。1＝正答（満点）、0＝それ以外。欠席者は入れていません。</p>
      <div className="spcomments">
        <h3>結果の解説（S-P表の数から、決まりに沿って作った文です）</h3>
        {comments.map(c => (
          <section key={c.title}>
            <h4>{c.title}</h4>
            <ul>{c.lines.map((t, i) => <li key={i}>{t}</li>)}</ul>
          </section>
        ))}
      </div>
    </div>
  )
}
