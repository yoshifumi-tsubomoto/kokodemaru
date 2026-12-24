// テストの一覧：今のテストと、しまってあるテスト。新しいテストを始める・開く・画像を外して軽くする・消す
import { useEffect, useState, type Dispatch } from 'react'
import type { Action, Project } from '../state/project'
import { formatBytes } from '../store/storageGuard'
import { loadImages } from '../store/images'
import { appendWork, formatDuration, summarizeWork, sumKinds } from '../core/worktime'
import { workClock } from './workClockStore'
import { deleteTest, freshProject, makeRegradeCopy, hasContent, lighten, listTests, stashCurrent, takeOut, testSizes, testTitle, type TestEntry, type TestSize } from '../store/tests'

/** 時計が今数えている分も、しまうテストの作業時間に入れる */
const withClock = (p: Project): Project => ({ ...p, workLog: appendWork(p.workLog, workClock.take()) })

/** 作業時間の欄：合計、答案1枚あたり、記録した版（記録がなければ —） */
function workCell(ms: number, sheets: number, versions?: string[]) {
  if (!ms) return <span className="muted">—</span>
  return <>
    {formatDuration(ms)}
    {sheets > 0 && <small className="sizenote">1枚あたり {formatDuration(ms / sheets)}</small>}
    {versions?.length ? <small className="sizenote">版 {versions.join('・')}</small> : null}
  </>
}

/** しまってから、これだけたったテストには「画像を外せるかも」と目印を付ける */
const STALE_DAYS = 60

