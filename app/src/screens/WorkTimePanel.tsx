// 出力の画面の「作業時間」：段階ごとの時間（操作・処理待ち・ほかの画面）、答案1枚あたり・採点1欄あたり、版ごと
import { useMemo } from 'react'
import { formatDuration, KIND_LABELS, summarizeWork, sumKinds, workRows } from '../core/worktime'
import type { Project } from '../state/project'

export default function WorkTimePanel({ project }: { project: Project }) {
  const sum = useMemo(() => summarizeWork(project.workLog), [project.workLog])
  const rows = workRows(sum)
  const total = sumKinds(sum.total)
  const sheets = project.sheets.length
  const graded = Object.values(project.marks).reduce((n, m) => n + Object.keys(m).length, 0)
  const gradingMs = sumKinds(sum.byPhase.grading)
  const hasAway = sum.total.away > 0
  return (
    <section>
      <h2>作業時間（このテスト）</h2>
      {!rows.length ? <p className="hint">まだ記録がありません。操作を始めると、段階（画面の上のタブ）ごとに自動で記録します。</p> : <>
        <table className="list worktime">
          <thead><tr><th>段階</th><th>{KIND_LABELS.work}</th><th>{KIND_LABELS.wait}</th>{hasAway && <th>{KIND_LABELS.away}</th>}<th>計</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.label} className={r.label === '合計' ? 'sumrow' : ''}>
                <td>{r.label}</td><td>{formatDuration(r.t.work)}</td><td>{r.t.wait ? formatDuration(r.t.wait) : '—'}</td>
                {hasAway && <td>{r.t.away ? formatDuration(r.t.away) : '—'}</td>}
                <td><b>{formatDuration(r.total)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="stats">
          {sheets > 0 && <div><small>答案1枚あたり（全体）</small><b>{formatDuration(total / sheets)}</b></div>}
          {sheets > 0 && gradingMs > 0 && <div><small>答案1枚あたり（採点）</small><b>{formatDuration(gradingMs / sheets)}</b></div>}
          {graded > 0 && gradingMs > 0 && <div><small>採点1欄あたり</small><b>{formatDuration(gradingMs / graded)}</b></div>}
        </div>
        {sum.byVersion.length > 1 && (
          <p className="hint">版ごとの合計：{sum.byVersion.map(v => `${v.version} ${formatDuration(sumKinds(v.total))}`).join('、')}</p>
        )}
      </>}
      <ul className="hintlist">
        <li><b>操作</b>：キー・クリック・ホイールで操作していた時間。2分操作がなければ、最後に操作したところで止まります（待った2分は数えません）</li>
        <li><b>処理待ち</b>：答案の読み込みや AI の返事など、アプリが処理していた時間（操作がなくても数えます）</li>
        {hasAway && <li><b>ほかの画面</b>：「AI読み取り」の段階で、ほかのタブ（Gemini など）にいた時間（1回につき10分まで）</li>}
        <li>アプリのタブを隠すと（ほかのタブやアプリに移ると）、すぐ止まります。時間の記録には、答案や生徒のことは入れていません</li>
        <li>版も一緒に記録しています。「テストの一覧」で、テストごと（版ごと）の答案1枚あたりの時間を比べられます。Excel には「作業時間」のシートで入ります</li>
      </ul>
    </section>
  )
}
