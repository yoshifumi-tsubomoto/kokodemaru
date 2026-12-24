import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import GradingScreen from './screens/GradingScreen'
import RosterScreen from './screens/RosterScreen'
import ExportScreen from './screens/ExportScreen'
import { DEFAULT_REACTION } from './core/reaction'
import AiScreen from './screens/AiScreen'
import SettingsPanel from './screens/SettingsPanel'
import { defaultSettings, type Settings } from './state/settings'
import ScanScreen from './screens/ScanScreen'
import StudentGradingScreen from './screens/StudentGradingScreen'
import TemplateScreen from './screens/TemplateScreen'
import type { LibraryComment } from './core/annotations'
import { classesOf, classKeyOf, emptyProject, reducer, withAliases, type Project } from './state/project'
import { kvGet, kvSet } from './store/db'
import { loadImages } from './store/images'
import { requestPersist } from './store/storageGuard'
import { LAST_BACKUP_KEY } from './export/backup'
import { useAutoBackup } from './screens/autoBackup'
import DataSafetyPanel, { SAFETY_KEY, SAFETY_VERSION } from './screens/DataSafetyPanel'
import UpdateBanner from './screens/UpdateBanner'
import { APP_NAME, APP_TAGLINE, APP_VERSION } from './appInfo'
import TestsPanel from './screens/TestsPanel'
import { loadClaudeKey } from './screens/claudeClient'
import { hasContent, testTitle } from './store/tests'
import { saveProjectGuarded, staleProject, syncProjectRev, TAB_ID } from './store/projectStore'
import { clearDemoParam, endDemo, openDemo, wantsDemo } from './screens/demo'
import WorkClock, { WorkClockShow } from './screens/WorkClock'
import { useWorkClockEvents, workClock } from './screens/workClockStore'
import './App.css'

const TABS = [
  { id: 'template', label: '正答例' },
  { id: 'roster', label: '名簿' },
  { id: 'scan', label: '答案読み込み' },
  { id: 'ai', label: 'AI読み取り' },
  { id: 'grading', label: '採点' },
  { id: 'export', label: '出力' },
] as const
type Tab = (typeof TABS)[number]['id']
const CIRCLED = '①②③④⑤⑥⑦⑧⑨'
const HIDE_HELP_KEY = 'saiten.hideHelp'
/** 自動バックアップの知らせ：選ばずに閉じた回数・今後出さない */
const NUDGE_SKIPS_KEY = 'saiten.backupNudgeSkips'
const NUDGE_OFF_KEY = 'saiten.backupNudgeOff'

