import { useEffect, useMemo, useState, type Dispatch } from 'react'
import { buildResults } from '../core/results'
import { buildDashboardZip, buildManifest } from '../export/dashboard'
import { buildWorkbook } from '../export/excel'
import { DEFAULT_REACTION, REACTION_LABELS, type ReactionCodes } from '../core/reaction'
import { buildCombinedPdf, buildPerStudentZip, defaultReturnOptions, renderReturnPage, returnTargets, type ReturnOptions } from '../export/returnPdf'
import { studentLabel, withAliases, type Action, type Project } from '../state/project'
import { sortByStudent } from './shared'
import BackupPanel from './BackupPanel'
import NameMasks from './NameMasks'
import { useAutoBackupState } from './autoBackup'
import { forgetSaveFolder, pickSaveFolder, prepareSaveFolder, saveFolderSupported, saveOutput, useSaveFolderName, whereSaved } from './saveFolder'
import SpView from './SpView'
import WorkTimePanel from './WorkTimePanel'
import { useWorkWait } from './workClockStore'

/** 採点結果の出力（Excel） */
export default function ExportScreen({ project, full, classLabel, dispatch, reaction, onReactionChange, spProject, onOpenSheet, hideNames }: {
  /** 出力する答案（クラスで絞り込んだもの。絞り込んでいなければ全員） */
  project: Project
  /** 全員分（生徒ダッシュボードは、同じテストを上書きするので、いつも全員分で書き出す） */
  full: Project
  /** 絞り込んだクラスの名前（全員なら undefined）。ファイル名に入れる */
  classLabel?: string
  /** 反応表の記号（初期設定に覚える） */
  reaction: ReactionCodes
  onReactionChange: (r: ReactionCodes) => void
  /** 画面で見る S-P表に使う答案（実名を隠す設定なら、仮の名前の名簿にしたもの） */
  spProject: Project
  /** S-P表から、生徒の答案を開く */
  onOpenSheet?: (sheetId: string) => void
  /** 実名を隠す設定（見本の組・番・氏名を白く覆い、仮の名前で出す） */
  hideNames?: boolean
  dispatch: Dispatch<Action>
}) {
  const results = useMemo(() => buildResults(project), [project])
  const fullResults = useMemo(() => buildResults(full), [full])
  // 画面の S-P表（開いたときだけ作る。閉じると消える）
  const [showSp, setShowSp] = useState(false)
  const spResults = useMemo(() => buildResults(spProject), [spProject])
  const who = classLabel ?? '全員'
  const [status, setStatus] = useState('')
  const title = project.title ?? ''
  const [opts, setOpts] = useState<ReturnOptions>(defaultReturnOptions)
  const [pdfStatus, setPdfStatus] = useState('')
  const [busy, setBusy] = useState(false)
  // PDF・ZIP を作っているあいだは、作業時間の「処理待ち」として数える
  useWorkWait(busy)
  const [preview, setPreview] = useState<{ url: string; who: string } | null>(null)
  const [showAnswers, setShowAnswers] = useState(true)
  const [dashStatus, setDashStatus] = useState('')
  const saveFolder = useSaveFolderName()
  // 保存先を選んでいなければ、自動バックアップのフォルダに保存する
  const backupName = useAutoBackupState().folder
  const targets = useMemo(() => returnTargets(project, sortByStudent(project.sheets, new Map(project.students.map(s => [s.id, s])))), [project])

  // 1人目の答案で仕上がりを確認する
  useEffect(() => {
    const first = targets[0]
    if (!project.template || !first) { setPreview(null); return }
    let url = ''
    let cancelled = false
    renderReturnPage(project, first.sheet, opts).then(b => {
      if (cancelled) return
      url = URL.createObjectURL(b)
      const alias = hideNames ? withAliases(project.students).find(st => st.id === first.student.id) : undefined
      setPreview({ url, who: studentLabel(alias ?? first.student) })
    }).catch(() => {})
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url) }
  }, [project, targets, opts, hideNames])

  // バックアップの読み込みは、新しい端末で正答例を読み込む前でも使えるようにする
  if (!project.template) return <div className="page"><p className="hint">先に「正答例」を読み込んでください。</p><BackupPanel project={project} /></div>
  if (!project.students.length) return <div className="page"><p className="hint">先に「名簿」を登録してください。</p><BackupPanel project={project} /></div>

  const present = results.rows.filter(r => !r.absent && !r.unassigned)
  const absent = results.rows.filter(r => r.absent).length
  const unassigned = results.rows.filter(r => r.unassigned).length
  const ungradedCells = results.rows.reduce((s, r) => s + r.ungraded, 0)
  const avg = present.length ? present.reduce((s, r) => s + (r.total ?? 0), 0) / present.length : null
  const noEmail = present.filter(r => !r.student?.email?.trim()).length


  async function saveReturn(kind: 'combined' | 'zip') {
    const folder = await prepareSaveFolder()
    setBusy(true)
    try {
      let at: string | null
      const progress = (d: number, n: number) => setPdfStatus(`作成中… ${d} / ${n} 人`)
      const base = title || 'テスト'
      if (kind === 'combined') at = await saveOutput(await buildCombinedPdf(project, targets, opts, progress), `${base}_返却用（${who}）.pdf`, folder)
      else at = await saveOutput(await buildPerStudentZip(project, targets, opts, progress), `${base}_返却用（${classLabel ? `${classLabel}・` : ''}生徒ごと）.zip`, folder)
      setPdfStatus(`${targets.length}人分を保存しました（${whereSaved(at)}）`)
    } catch (e) {
      setPdfStatus(`エラー: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function saveDashboard() {
    const folder = await prepareSaveFolder()
    setBusy(true)
    try {
      const testId = full.testId ?? crypto.randomUUID()
      if (!full.testId) dispatch({ type: 'setTestId', testId })
      const manifest = buildManifest(fullResults, { testId, title: title || 'テスト', showAnswers, handKey: !!full.template?.handKey })
      const blob = await buildDashboardZip(full, fullResults, manifest, opts, (d, n) => setDashStatus(`作成中… ${d} / ${n} 人`))
      const at = await saveOutput(blob, `${title || 'テスト'}_ダッシュボード用.zip`, folder)
      setDashStatus(`${manifest.students.length}人分を保存しました（${whereSaved(at)}）。ダッシュボードの先生用の画面で、このZIPを選んでください`)
    } catch (e) {
      setDashStatus(`エラー: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    const folder = await prepareSaveFolder()
    setStatus('作成中…')
    try {
      const blob = await buildWorkbook(results, title || 'テスト', reaction, full)
      const at = await saveOutput(blob, `${title || 'テスト'}_採点結果${classLabel ? `（${classLabel}）` : ''}.xlsx`, folder)
      setStatus(`保存しました（${whereSaved(at)}）`)
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    }
  }

  return (
    <div className="page">
      {saveFolderSupported() && (
        <p className="save-folder">
          保存先：<b>{saveFolder ? `「${saveFolder}」フォルダ` : backupName ? `自動バックアップのフォルダ（${backupName}）` : 'ダウンロードフォルダ'}</b>
          <button onClick={() => { void pickSaveFolder() }}>{saveFolder ? 'フォルダを変える' : 'フォルダを選ぶ'}</button>
          {saveFolder && <button onClick={() => { void forgetSaveFolder() }}>{backupName ? '自動バックアップのフォルダに戻す' : 'ダウンロードフォルダに戻す'}</button>}
          <span className="hint">Excel・返却用PDF・ダッシュボード用ZIP をここに保存します（この端末だけに覚えます）</span>
        </p>
      )}
      <section>
        <h2>Excelに出力</h2>
        <div className="row">
          <label>テスト名 <input className="title-input" value={title} placeholder="2学期中間考査 2年理科"
            onChange={e => dispatch({ type: 'setTitle', title: e.target.value })} /></label>
          <button className="primary" onClick={save}>Excelファイルを保存</button>
          <span className="status">{status}</span>
        </div>
        <p className="hint">上の「保存先」に保存します。入るシートは次のとおりです（欠席者の行は空欄で残します）。</p>
        <ul className="hintlist">
          <li><b>採点結果</b>：点数</li>
          <li><b>正誤</b>：〇・✕・△</li>
          <li><b>反応表</b>：下の記号で</li>
          <li><b>設問</b>：問題ごとの平均点・正答率</li>
          <li><b>S-P表</b>：生徒を得点の高い順、問題を正答者の多い順に並べた表。S 曲線（赤）・P 曲線（青）・注意係数・類型が出ます（正答は満点だけ。見方はシートの下）
            <ul><li>クラスが2つ以上なら、クラスごとと全体のシートを作ります</li></ul>
          </li>
          <li><b>作業時間</b>：段階ごとの時間と、答案1枚あたり・採点1欄あたり（クラスを選んでいても、テスト全体の時間です）</li>
        </ul>
        <h3 className="subhead">反応表の記号</h3>
        <div className="row reactioncodes">
          {(Object.keys(REACTION_LABELS) as (keyof ReactionCodes)[]).map(k => (
            <label key={k}>{REACTION_LABELS[k]} <input value={reaction[k]} maxLength={4} onChange={e => onReactionChange({ ...reaction, [k]: e.target.value })} /></label>
          ))}
          {JSON.stringify(reaction) !== JSON.stringify(DEFAULT_REACTION) && <button onClick={() => onReactionChange(DEFAULT_REACTION)}>はじめの記号に戻す</button>}
        </div>
        <ul className="hintlist">
          <li>記号は、数字でも文字でも構いません。部分点を誤答と同じ記号にすることもできます</li>
          <li>無答は、採点の画面で <kbd>S</kbd> を押した答案です</li>
          <li>F と D だけで採点したときは、出力の前に無答を付けてください
            <ul>
              <li>採点の画面の「並び順」を「無答を確かめる」にして、問題ごとに付けます</li>
              <li>付けていない無答は、「誤答」の記号になります</li>
            </ul>
          </li>
        </ul>
      </section>

      <section>
        <h2>S-P表と結果の解説を画面で見る</h2>
        <ul className="hintlist">
          <li>Excel の S-P表と同じ表と、その数から決まりに沿って作った解説を出します</li>
          <li>端末の中だけで作り、外には送りません。「実名を隠す」設定のときは、仮の名前で出します</li>
          <li className="warnline">類型は生徒への評価の情報です。大型の画面に映している所や、画面の共有中には開かないでください</li>
        </ul>
        <div className="row"><button onClick={() => setShowSp(v => !v)}>{showSp ? 'S-P表を閉じる' : 'S-P表を見る'}</button></div>
        {showSp && <SpView results={spResults} onOpenSheet={onOpenSheet} />}
      </section>

      <section>
        <h2>返却用PDF（答案に〇✕と点数を書き込む）</h2>
        <div className="row">
          <label>不正解の印
            <select value={opts.wrong} onChange={e => setOpts({ ...opts, wrong: e.target.value as ReturnOptions['wrong'] })}>
              <option value="cross">✕</option>
              <option value="check">✓（レ点）</option>
              <option value="none">書かない</option>
            </select>
          </label>
          <label><input type="checkbox" checked={opts.total} onChange={e => setOpts({ ...opts, total: e.target.checked })} /> 点数の欄に合計点</label>
          <label><input type="checkbox" checked={opts.viewpoints} disabled={!opts.total} onChange={e => setOpts({ ...opts, viewpoints: e.target.checked })} /> 観点別の小計も</label>
        </div>
        <div className="row">
          <button className="primary" disabled={busy || !targets.length} onClick={() => saveReturn('zip')}>生徒ごとのPDF（ZIP）を保存</button>
          <button disabled={busy || !targets.length} onClick={() => saveReturn('combined')}>全員分を1つのPDFで保存 — 印刷用</button>
          <span className="status">{pdfStatus}</span>
        </div>
        <ul className="hintlist">
          <li>{targets.length}人分（名簿の生徒に割り当てた答案）</li>
          <li>ファイル名は「2年A組01番_氏名.pdf」</li>
          <li>部分点は △ と点数。未採点の問題には何も書きません</li>
        </ul>
        {preview && (
          <figure className="return-preview">
            <figcaption>仕上がりの見本：{preview.who}</figcaption>
            <div className="return-preview-page">
              <img src={preview.url} alt="返却用PDFの見本" />
              {hideNames && <NameMasks t={project.template} region={{ x: 0, y: 0, w: project.template.pageWidth, h: project.template.pageHeight }} />}
            </div>
          </figure>
        )}
      </section>

      <section>
        <h2>生徒ダッシュボード用のファイル</h2>
        <div className="row">
          <label><input type="checkbox" checked={showAnswers} onChange={e => setShowAnswers(e.target.checked)} /> 生徒に正答を見せる{full.template?.handKey ? '（手書きの見本も）' : ''}</label>
          <button className="primary" disabled={busy || !full.sheets.length} onClick={saveDashboard}>ダッシュボード用のZIPを保存{classLabel ? '（全員分）' : ''}</button>
          <span className="status">{dashStatus}</span>
        </div>
        <ul className="hintlist">
          <li><b>入るもの</b>：点数・問題ごとの正誤・平均・分布（下の方は3人以上になるまでまとめる）と、生徒ごとの答案画像（上の返却用PDFと同じ書き込み）</li>
          <li><b>使い方</b>：ダッシュボードの先生用の画面でこのZIPを選ぶと、生徒が自分の結果だけを見られるようになります</li>
          <li>同じテストを書き出し直すと、上書きされます</li>
          {classLabel && <li>クラスを選んでいても、いつも全員分で書き出します（同じテストを上書きするため。平均・分布も全員分です）</li>}
        </ul>
        {noEmail > 0 && <p className="warn">名簿にメールアドレスのない生徒が {noEmail} 人います。その生徒はダッシュボードで結果を見られません（②名簿でメールアドレスを入れてください）。</p>}
      </section>

      <WorkTimePanel project={full} />

      <section>
        <h2>確認</h2>
        <div className="stats">
          <div><small>名簿</small><b>{project.students.length}人</b></div>
          <div><small>答案</small><b>{project.sheets.length}枚</b></div>
          <div><small>欠席（答案なし）</small><b>{absent}人</b></div>
          <div><small>平均点</small><b>{avg === null ? '—' : `${avg.toFixed(1)} / ${results.maxTotal}`}</b></div>
        </div>
        {ungradedCells > 0 && <p className="warn">未採点が {ungradedCells} か所あります（未採点の欄は空欄で出力します）。</p>}
        {unassigned > 0 && <p className="warn">名簿の生徒に割り当てられていない答案が {unassigned} 枚あります（表の最後に出力します）。</p>}
        {ungradedCells === 0 && unassigned === 0 && <p className="ok">すべて採点済みです。</p>}
      </section>

      <BackupPanel project={project} />
    </div>
  )
}
