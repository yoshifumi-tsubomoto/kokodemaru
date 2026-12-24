import { useState, type Dispatch } from 'react'
import { classLabel, mergeRoster, parseRoster, type Action, type Project } from '../state/project'
import { guardDemo } from './demo'

export default function RosterScreen({ project, dispatch }: { project: Project; dispatch: Dispatch<Action> }) {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  const preview = parseRoster(text)
  const has = project.students.length > 0

  /** 今の生徒はそのまま、新しい生徒だけを足す（同じ組・番の生徒は足さない） */
  async function add() {
    if (await guardDemo(project, dispatch, '本物の名簿')) return
    const { added, dup } = mergeRoster(project.students, preview)
    if (added.length) dispatch({ type: 'addStudents', students: added })
    setText('')
    setMsg((added.length ? `${added.length}人を名簿に足しました。` : '足す生徒はいませんでした。')
      + (dup.length ? `（${[...new Set(dup.map(classLabel))].join('・')}の${dup.length}人は、同じ組・番の生徒がもう名簿にいるので足していません。直したいときは「名簿を入れかえる」を使ってください）` : ''))
  }

  /** 名簿をまるごと入れかえる（欠席の印は消え、答案の割り当てはスキャン順に付け直す） */
  async function replace() {
    if (await guardDemo(project, dispatch, '本物の名簿')) return
    if (project.sheets.length && !confirm('名簿をまるごと入れかえますか？\n\n・今の生徒の欠席の印は、すべて外れます\n・答案は、スキャンの順に割り当て直します。欠席者がいた組では、採点ずみの答案が1人ずつずれて、別の生徒の点数になることがあります\n\n別の組を足したいだけなら、「キャンセル」を押して「名簿に足す」を使ってください。')) return
    dispatch({ type: 'setStudents', students: preview })
    setText('')
    setMsg('名簿を入れかえました。欠席の印を付け直して、「答案読み込み」で割り当てを確かめてください')
  }

  async function loadDummy(name: string) {
    if (!import.meta.env.DEV) return
    const res = await fetch(`/__samples/${name}`)
    if (res.ok) setText(await res.text())
  }

  return (
    <div className="page">
      <section>
        <h2>名簿の貼り付け</h2>
        <p className="hint">Excelの「学年・組・番・氏名・メールアドレス」の5列を選んでコピーし、下に貼り付けてください。学年の列はなくても構いません。見出し行は自動で無視します。</p>
        <textarea rows={8} value={text} onChange={e => setText(e.target.value)} placeholder={'2\t1\t1\tダミー 一郎\tdummy1@example.ed.jp\n2\t1\t2\t…'} />
        {has && (
          <p className="hint">
            <b>このテストを、別の組でも採点するとき</b>：その組の名簿だけを貼り付けて「名簿に足す」を押し、「答案読み込み」の「クラスごとに答案を読み込む」で、その組のPDFを読み込んでください。今の生徒の欠席の印と、採点ずみの答案の割り当ては変わりません。
          </p>
        )}
        <div>
          {has ? (
            <>
              <button className="primary" disabled={!preview.length} onClick={add}>
                {preview.length}人を名簿に足す（今の生徒はそのまま）
              </button>
              <button disabled={!preview.length} onClick={replace}>名簿を入れかえる</button>
            </>
          ) : (
            <button disabled={!preview.length} onClick={() => { dispatch({ type: 'setStudents', students: preview }); setText(''); setMsg('') }}>
              {preview.length}人を名簿に登録
            </button>
          )}
          {import.meta.env.DEV && (
            <>
              {/* 開発用: 架空の生徒の名簿を入れる（本番のビルドには含まれない） */}
              <button className="dev" onClick={() => loadDummy('dummy-roster-35.tsv')}>ダミー名簿（35人）</button>
              <button className="dev" onClick={() => loadDummy('dummy-roster.tsv')}>ダミー名簿（10人・ダミー答案用）</button>
            </>
          )}
        </div>
        {msg && <p className="packmsg">{msg}</p>}
      </section>

      <section>
        <h2>名簿（{project.students.length}人）</h2>
        <p className="hint">欠席の生徒にチェックを入れると、スキャンの順番から自動で外します。</p>
        <table className="list">
          <thead><tr><th>学年</th><th>組</th><th>番</th><th>氏名</th><th>メール</th><th>欠席</th></tr></thead>
          <tbody>
            {project.students.map(s => (
              <tr key={s.id} className={s.absent ? 'absent' : ''}>
                <td>{s.grade}</td><td>{s.cls}</td><td>{s.num}</td><td>{s.name}</td><td>{s.email}</td>
                <td><input type="checkbox" checked={s.absent} onChange={() => dispatch({ type: 'toggleAbsent', studentId: s.id })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