export default function TestsPanel({ project, saved, dispatch, onClose }: {
  project: Project
  /** 今のテストの保存が済んでいる */
  saved: boolean
  dispatch: Dispatch<Action>
  onClose: () => void
}) {
  const [tests, setTests] = useState<TestEntry[]>([])
  const [sizes, setSizes] = useState<Map<string, TestSize>>(new Map())
  const [keepRoster, setKeepRoster] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  /** cur：今のテスト（切り替えた直後は、まだ画面に届いていない新しいテストを渡す） */
  async function refresh(cur: Project = project) {
    const list = await listTests()
    setTests(list)
    setSizes(await testSizes(cur, list))
  }
  // 開いたときと、今のテストが入れかわったとき
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh().catch(() => {}) }, [project.localId])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    try { await fn() } catch (e) { setMsg(`できませんでした：${(e as Error).message}`) } finally { setBusy(false) }
  }

  const startNew = () => run(async () => {
    if (hasContent(project) && !confirm(`今のテスト「${testTitle(project)}」を一覧にしまって、新しいテストを始めますか？（しまったテストは、あとで開けます）`)) return
    await stashCurrent(withClock(project))
    const next = await freshProject(project, keepRoster)
    await loadImages(next)
    dispatch({ type: 'load', project: next })
    setMsg('新しいテストを始めました。「① 正答例」から読み込んでください')
    await refresh(next)
  })

  const regrade = () => run(async () => {
    if (!confirm(`「${testTitle(project)}」の採点だけを、やり直しますか？

・今のテストは、〇✕も時間もそのまま一覧にしまいます（あとで開けます）
・〇✕と答案への書き込みを空にした写し「${testTitle(project)}（採点やり直し）」を作り、今のテストにします
・写しには、正答例・名簿・答案・AIの読み取り・採点基準（別解）と、採点のほかの段階の時間が入ります。採点の時間は 0 から数えます
・答案の画像を複製するので、この端末の保存場所をそのぶん使います`)) return
    // 今のテストをしまうのは makeRegradeCopy の中（時計の分を足してから）
    const next = await makeRegradeCopy(withClock(project))
    await loadImages(next)
    dispatch({ type: 'load', project: next })
    setMsg(`写し「${testTitle(next)}」を作りました。「⑤ 採点」からやり直してください`)
    await refresh(next)
  })

  const open = (t: TestEntry) => run(async () => {
    if (hasContent(project) && !confirm(`今のテスト「${testTitle(project)}」を一覧にしまって、「${t.title}」を開きますか？`)) return
    await stashCurrent(withClock(project))
    const next = await takeOut(t.id)
    await loadImages(next)
    dispatch({ type: 'load', project: next })
    setMsg(`「${t.title}」を開きました`)
    await refresh(next)
  })

  const makeLight = (t: TestEntry) => run(async () => {
    const sz = sizes.get(t.id)
    const change = sz ? `${formatBytes(sz.total)} → 約${formatBytes(sz.total - sz.answers)}` : ''
    if (!confirm(`「${t.title}」の答案の画像を外して、軽くしますか？\n\n軽くなるもの：この端末の保存場所（使っている量）${change ? `が ${change} になります` : ''}。採点の速さやアプリを開く速さは変わりません。\n\n使うとき：採点と返却が済み、点数の問い合わせの期間が過ぎたら（なるべく早く）\n\n・残るもの：採点結果・名簿・正答例（結果の確認と Excel の出力はできます）\n・できなくなること：答案の画像を見る、返却用PDFを作る、採点を直す、遅れて受けた生徒の答案を足す（元に戻せません）
・このテストを、これから別の組でも採点するときは、まだ軽くしないでください（全部の組の採点と返却が済んでから）

※ 生徒ダッシュボードの答案の画像は消えません。生徒に見せる期間が終わったら、ダッシュボードの管理画面で「公開をやめる」を押してください。`)) return
    await lighten(t.id)
    setMsg(`「${t.title}」を軽くしました${change ? `（${change}）` : ''}`)
    await refresh()
  })

  const remove = (t: TestEntry) => run(async () => {
    if (!confirm(`「${t.title}」を、採点結果・答案の画像ともに消しますか？（元に戻せません）`)) return
    await deleteTest(t.id)
    setMsg(`「${t.title}」を消しました`)
    await refresh()
  })

  const graded = Object.values(project.marks).reduce((n, m) => n + Object.keys(m).length, 0)
  return (
    <div className="settings-backdrop" onClick={onClose}>
      <div className="settings safety tests" onClick={e => e.stopPropagation()}>
        <h2>📂 テストの一覧</h2>
        <p className="hint-inline">この端末に、いくつものテストを置いておけます。開けるのは一度に1つです。データはどれも、この端末のこのブラウザの中だけにあります。</p>

        <h3>今のテスト</h3>
        <table className="list">
          <tbody>
            <tr>
              <td><b>{hasContent(project) ? testTitle(project) : '（まだ何も読み込んでいません）'}</b>{project.light && <span className="lighttag">軽量</span>}</td>
              <td>答案 {project.sheets.length}枚</td><td>採点 {graded}欄</td>
              <td>{workCell(sumKinds(summarizeWork(project.workLog).total), project.sheets.length, summarizeWork(project.workLog).byVersion.map(v => v.version))}</td>
              <td>{formatBytes(sizes.get('current')?.total ?? 0)}</td>
            </tr>
          </tbody>
        </table>
        <div className="row tests-new">
          <label><input type="checkbox" checked={keepRoster} onChange={e => setKeepRoster(e.target.checked)} /> 名簿を引き継ぐ</label>
          <button className="primary" disabled={busy || !saved} title={saved ? '' : '保存が済むまで、少し待ってください'} onClick={startNew}>新しいテストを始める</button>
          {project.template && project.sheets.length > 0 && !project.light && (
            <button disabled={busy || !saved} onClick={regrade}
              title="今のテストはそのまま残し、〇✕を空にした写しを作って、採点だけをやり直します（採点の時間を測り直すときなど）">採点だけやり直す（写しを作る）</button>
          )}
        </div>

        <h3>しまってあるテスト（{tests.length}）</h3>
        {tests.length > 0 && (
          <p className="hint-inline">
            <b>同じテストを、あとで別の組でも採点するとき</b>は、新しいテストを始めずに、そのテストを「開く」→「名簿」でその組を「名簿に足す」→「答案読み込み」の「クラスごとに答案を読み込む」で、その組のPDFを読み込みます。問題・正答例・解答用紙・採点基準は、入れ直さずにそのまま使えます。前の組の採点結果も残り、学年全体の S-P表や反応表も出せます。
          </p>
        )}
        {tests.length ? (
          <table className="list">
            <thead><tr><th>テスト</th><th>しまった日</th><th>答案</th><th>採点</th><th title="作業時間の合計と、答案1枚あたり。版を比べると、アプリの改善で時間が短くなったかが分かります">作業時間</th><th>量</th><th></th></tr></thead>
            <tbody>
              {tests.map(t => (
                <tr key={t.id}>
                  <td>{t.title}{t.light && <span className="lighttag" title="答案の画像を外してあります">軽量</span>}
                    {!t.light && Date.now() - new Date(t.savedAt).getTime() > STALE_DAYS * 86400000 && (
                      <span className="staletag" title="返却と点数の問い合わせが済んでいれば、答案の画像を外せます">{STALE_DAYS}日以上前</span>
                    )}</td>
                  <td>{new Date(t.savedAt).toLocaleDateString('ja-JP')}</td>
                  <td>{t.sheets}枚</td><td>{t.graded}欄</td>
                  <td>{workCell(t.workMs ?? 0, t.sheets, t.versions)}</td>
                  <td>{formatBytes(sizes.get(t.id)?.total ?? 0)}
                    {!t.light && (sizes.get(t.id)?.answers ?? 0) > 0 && <small className="sizenote">うち答案の画像 {formatBytes(sizes.get(t.id)?.answers ?? 0)}</small>}</td>
                  <td className="tests-actions">
                    <button disabled={busy || !saved} onClick={() => open(t)}>開く</button>
                    {!t.light && <button disabled={busy} onClick={() => makeLight(t)} title={`この端末の保存場所を空けます（${formatBytes(sizes.get(t.id)?.total ?? 0)} → 約${formatBytes((sizes.get(t.id)?.total ?? 0) - (sizes.get(t.id)?.answers ?? 0))}）。採点の速さやアプリを開く速さは変わりません`}>画像を外して軽くする</button>}
                    <button className="danger" disabled={busy} onClick={() => remove(t)}>消す</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="hint-inline">まだありません。「新しいテストを始める」を押すと、今のテストがここにしまわれます。</p>}
        {msg && <p className="packmsg">{msg}</p>}
        <details className="tests-guide" open={tests.some(t => !t.light)}>
          <summary>「画像を外して軽くする」「消す」は、いつ使う？</summary>
          <table className="guide-table">
            <thead><tr><th></th><th>いつ使う</th><th>できなくなること</th><th>残るもの</th></tr></thead>
            <tbody>
              <tr>
                <th>画像を外して<br />軽くする</th>
                <td>採点と返却が済み、点数の問い合わせの期間が過ぎたら、<b>なるべく早く</b>（別の組でも採点するテストは、全部の組が済んでから）</td>
                <td>答案の画像を見る・返却用PDFを作る・採点を直す・遅れて受けた生徒の答案を足す</td>
                <td>採点結果・名簿・正答例（Excel の出力はできる）</td>
              </tr>
              <tr>
                <th>消す</th>
                <td>成績の資料として残す期間（学校の決まり）が過ぎたら</td>
                <td>すべて（採点結果・名簿も消える）</td>
                <td>なし</td>
              </tr>
            </tbody>
          </table>
          <ul>
            <li><b>なぜ早く外すのか</b>：答案の画像は、名前・筆跡・書いた内容が写った、いちばん多くの個人情報です。いらなくなったら持たないのが基本です。端末をなくしたときに漏れる量も減ります。</li>
            <li><b>生徒ダッシュボードの答案の画像は、ここでは消えません。</b>生徒に見せる期間が終わったら、ダッシュボードの管理画面で、そのテストの「公開をやめる」を押してください（ダッシュボードを置いた先生のアカウントの Google ドライブで、ごみ箱に移り、30日で消えます）。</li>
            <li>軽くなるのは、この端末の保存場所だけです。採点やアプリを開く速さは変わりません。</li>
          </ul>
        </details>
        <p className="settings-note">バックアップの書き出しは、開いているテストの分だけです。しまってあるテストも残したいときは、開いてから書き出してください。</p>
        <div className="row"><button className="primary" onClick={onClose}>閉じる</button></div>
      </div>
    </div>
  )
}