/** 全画面にする（ブラウザのアドレスバーやタブも隠す）。Esc は選択の解除に使うので、全画面の終了は Esc の長押しにする */
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return }
    await document.documentElement.requestFullscreen()
    const kb = (navigator as Navigator & { keyboard?: { lock?: (keys: string[]) => Promise<void> } }).keyboard
    await kb?.lock?.(['Escape']).catch(() => { /* 使えないブラウザでは、Esc 1回で全画面が終わる */ })
  } catch { /* 全画面にできないときは何もしない */ }
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, { project: emptyProject, undo: [], redo: [] })
  const [ready, setReady] = useState(false)
  const [tab, setTab] = useState<Tab>('template')
  const [saved, setSaved] = useState(true)
  /** 保存に失敗した（保存場所が足りないなど）。データを失わないよう、目立つ所に出し続ける */
  const [saveError, setSaveError] = useState('')
  /** 「データと情報管理」：'first' は初めて使うとき（確かめるまで閉じられない） */
  const [safety, setSafety] = useState<'closed' | 'open' | 'first'>('closed')
  /** 前回バックアップを書き出した日時 */
  const [lastBackup, setLastBackup] = useState<string | null>(null)
  /** 採点の画面：問題別／生徒別（答案全体を見ながら） */
  const [gradingMode, setGradingMode] = useState<'question' | 'student'>('question')
  /** 生徒別で表示している答案 */
  const [studentSheet, setStudentSheet] = useState<string | null>(null)
  /** コメント集（テストをまたいで使うので、採点データとは別に保存する） */
  const [library, setLibrary] = useState<LibraryComment[]>([])
  /** 初期設定（端末ごと） */
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [showSettings, setShowSettings] = useState(false)
  /** テストの一覧 */
  const [showTests, setShowTests] = useState(false)
  /** 採点画面の、キー操作の説明と書き込みの道具の帯を隠す（答案を広く見る） */
  const [hideHelp, setHideHelp] = useState(() => { try { return localStorage.getItem(HIDE_HELP_KEY) === '1' } catch { return false } })
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  // AI 読み取りを無効にしている人には、そのタブを出さない（番号も詰める）
  const tabs = TABS.filter(t => t.id !== 'ai' || settings.gemini)
  const current: Tab = tab === 'ai' && !settings.gemini ? 'grading' : tab

  /** 問題別の画面で見ていた問題（生徒別の画面へ行って戻っても、続きを表示するため） */
  const [gradingQNo, setGradingQNo] = useState<number | null>(null)
  /** 問題別の画面を開いたときに選んでおく答案（AI読み取りの画面の「食い違いを見る」から） */
  const [gradingSelect, setGradingSelect] = useState<{ qno: number; ids: string[] } | null>(null)
  /** 生徒別の画面を、この問題から開く（問題別の画面の「答案全体を見る」から開いたとき） */
  const [studentStartQNo, setStudentStartQNo] = useState<number | null>(null)

  /** 採点画面から開いた、採点基準を直す問題（AI読み取りの画面で、その問題の基準を開いておく） */
  const [rubricQNo, setRubricQNo] = useState<number | null>(null)
  function editRubric(qno: number) {
    setRubricQNo(qno)
    setTab('ai')
  }

  function openSheet(sheetId: string, qno?: number) {
    setStudentStartQNo(qno ?? null)
    setStudentSheet(sheetId)
    setGradingMode('student')
    setTab('grading')
  }

  // 起動時に、端末に保存してある前回の続きを読み込む。
  // 開発版では、この処理が2回動くことがある（React の確認のための仕組み）。遅れて終わった方が、その間の採点を
  // 読み込み前の状態で上書きしないよう、取り消された方（cancelled）は何もしない
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLibrary((await kvGet<LibraryComment[]>('commentLibrary')) ?? [])
      setSettings({ ...defaultSettings, ...((await kvGet<Settings>('settings')) ?? {}) })
      // 読み込む前に、今の保存の回数を覚える（ほかのタブの保存と見分けるため）
      await syncProjectRev()
      const project = await kvGet<Project>('project')
      // 開いているテストの画像だけを読み込む（しまってあるテストの画像は読まない）
      await loadImages(project ?? emptyProject)
      if (cancelled) return
      // 初めて使うとき（または注意の中身を変えたとき）は、データと情報管理の注意を出す
      if (((await kvGet<number>(SAFETY_KEY)) ?? 0) < SAFETY_VERSION) setSafety('first')
      setLastBackup((await kvGet<string>(LAST_BACKUP_KEY)) ?? null)
      // ブラウザに、このアプリのデータを消さないように頼む
      requestPersist()
      if (project) {
        loadedRef.current = project
        dispatch({ type: 'load', project })
        if (project.sheets.length) setTab('grading')
      }
      setReady(true)
    })()
    return () => { cancelled = true }
  }, [])

  // ほかのタブ・窓で開いたココデマル：古いデータで上書きしないよう、新しい保存があればこの画面の保存を止める（store/projectStore.ts）
  const [stale, setStale] = useState(false)
  const [otherOpen, setOtherOpen] = useState(false)
  const channel = useRef<BroadcastChannel | null>(null)
  /** 開いたときに読み込んだデータ（これと同じあいだは保存しない） */
  const loadedRef = useRef<Project | null>(null)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel('kokodemaru')
    channel.current = ch
    ch.onmessage = (e: MessageEvent<{ type: string; tab: string }>) => {
      if (e.data.tab === TAB_ID) return
      if (e.data.type === 'hello') { setOtherOpen(true); ch.postMessage({ type: 'here', tab: TAB_ID }) }
      if (e.data.type === 'here') setOtherOpen(true)
      if (e.data.type === 'bye') setOtherOpen(false)
      // ほかの画面が保存した：この画面のデータは古い
      if (e.data.type === 'saved') staleProject().then(s => { if (s) setStale(true) }).catch(() => {})
    }
    ch.postMessage({ type: 'hello', tab: TAB_ID })
    const bye = () => ch.postMessage({ type: 'bye', tab: TAB_ID })
    window.addEventListener('pagehide', bye)
    return () => { window.removeEventListener('pagehide', bye); ch.close(); channel.current = null }
  }, [])
  // スリープから戻ったとき・画面にもどったときにも確かめる（ほかの画面が、そのあいだに保存しているかもしれない）
  useEffect(() => {
    if (!ready) return
    const check = () => { if (document.visibilityState === 'visible') staleProject().then(s => { if (s) setStale(true) }).catch(() => {}) }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check) }
  }, [ready])

  // 自動バックアップ（選んだフォルダに、変化があれば10分おき）。古くなった画面では書き出さない
  const autoBackup = useAutoBackup(state.project, ready && !stale)
  // 自動バックアップのフォルダを選んでいなければ、開いたときに「データと情報管理」を出して、選んでもらう（開くたびに1回）
  const [backupNudge, setBackupNudge] = useState(false)
  /** 選ばずに閉じた回数（端末ごと） */
  const nudgeSkips = (() => { try { return Number(localStorage.getItem(NUDGE_SKIPS_KEY)) || 0 } catch { return 0 } })()
  const nudged = useRef(false)
  useEffect(() => {
    if (!ready || nudged.current || !autoBackup.checked || state.project.demo) return
    // 選んでいない：知らせる（「今後出さない」を選んだ人には出さない）。
    // 許可が要る（ブラウザを開き直した・新しい版に切りかえたあとなど）：フォルダは覚えているが、許可を押すまで保存できないので、いつも知らせる
    if (autoBackup.status === 'none') { try { if (localStorage.getItem(NUDGE_OFF_KEY) === '1') return } catch { /* 読めなければ出す */ } }
    else if (autoBackup.status !== 'needPermission') return
    nudged.current = true
    setBackupNudge(true)
    setSafety(s => (s === 'closed' ? 'open' : s))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, autoBackup.checked, autoBackup.status])

  // 作業時間の記録：操作・タブを隠す・1秒ごとの見回りを時計に伝え、数え終わった分を今のテストの記録に足す
  useWorkClockEvents()
  const localId = state.project.localId
  useEffect(() => {
    // 先にテストの入れかわりを知らせる（前のテストで数えていた分は、しまう前に TestsPanel が受け取っている）
    workClock.setTest(localId)
    workClock.connect((segments, id) => dispatch({ type: 'addWork', segments, localId: id }), localId)
  }, [localId])
  useEffect(() => { if (ready) workClock.setPhase(current) }, [current, ready])

  // 体験用：「?demo」で開いたら、ダミーのテスト（正答例・名簿・答案）を入れて、採点の画面を開く
  const [demoMsg, setDemoMsg] = useState('')
  useEffect(() => {
    if (!ready || !wantsDemo()) return
    clearDemoParam()
    const cur = state.project
    // 今のテストが体験用なら、そのまま採点の画面へ
    if (cur.demo) { setTab('grading'); return }
    if (hasContent(cur) && !confirm(`体験用のダミーのテスト（架空の生徒10人）を開きます。\n今のテスト「${testTitle(cur)}」は、テストの一覧にしまいます（消えません。あとで開けます）。\nよろしいですか？`)) return
    setDemoMsg('体験用のテストを準備しています…')
    openDemo(cur, setDemoMsg)
      .then(p => { dispatch({ type: 'load', project: p }); setTab('grading') })
      .catch(e => alert(`体験用のテストを準備できませんでした：${(e as Error).message}`))
      .finally(() => setDemoMsg(''))
    // 開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  // 変更のたびに自動保存（少し待ってまとめて書き込む）
  useEffect(() => {
    if (!ready || stale) return
    // 開いたときに読み込んだまま（何も変えていない）なら保存しない（ほかのタブの保存と見分けられなくなるため）
    if (state.project === loadedRef.current) return
    setSaved(false)
    const t = setTimeout(() => {
      saveProjectGuarded(state.project)
        .then(r => {
          if (r === 'conflict') { setStale(true); return }
          setSaved(true); setSaveError('')
          channel.current?.postMessage({ type: 'saved', tab: TAB_ID })
        })
        .catch(e => setSaveError((e as Error)?.name === 'QuotaExceededError'
          ? 'この端末の保存場所が足りず、採点を保存できませんでした。'
          : `採点を保存できませんでした（${(e as Error)?.message ?? e}）。`))
    }, 400)
    return () => clearTimeout(t)
  }, [state.project, ready, stale])

  // 保存が済んでいないうちにタブを閉じようとしたら、ブラウザに確かめてもらう（古くなった画面は、読み込み直してよいので聞かない）
  useEffect(() => {
    if ((saved && !saveError) || stale) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saved, saveError, stale])

  // バックアップを書き出したら、ヘッダーのお知らせを更新する
  useEffect(() => {
    const on = () => { kvGet<string>(LAST_BACKUP_KEY).then(v => setLastBackup(v ?? null)).catch(() => {}) }
    window.addEventListener('saiten-backup', on)
    return () => window.removeEventListener('saiten-backup', on)
  }, [])

  useEffect(() => {
    if (ready) kvSet('commentLibrary', library)
  }, [library, ready])

  function toggleHelp() {
    const next = !hideHelp
    setHideHelp(next)
    try { localStorage.setItem(HIDE_HELP_KEY, next ? '1' : '0') } catch { /* 保存できなくても動作は続ける */ }
  }

  function changeSettings(s: Settings) {
    setSettings(s)
    kvSet('settings', s)
  }

  /** 採点・出力で見るクラス（null なら全員）。採点は学年全員でまとめても、確かめや出力はクラスごとにできる */
  const [classFilter, setClassFilter] = useState<string | null>(null)
  const classes = useMemo(() => classesOf(state.project.students), [state.project.students])
  // 名簿が変わってそのクラスがなくなったら、全員に戻す
  const filter = classFilter && classes.some(c => c.key === classFilter) ? classFilter : null
  /** 絞り込んだ答案（採点・生徒別・出力の画面に渡す）。答案と名簿が変わったときだけ作り直す（採点のたびに作り直すと、重い計算がやり直しになる） */
  const viewSheets = useMemo(() => {
    if (!filter) return state.project.sheets
    const byId = new Map(state.project.students.map(st => [st.id, st]))
    return state.project.sheets.filter(sh => { const st = sh.studentId ? byId.get(sh.studentId) : undefined; return !!st && classKeyOf(st) === filter })
  }, [state.project.sheets, state.project.students, filter])

  /** 実名を隠して採点するときの、仮の名前を付けた名簿 */
  const aliased = useMemo(() => withAliases(state.project.students), [state.project.students])

  if (!ready) return <div className="loading">読み込み中…</div>

  const p = state.project
  /** バックアップを勧める：答案があり、書き出したことがない、または7日以上たった */
  const backupDays = lastBackup ? Math.floor((Date.now() - new Date(lastBackup).getTime()) / 86400000) : null
  const backupDue = p.sheets.length > 0 && (backupDays === null || backupDays >= 7)
  const view: Project = viewSheets === p.sheets ? p : { ...p, sheets: viewSheets }
  /** 採点の画面に渡す答案（実名を隠すときは、仮の名前の名簿にする） */
  const gradeView: Project = settings.hideNames ? { ...view, students: aliased } : view
  /** クラスの切り替え（複数のクラスがあるときだけ出す） */
  const classPicker = classes.length > 1 && (
    <label className="classpick" title="採点・生徒別・出力の画面で、このクラスの答案だけを表示します（採点の結果は全員分が残ります）">
      クラス
      <select value={filter ?? ''} onChange={e => { setClassFilter(e.target.value || null); e.target.blur() }}>
        <option value="">全員（{p.sheets.length}人）</option>
        {classes.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
      </select>
    </label>
  )
  return (
    <div className={`app${hideHelp ? ' hide-help' : ''}`}>
      <header className="toolbar">
        <h1 title={`${APP_TAGLINE}（版 ${APP_VERSION}）`}>{APP_NAME}<small className="app-version">{`v${APP_VERSION}`}</small></h1>
        <button className="settings-btn testbtn" onClick={e => { setShowTests(true); e.currentTarget.blur() }} title="テストの一覧：新しいテストを始める・前のテストを開く">📂 {p.template || p.sheets.length ? testTitle(p) : '新しいテスト'}</button>
        <nav>
          {tabs.map((t, i) => (
            <button key={t.id} className={current === t.id ? 'active' : ''} onClick={e => { setTab(t.id); setRubricQNo(null); setGradingSelect(null); e.currentTarget.blur() }}>{CIRCLED[i]} {t.label}</button>
          ))}
        </nav>
        <span className={`save-state${saveError ? ' err' : ''}`}>{saveError ? '⚠ 保存できていません' : saved ? '保存済み（この端末）' : '保存中…'}</span>
        {/* バックアップの状態：自動バックアップが動いていれば時刻、止まっていれば知らせ（押すと、データと情報管理のバックアップの欄） */}
        {autoBackup.status === 'ok' || autoBackup.status === 'saving' ? (
          <button className="settings-btn" onClick={e => { setSafety('open'); e.currentTarget.blur() }} title="選んだフォルダに、採点データが変わったら10分おきに自動で保存しています">
            💾 自動バックアップ {autoBackup.lastAt ? new Date(autoBackup.lastAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : ''}
          </button>
        ) : autoBackup.status === 'needPermission' || autoBackup.status === 'error' ? (
          <button className="settings-btn warnbtn" onClick={e => { setSafety('open'); e.currentTarget.blur() }} title="押して、バックアップのフォルダの使用を許可してください">
            ⚠ 自動バックアップが止まっています
          </button>
        ) : backupDue && (
          <button className="settings-btn warnbtn" onClick={e => { setSafety('open'); e.currentTarget.blur() }}
            title="端末の故障やブラウザのデータの削除に備えて、自動バックアップのフォルダを選ぶか、バックアップを書き出してください">
            ⚠ {lastBackup ? `バックアップ：${backupDays}日前` : 'バックアップがありません'}
          </button>
        )}
        <button className="settings-btn" onClick={e => { setSafety('open'); e.currentTarget.blur() }} title="データの保存場所・バックアップ・個人情報を守るための注意">🔒 データと情報管理</button>
        {current === 'grading' && (
          <button className="settings-btn" onClick={e => { toggleHelp(); e.currentTarget.blur() }}
            title="採点画面の、キー操作の説明と書き込みの道具の帯を隠して、答案を広く見ます（キー操作はそのまま使えます）">
            {hideHelp ? '▼ 操作の説明を表示' : '▲ 操作の説明を隠す'}
          </button>
        )}
        <button className="settings-btn" onClick={e => { toggleFullscreen(); e.currentTarget.blur() }}
          title={fullscreen ? '全画面を終わります（Esc の長押しでも終われます）' : 'ブラウザのアドレスバーやタブも隠して、画面いっぱいに表示します'}>
          {fullscreen ? '⛶ 全画面を終了' : '⛶ 全画面'}
        </button>
        <button className="settings-btn" onClick={e => { setShowSettings(true); e.currentTarget.blur() }} title="初期設定">⚙ 初期設定</button>
        {/* 作業時間の時計（いちばん右。× で隠し、⏱ でまた出す） */}
        {settings.showClock
          ? <WorkClock log={p.workLog} onOpen={() => { setTab('export'); setRubricQNo(null); setGradingSelect(null) }} onHide={() => changeSettings({ ...settings, showClock: false })} />
          : <WorkClockShow onShow={() => changeSettings({ ...settings, showClock: true })} />}
      </header>
      {saveError && (
        <div className="save-error">
          ⚠ {saveError}このまま閉じると、最後の変更が失われます。すぐに「🔒 データと情報管理」からバックアップを書き出し、ブラウザの保存場所を空けてください。
          <button onClick={() => setSafety('open')}>バックアップを書き出す</button>
        </div>
      )}
      {stale && (
        <div className="stale-overlay" role="alertdialog" aria-modal="true">
          <div className="stale-box">
            <h2>⚠ この画面のデータは古くなっています</h2>
            <p>ココデマルを、別のタブ（または窓）でも開いていて、そちらで新しい採点が保存されました。この画面のまま採点すると、そちらの採点を消してしまうので、この画面では保存を止めました。</p>
            <p>「読み込み直す」を押すと、いちばん新しいデータで開き直します。採点は、どちらか1か所だけで行い、もう一方のタブ（窓）は閉じてください。</p>
            <button className="primary" onClick={() => location.reload()}>読み込み直す</button>
          </div>
        </div>
      )}
      {otherOpen && !stale && (
        <div className="save-error other-open">⚠ ココデマルを、別のタブ（または窓）でも開いています。採点は1か所だけで行い、もう一方は閉じてください（2か所で採点すると、採点が消えることがあります）。</div>
      )}
      <UpdateBanner saved={saved && !saveError} />
      {demoMsg && <div className="demo-busy" role="status"><span className="spinner" aria-hidden="true" /> {demoMsg}</div>}
      {p.demo && (
        <div className="demo-banner">
          これは体験用のテストです。生徒の名前も答案も、すべて架空のものです。本物の名簿・答案は、体験を終えてから入れてください。
          <button onClick={async e => {
            e.currentTarget.blur()
            if (!confirm('体験を終えて、自分のテストを始めますか？\n体験用のテストは、答案の画像も含めて消えます（もう一度試すときは、体験用のリンクを開き直してください）。')) return
            const fresh = await endDemo(p)
            dispatch({ type: 'load', project: fresh })
            setTab('template')
          }}>体験を終えて、自分のテストを始める</button>
        </div>
      )}
      {p.light && <div className="light-banner">このテストは、答案の画像を外して軽くしてあります。採点結果の確認と Excel の出力はできますが、答案の画像は表示されず、返却用PDFも作れません。</div>}
      {showTests && <TestsPanel project={p} saved={saved && !saveError} dispatch={dispatch} onClose={() => setShowTests(false)} />}
      {safety !== 'closed' && (
        <DataSafetyPanel project={p} firstRun={safety === 'first'} backupNudge={!backupNudge ? undefined : autoBackup.status === 'none' ? 'none' : autoBackup.status === 'needPermission' ? 'permission' : undefined} nudgeSkips={nudgeSkips}
          onStopNudge={() => { try { localStorage.setItem(NUDGE_OFF_KEY, '1') } catch { /* 保存できなくても閉じる */ } setBackupNudge(false); setSafety('closed') }}
          onAck={() => { kvSet(SAFETY_KEY, SAFETY_VERSION).catch(() => {}); setSafety('closed') }}
          onClose={() => {
            // 自動バックアップを選ばずに閉じた回数を数える（何度か閉じた人には「今後出さない」を出す）
            if (backupNudge && autoBackup.status === 'none') { try { localStorage.setItem(NUDGE_SKIPS_KEY, String(nudgeSkips + 1)) } catch { /* 数えられなくても閉じる */ } }
            setBackupNudge(false)
            setSafety('closed')
          }} />
      )}
      {showSettings && <SettingsPanel settings={settings} onChange={changeSettings} onClose={() => setShowSettings(false)} />}
      {current === 'template' && <TemplateScreen project={p} dispatch={dispatch} aiEnabled={settings.gemini} gemini={settings.gemini && settings.aiMethod === 'gemini'}
        claude={settings.gemini && settings.aiMethod === 'claude' && loadClaudeKey() ? { model: settings.claudeModel, limitYen: settings.claudeMonthlyYen } : undefined} />}
      {current === 'roster' && <RosterScreen project={p} dispatch={dispatch} />}
      {current === 'scan' && <ScanScreen project={p} dispatch={dispatch} onOpenSheet={openSheet} />}
      {current === 'ai' && <AiScreen project={p} dispatch={dispatch} rubricQNo={rubricQNo} method={settings.aiMethod} claudeModel={settings.claudeModel} claudeLimitYen={settings.claudeMonthlyYen} onGrade={() => { setRubricQNo(null); setGradingMode('question'); setTab('grading') }}
        onShowIds={(qno, ids) => { setRubricQNo(null); setGradingQNo(qno); setGradingSelect({ qno, ids }); setGradingMode('question'); setTab('grading') }} />}
      {current === 'grading' && (
        <>
          <div className="modebar">
            <button className={gradingMode === 'question' ? 'active' : ''} onClick={e => { setGradingMode('question'); e.currentTarget.blur() }}>問題別に採点</button>
            <button className={gradingMode === 'student' ? 'active' : ''} onClick={e => { setGradingMode('student'); e.currentTarget.blur() }}>生徒別に採点（答案全体を見る）</button>
            {classPicker}
            {/* 問題別の画面の「採点と違う」などのボタンを、この行の右側に出す（行を増やさないため） */}
            <div className="modebar-slot" id="modebar-slot" />
          </div>
          {gradingMode === 'question'
            ? <GradingScreen key={filter ?? 'all'} project={gradeView} hideNames={settings.hideNames} aiEnabled={settings.gemini} confidentMode={settings.confident} explainBrief={settings.explainDetail === 'brief'} onEditRubric={editRubric} onOpenSheet={openSheet}
                qNo={gradingQNo} onQNoChange={setGradingQNo} initialSelect={gradingSelect} undoStack={state.undo} redoStack={state.redo} dispatch={dispatch} library={library} onLibraryChange={setLibrary} />
            : <StudentGradingScreen key={filter ?? 'all'} project={gradeView} hideNames={settings.hideNames} undoStack={state.undo} redoStack={state.redo} dispatch={dispatch}
                sheetId={studentSheet} onSheetChange={setStudentSheet} library={library} onLibraryChange={setLibrary} aiEnabled={settings.gemini}
                startQNo={studentStartQNo} onEditRubric={editRubric} />}
        </>
      )}
      {current === 'export' && <>
        {classPicker && <div className="modebar">{classPicker}</div>}
        <ExportScreen project={view} full={p} classLabel={filter ? classes.find(c => c.key === filter)?.label : undefined} dispatch={dispatch}
          reaction={settings.reaction ?? DEFAULT_REACTION} onReactionChange={reaction => changeSettings({ ...settings, reaction })}
          spProject={settings.hideNames ? { ...p, students: aliased } : p} onOpenSheet={openSheet} hideNames={settings.hideNames} />
      </>}
    </div>
  )
}
