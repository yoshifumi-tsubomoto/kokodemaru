import { useCallback, useEffect, useState, type Dispatch } from 'react'
import { useKept } from './keptState'
import { binarize } from '../core/gray'
import { loadBlankSheet } from './blankSheet'
import { freshProject, stashCurrent, testTitle } from '../store/tests'
import { analyzeTemplate, applyAnswerList, attachHandKey, attachPaper, detachHandKey, guessTitle } from '../core/template'
import { parseQuestionPaper, sectionsOfSheet } from '../core/paper'
import { isMulti } from '../core/multi'
import { FIELD_LABELS, type FieldKey, type Question, type Rect, type Template } from '../core/types'
import { openPdfFile, renderPage, textItems } from '../pdf/browser'
import type { Action, Project } from '../state/project'
import { alignScannedPage } from '../scan/importScans'
import { analyzeScannedKey, looksScanned } from './scannedKey'
import { claudeKeyCost, readKeyWithClaude, readSymbolsOnDevice, readTargets, unanswered } from './keyReader'
import { errorText } from './claudeClient'
import { yen, type ClaudeModel } from '../core/claudeRead'
import { imageKey, imageUrl, loadImages, removeImage, saveImages } from '../store/images'
import RecropBanner from './RecropBanner'
import { guardDemo } from './demo'
import SheetEditor from './SheetEditor'
import BusyStatus from './BusyStatus'
import { sameTarget, type Target } from './target'

const SCALE = 150 / 72

/** スキャンした正答例の正答を、Gemini に書き起こしてもらう指示文（正答例の PDF と一緒に渡す） */
const ANSWER_LIST_PROMPT = `添付はテストの正答例です。通し番号ごとに、正答を1行ずつ次の形で書き出してください。
・形：「番号 正答」（例：1 ウ）
・正答の字だけを書く。「※両方あって正解」などの注意書きと、「など」は書かない
・解答用紙に印刷されている単位（m・g・回など）や、「①」「記号」などの見出しは書かない（例：「②ウ」ではなく「ウ」）
・グラフや図をかく問題（丸や図形をかく問題も）は「図」と書く
・①②などに分かれている問題は、「土、日光」のように読点でつなぐ
・説明や前置きは書かず、一覧だけを出す`

export default function TemplateScreen({ project, dispatch, aiEnabled, gemini, claude }: {
  project: Project; dispatch: Dispatch<Action>; aiEnabled: boolean
  /** AI 読み取りに Gemini を使う設定のとき（Gemini に書き起こしてもらう指示文をコピーできる） */
  gemini?: boolean
  /** Claude API を使う設定のとき（正答例の正答を Claude で読める） */
  claude?: { model: ClaudeModel; limitYen: number }
}) {
  const [keyFile, setKeyFile] = useState<File | null>(null)
  const [blankFile, setBlankFile] = useState<File | null>(null)
  /** 問題用紙（説明問題の評価で、問題文を Gemini に渡すのに使う） */
  const [paperFile, setPaperFile] = useState<File | null>(null)
  const [selected, setSelected] = useState<Target | null>(null)
  const [drawing, setDrawing] = useState<Target | 'new' | null>(null)
  /** 一覧で選んだ問題（Shift で範囲、Ctrl で1問ずつ追加・解除）。配点の一括設定に使う */
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [status, setStatus] = useKept('template.status', '')
  const template = project.template

  /** 問題用紙のPDFを、大問の前置きと小問の問題文に切り分ける */
  async function readPaper(file: File) {
    const doc = await openPdfFile(file)
    const pages = []
    for (let i = 1; i <= doc.numPages; i++) pages.push(await textItems(doc, i))
    return parseQuestionPaper(pages)
  }

  /** 問題文を結びつけた結果の知らせ */
  const paperStatus = (n: number, matched: number[], total: number) => n
    ? `問題用紙から大問${n}つを読み取り、${matched.length}問（全${total}問中）に問題文を結びつけました。説明問題の問題文は「AI読み取り」の 3. で確かめて直せます`
    : '問題用紙から大問（「1.」「2.」…）を見つけられませんでした。Wordで作ったPDFか、番号の付け方を確かめてください'

  /** 今のテストに、問題用紙の問題文だけを足す（配点などの設定はそのまま） */
  async function loadPaper() {
    if (!template || !paperFile) return
    setStatus('問題用紙を読み込み中…')
    try {
      let t = template
      // 大問・小問が分かっていない（前の版で解析した）テストは、正答例から求める
      if (!t.questions.some(q => q.section)) {
        if (!keyFile) { setStatus('このテストは大問・小問が分かっていません。「正答例PDF」も選んでから、もう一度押してください（解析し直す必要はありません）'); return }
        const doc = await openPdfFile(keyFile)
        const r = await renderPage(doc, 1, SCALE)
        const sec = sectionsOfSheet(t.questions, await textItems(doc, 1), binarize(r.gray), SCALE)
        t = { ...t, questions: t.questions.map(q => (sec.get(q.no) ? { ...q, section: sec.get(q.no) } : q)) }
      }
      const paper = await readPaper(paperFile)
      const { template: next, matched } = attachPaper(t, paper)
      dispatch({ type: 'setTemplate', template: next })
      setStatus(paperStatus(paper.length, matched, t.questions.length))
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    }
  }

  /** 手書きの見本（図やグラフの正答を書いた解答用紙のスキャン）を読み込む */
  async function loadHandKey(file: File) {
    if (!template) return
    if (await guardDemo(project, dispatch, '本物の手書きの見本')) return
    setStatus('手書きの見本を読み込み中…')
    try {
      const r = await alignScannedPage(file, template)
      if (r.confidence < 0.5) {
        setStatus('手書きの見本の外枠が見つからず、位置を合わせられませんでした。解答用紙の外枠が全部写るようにスキャンし直してください')
        return
      }
      await saveImages([[imageKey.handKey, r.image]])
      const next = attachHandKey(template)
      dispatch({ type: 'setTemplate', template: next })
      const nos = next.questions.filter(q => q.useHandKey).map(q => q.no)
      setStatus(`手書きの見本を読み込みました${r.pages > 1 ? `（${r.pages}ページのうち1ページ目だけを使います）` : ''}。${nos.length ? `問${nos.join('・')} の正答例に出します。` : ''}下の表の「手書き」で、使う問題を選べます`)
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    }
  }

  async function removeHandKey() {
    if (!template) return
    await removeImage(imageKey.handKey)
    dispatch({ type: 'setTemplate', template: detachHandKey(template) })
    setStatus('手書きの見本を外しました')
  }

  /** rotation：スキャンした正答例の向き（時計回りに回す回数）。指定しなければ、いちばん多く欄が見つかる向き */
  async function analyze(key = keyFile, blank = blankFile, paperF = paperFile, rotation?: number) {
    if (!key) return
    if (await guardDemo(project, dispatch, '本物の正答例')) return
    let stashed = false
    // 答案や採点結果があるときは、別のテストの正答例かどうかを確かめる（正答例だけが置きかわって、採点と食い違わないように）
    const graded = Object.values(project.marks).reduce((n, m) => n + Object.keys(m).length, 0)
    if (project.sheets.length || graded) {
      const now = `今のテスト「${testTitle(project)}」には、答案${project.sheets.length}枚と、採点の済んだ欄が${graded}あります。`
      if (confirm(`${now}\n\n別のテストの正答例ですか？\n\nOK：今のテストを「テストの一覧」にしまって、新しいテストとして始めます（名簿は引き継ぎます。しまったテストは、あとで開けます）\nキャンセル：次の確認へ`)) {
        await stashCurrent(project)
        stashed = true
        const fresh = await freshProject(project, true)
        await loadImages(fresh)
        dispatch({ type: 'load', project: fresh })
      } else if (!confirm('同じテストの正答例を読み直しますか？\n答案と採点結果はそのまま残ります。解答欄の位置や問題の数が変わると、採点結果と合わなくなることがあります。\n\nOK：読み直す\nキャンセル：やめる')) {
        return
      }
    }
    setStatus('解析中…')
    try {
      const t0 = performance.now()
      const doc = await openPdfFile(key)
      const items = await textItems(doc, 1)
      if (looksScanned(items)) {
        // スキャンした正答例（共通テストなど、印刷物で届くもの）：罫線だけから解答欄を見つける。白紙・問題用紙の文字は使えない
        const { template: t, png } = await analyzeScannedKey(doc, SCALE, rotation)
        await saveImages([[imageKey.template, png]])
        if (template?.handKey) await removeImage(imageKey.handKey)
        // 白紙の解答用紙（スキャン）も、正答例と同じ向き・位置にそろえて使う
        const b = blank ? await loadBlankSheet(blank, t) : null
        dispatch({ type: 'setTemplate', template: b ? b.template : t })
        setSelected(null)
        const thinking = t.questions.filter(q => q.viewpoint === 'thinking').length
        setStatus(`スキャンした正答例として、罫線から${t.questions.length}問の解答欄を見つけました（番号は、左の列から上から下への順）。`
          + (thinking ? `通し番号が□の${thinking}問を「思考・判断・表現」にしました（○は「知識・技能」）。` : '')
          + '向きや番号の順が違うときは「向きを変えて解析し直す」を押してください。正答は「正答をまとめて入れる」で入れてください。'
          + (t.fields?.name ? '組・番・氏名の欄も見つけました。左の画像で位置を確かめてください' : '組・番・氏名の欄は見つからなかったので、右の「（未設定）」のボタンで描いてください')
          + (b ? '。' + b.message : '') + (paperF ? '。問題用紙の問題文は、「AI読み取り」の画面の「問題文をまとめて入れる」で入れてください' : ''))
        return
      }
      const r = await renderPage(doc, 1, SCALE)
      const blankItems = blank ? await textItems(await openPdfFile(blank), 1) : []
      const t = analyzeTemplate({
        gray: r.gray, bin: binarize(r.gray), scale: SCALE,
        pageWidth: r.pageWidth, pageHeight: r.pageHeight, items, blankItems,
      })
      const png = await new Promise<Blob>(res => r.canvas.toBlob(b => res(b!), 'image/png'))
      await saveImages([[imageKey.template, png]])
      let next: Template = { ...t, blankLoaded: !!blank }
      let blankMsg = ''
      if (blank) {
        // 白紙のページの画像も保存し、正答例と線が合っているかを確かめる（AI に渡す画像を、生徒の字だけにするため）
        const b = await loadBlankSheet(blank, next, { width: r.rgba.width, height: r.rgba.height, data: r.rgba.data })
        next = b.template
        if (!next.blankDiff) blankMsg = '。' + b.message
      }
      let paperMsg = ''
      if (paperF) {
        const paper = await readPaper(paperF)
        const r2 = attachPaper(next, paper)
        next = r2.template
        paperMsg = '。' + paperStatus(paper.length, r2.matched, t.questions.length)
      }
      // 解析し直すと、手書きの見本の設定はなくなるので、画像も残さない
      let handMsg = ''
      if (template?.handKey) {
        await removeImage(imageKey.handKey)
        if (!stashed) handMsg = '。手書きの見本は、もう一度読み込んでください'
      }
      dispatch({ type: 'setTemplate', template: next })
      // テスト名がまだなければ、解答用紙のいちばん上の文字から入れる（「⑥ 出力」の画面で直せる）
      let titleMsg = ''
      if (stashed || !project.title?.trim()) {
        const title = guessTitle(items, Math.min(...t.frame.map(p => p.y)))
        if (title) { dispatch({ type: 'setTitle', title }); titleMsg = `。テスト名を「${title}」にしました（「⑥ 出力」の画面で直せます）` }
      }
      setSelected(null)
      setStatus(`${t.questions.length}問の解答欄を見つけました（${Math.round(performance.now() - t0)}ミリ秒）${titleMsg}${paperMsg}${blankMsg}${handMsg}`)
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    }
  }

  // 開発用: samples フォルダの正答例・白紙の解答用紙で試す（本番のビルドには含まれない）
  async function loadSamples() {
    if (!import.meta.env.DEV) return
    const fetchFile = async (name: string) =>
      new File([await (await fetch(`/__samples/${name}`)).blob()], name, { type: 'application/pdf' })
    const key = await fetchFile('seitourei.pdf')
    const blank = await fetchFile('kaitouyoushi.pdf')
    // 問題用紙は、あれば使う
    const paperRes = await fetch('/__samples/mondai.pdf')
    const paper = paperRes.ok ? new File([await paperRes.blob()], 'mondai.pdf', { type: 'application/pdf' }) : null
    setKeyFile(key)
    setBlankFile(blank)
    setPaperFile(paper)
    await analyze(key, blank, paper)
  }

  const update = (no: number, patch: Partial<Question>) => dispatch({ type: 'updateQuestion', no, patch })
  const [bulkPoints, setBulkPoints] = useState(2)
  /** 正答をまとめて入れる欄（1行に「番号 正答」） */
  const [answerList, setAnswerList] = useState('')
  function fillAnswers() {
    if (!template) return
    const { template: next, filled, skipped } = applyAnswerList(template, answerList)
    dispatch({ type: 'setTemplate', template: next })
    setStatus(`${filled.length}問の正答を入れました。${skipped.length ? `読めなかった行：${skipped.slice(0, 5).join('、')}${skipped.length > 5 ? '…' : ''}` : ''}`)
    if (filled.length && !skipped.length) setAnswerList('')
  }
  /** 正答を自動で読んでいる間の知らせ */
  const [reading, setReading] = useKept('template.reading', '')
  /**
   * スキャンした正答例から正答を読む。端末で読んだ記号は下の一覧に足す（先生が確かめてから「正答を入れる」を押す）。
   * Claude で読んだ正答は、そのまま表に入れる（表で確かめて直す）
   */
  async function readKey(how: 'device' | 'claude') {
    if (!template) return
    try {
      if (how === 'device') {
        setReading('記号の正答を読んでいます…')
        const text = await readSymbolsOnDevice(template)
        const n = text.split('\n').filter(l => l.trim()).length
        if (n) setAnswerList(prev => [prev.trim(), text.trim()].filter(Boolean).join('\n'))
        setStatus(n
          ? `${n}問の正答を読みました。下の一覧を正答例と見比べて、違っていれば直してから「正答を入れる」を押してください`
          : '1文字の記号として読める正答はありませんでした')
        return
      }
      const blank = unanswered(template).length
      const cost = await claudeKeyCost(template, claude!.model)
      if (!confirm(`${blank ? `正答のまだ入っていない${blank}問` : `全${readTargets(template).length}問`}の、正答例の解答欄の画像を Claude に送って読み、読んだ正答を表に入れます${blank ? '' : '（今の正答は、読んだ正答に置きかわります）'}（${yen(cost)}ほど）。\n送るのは正答例の画像だけで、生徒の答案や名前は送りません。よろしいですか？`)) return
      setReading('Claude で正答を読んでいます…')
      const text = await readKeyWithClaude(template, claude!.model, claude!.limitYen)
      const { template: next, filled, skipped } = applyAnswerList(template, text)
      if (filled.length) dispatch({ type: 'setTemplate', template: next })
      setStatus(filled.length
        ? `${filled.length}問の正答を入れました。表を正答例と見比べて、違っていれば直してください${skipped.length ? `（読めなかった行：${skipped.slice(0, 3).join('、')}${skipped.length > 3 ? '…' : ''}）` : ''}`
        : '正答を読めませんでした')
    } catch (e) {
      setStatus(`正答を読めませんでした：${errorText(e)}`)
    } finally {
      setReading('')
    }
  }
  /** 全問の配点をまとめて設定する */
  const setAllPoints = () => {
    const nos = template?.questions.map(q => q.no) ?? []
    if (nos.length && bulkPoints >= 0) dispatch({ type: 'setPoints', nos, points: bulkPoints })
  }
  const setCheckedPoints = () => {
    if (checked.size && bulkPoints >= 0) dispatch({ type: 'setPoints', nos: [...checked], points: bulkPoints })
  }

  /** 一覧の行をクリック：ふつうは1問だけ、Shift で範囲、Ctrl で追加・解除 */
  function onRowClick(no: number, e: React.MouseEvent) {
    const nos = template?.questions.map(q => q.no) ?? []
    if (e.shiftKey && anchor !== null) {
      const [a, b] = [nos.indexOf(anchor), nos.indexOf(no)].sort((x, y) => x - y)
      setChecked(new Set(nos.slice(a, b + 1)))
      window.getSelection()?.removeAllRanges() // Shift+クリックで文字が選択されるのを防ぐ
    } else if (e.ctrlKey || e.metaKey) {
      setChecked(c => { const n = new Set(c); if (n.has(no)) n.delete(no); else n.add(no); return n })
      setAnchor(no)
    } else {
      setChecked(new Set([no]))
      setAnchor(no)
    }
    setSelected({ kind: 'q', no })
  }
  const total = template?.questions.reduce((s, q) => s + q.points, 0) ?? 0

  const setRect = useCallback((t: Target, rect: Rect) => {
    if (t.kind === 'q') dispatch({ type: 'updateQuestion', no: t.no, patch: { answerRect: rect } })
    else dispatch({ type: 'setField', key: t.key, rect })
  }, [dispatch])

  function onDrawn(rect: Rect) {
    if (drawing === 'new') {
      const no = Math.max(0, ...(template?.questions.map(q => q.no) ?? [])) + 1
      dispatch({
        type: 'addQuestion',
        question: { no, answerRect: rect, numberRect: rect, viewpoint: 'knowledge', answer: '', kind: 'manual', choices: [], points: 1 },
      })
      setSelected({ kind: 'q', no })
    } else if (drawing) {
      setRect(drawing, rect)
      setSelected(drawing)
    }
    setDrawing(null)
  }

  function remove(t: Target) {
    if (t.kind === 'q') {
      if (!confirm(`問${t.no}を削除しますか？（この問題の採点結果は集計から外れます）`)) return
      dispatch({ type: 'deleteQuestion', no: t.no })
    } else {
      dispatch({ type: 'setField', key: t.key, rect: null })
    }
    setSelected(null)
  }

  // キー操作：矢印で枠を少しずつ動かす（Shiftで大きく、Altで大きさを変える）、Escで取り消し、Deleteで削除
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('input, select, textarea')) return
      if (e.key === 'Escape') { setDrawing(null); setSelected(null); return }
      if (!selected || !template) return
      const r = selected.kind === 'q'
        ? template.questions.find(q => q.no === selected.no)?.answerRect
        : template.fields?.[selected.key]
      if (!r) return
      const step = e.shiftKey ? 5 : 0.5
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
      }
      if (moves[e.key]) {
        e.preventDefault()
        const [dx, dy] = moves[e.key]
        setRect(selected, e.altKey ? { ...r, w: Math.max(4, r.w + dx), h: Math.max(4, r.h + dy) } : { ...r, x: r.x + dx, y: r.y + dy })
      } else if (e.key === 'Delete') {
        remove(selected)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const selName = selected ? (selected.kind === 'q' ? `問${selected.no}の解答欄` : `${FIELD_LABELS[selected.key]}の欄`) : ''

  return (
    <>
      <div className="subbar">
        {/* ブラウザのファイル欄は、画面を移ったり開き直したりすると「選択されていません」に戻る。読み込んだものはテストに覚えてあるので、そのことを横に出す */}
        <label>正答例PDF <input type="file" accept="application/pdf" onChange={e => setKeyFile(e.target.files?.[0] ?? null)} /></label>
        {template && !keyFile && <span className="loaded" title="このテストの正答例は読み込んであります。解析し直すときだけ、選び直してください">✓ 読み込み済み</span>}
        <label>白紙の解答用紙PDF（任意） <input type="file" accept="application/pdf" onChange={e => setBlankFile(e.target.files?.[0] ?? null)} /></label>
        {template?.blankLoaded && !blankFile && <span className="loaded" title="このテストの白紙の解答用紙は読み込んであります">✓ 読み込み済み</span>}
        {/* スキャンした正答例のテストでは、Word の問題用紙・手書きの見本は使わない（問題文は AI読み取りの画面で貼る。図の見本は正答例の画像に写っている）。
            問題用紙は AI を使わない先生にも役立つ（採点の画面に問題文が出る）ので、いつも出す。読み込みは端末の中だけで行う */}
        {!template?.scanned && (
          <label title="採点の画面で、答案の上に問題文を出します。AI を使うときは、説明問題の採点基準づくりと評価で AI にも渡します（Wordで作ったPDF）">問題用紙PDF（任意） <input type="file" accept="application/pdf" onChange={e => setPaperFile(e.target.files?.[0] ?? null)} /></label>
        )}
        <button disabled={!keyFile} onClick={() => analyze()}>解析</button>
        {template?.scanned && (
          <button disabled={!keyFile} title={keyFile ? '正答例を時計回りに90°回して、もう一度解答欄を探します' : '正答例PDFを選び直してから押してください'}
            onClick={() => analyze(keyFile, null, null, ((template.rotation ?? 0) + 1) % 4)}>向きを変えて解析し直す</button>
        )}
        {template && !template.scanned && paperFile && (
          <button onClick={loadPaper} title="今のテストに、問題用紙の問題文だけを足します。配点などの設定は変わりません">問題用紙を読み込む（設定はそのまま）</button>
        )}
        {template && !template.scanned && (
          <label title="図やグラフの正答を手書きした解答用紙を、答案と同じようにスキャンしたPDFです。採点画面の正答例に出します">手書きの見本PDF（任意） <input type="file" accept="application/pdf" onChange={e => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) loadHandKey(f)
          }} /></label>
        )}
        {template?.handKey && <button onClick={removeHandKey}>手書きの見本を外す</button>}
        {import.meta.env.DEV && <button onClick={loadSamples}>サンプルで試す</button>}
        <span className="status">{status}</span>
      </div>

      <RecropBanner project={project} dispatch={dispatch} />
      {template ? (
        <main className="workspace">
          <SheetEditor template={template} image={imageUrl(imageKey.template)} selected={selected}
            onSelect={setSelected} drawing={drawing} onDrawn={onDrawn} onChange={setRect} />

          <aside className="questions">
            <div className="editbox">
              {drawing ? (
                <p><b>{drawing === 'new' ? '新しい設問の解答欄' : (drawing.kind === 'q' ? `問${drawing.no}の解答欄` : `${FIELD_LABELS[drawing.key]}の欄`)}</b>
                  を、左の用紙の上で左上から右下へドラッグして描いてください。<button onClick={() => setDrawing(null)}>やめる（Esc）</button></p>
              ) : selected ? (
                <p><b>{selName}</b>：枠をドラッグで移動、四隅・辺のつまみで大きさを変更。矢印キーで微調整（Shiftで大きく、Altで大きさ）。
                  <button onClick={() => setDrawing(selected)}>描き直す</button>
                  <button onClick={() => remove(selected)}>{selected.kind === 'q' ? '設問を削除' : '欄を消す'}</button></p>
              ) : (
                <p>枠をクリックすると選べます。違う場所が認識されているときは、選んでから動かすか描き直してください。</p>
              )}
              <p className="kind-legend" title="左の解答用紙の枠の色は、問題の種類を表します。枠と番号のない解答欄は、認識できていません">
                枠の色：<span className="symbol">記号</span><span className="term">用語</span><span className="explain">説明</span><span className="manual">手採点</span>
                <small>（枠と番号のない解答欄は、認識できていません）</small>
              </p>
              <div className="row">
                <button onClick={() => { setSelected(null); setDrawing('new') }}>＋ 設問を追加（枠を描く）</button>
                {(Object.keys(FIELD_LABELS) as FieldKey[]).map(k => {
                  const t: Target = { kind: 'f', key: k }
                  const has = !!template.fields?.[k]
                  return (
                    <button key={k} className={`fieldbtn ${has ? 'has' : 'missing'} ${sameTarget(selected, t) ? 'active' : ''}`}
                      title={has ? '選ぶ' : '見つかりませんでした。クリックして枠を描いてください'}
                      onClick={() => { if (has) setSelected(t); else { setSelected(null); setDrawing(t) } }}>
                      {FIELD_LABELS[k]}{has ? '' : '（未設定）'}
                    </button>
                  )
                })}
              </div>
            </div>
            <details className="answerlist" open={!!template.scanned && template.questions.every(q => !q.answer)}>
              <summary>正答をまとめて入れる</summary>
              <p className="hint">1行に「番号 正答」を書くか貼り付けてください（例：「1 ウ」「2 実像」）。番号と正答の間は、空白・タブ・「:」などでかまいません。Excel の2列を貼り付けることもできます。
                {gemini && ' スキャンした正答例は、「Gemini 用の指示文をコピー」を押して、正答例のPDFと一緒に学校のアカウントの Gemini に渡すと、この形で書き起こしてもらえます。'}</p>
              <div className="row">
                {template.scanned && (
                  <button disabled={!!reading} title="正答のまだ入っていない問題（全部入っていれば全部）のうち、1文字の記号（ア・C など）の正答を、この端末の中で読みます（外には送りません）"
                    onClick={() => readKey('device')}>記号の正答を端末で読む</button>
                )}
                {template.scanned && claude && (
                  <button disabled={!!reading} title="正答のまだ入っていない問題（全部入っていれば全部）の、正答例の解答欄の画像を Claude に送って読みます（生徒の答案や名前は送りません）。読んだ正答は、そのまま表に入ります"
                    onClick={() => readKey('claude')}>Claude で正答を読む</button>
                )}
                {gemini && (
                  <button onClick={async () => {
                    try { await navigator.clipboard.writeText(ANSWER_LIST_PROMPT); setStatus('正答を書き起こしてもらう指示文をコピーしました。正答例のPDFと一緒に Gemini に渡し、答えを下の欄に貼ってください') } catch { setStatus('コピーできませんでした') }
                  }}>Gemini 用の指示文をコピー</button>
                )}
                <BusyStatus text={reading} />
              </div>
              <textarea rows={6} value={answerList} onChange={e => setAnswerList(e.target.value)} placeholder={'1 ウ\n2 実像\n3 ウ'} />
              <div className="row"><button className="primary" disabled={!answerList.trim()} onClick={fillAnswers}>正答を入れる</button></div>
            </details>
            <div className="summary">
              {template.questions.length}問　合計 {total} 点
              <span className="bulk">
                配点
                <input type="number" min={0} value={bulkPoints} onChange={e => setBulkPoints(Number(e.target.value))} />
                点を
                <button onClick={setAllPoints}>全問に</button>
                {checked.size >= 2 && <button className="primary" onClick={setCheckedPoints}>選択した{checked.size}問に</button>}
                <span className="hint-inline">（Shift／Ctrl＋クリックで複数選択）</span>
              </span>
            </div>
            <table>
              <thead>
                <tr><th>番号</th><th>観点</th><th>種類</th><th>正答</th><th>選択肢</th><th>配点</th>{template.handKey && <th title="採点画面の正答例に、手書きの見本を出す">手書き</th>}</tr>
              </thead>
              <tbody>
                {template.questions.map(q => (
                  <tr key={q.no}
                    className={[selected?.kind === 'q' && selected.no === q.no && 'selected', checked.size >= 2 && checked.has(q.no) && 'checked'].filter(Boolean).join(' ')}
                    onClick={e => onRowClick(q.no, e)}>
                    <td className="no">{q.no}</td>
                    <td>
                      <select value={q.viewpoint} onChange={e => update(q.no, { viewpoint: e.target.value as Question['viewpoint'] })}>
                        <option value="knowledge">知</option>
                        <option value="thinking">思</option>
                      </select>
                    </td>
                    <td>
                      <select value={(q.kind === 'term' || q.kind === 'explain') && !aiEnabled ? 'manual' : q.kind} onChange={e => update(q.no, { kind: e.target.value as Question['kind'] })}>
                        <option value="symbol">記号</option>
                        {aiEnabled && <option value="term">用語</option>}
                        {aiEnabled && <option value="explain">説明</option>}
                        <option value="manual">手採点</option>
                      </select>
                    </td>
                    <td><input value={q.answer} onChange={e => update(q.no, { answer: e.target.value })} /></td>
                    <td>
                      {q.kind === 'symbol' && (
                        <input className="choices" value={q.choices.join('')}
                          onChange={e => update(q.no, { choices: [...e.target.value] })} />
                      )}
                      {isMulti(q) && (
                        <select value={q.multiScoring ?? 'all'} title="記号を順不同で複数答える問題の採点。部分点は、合っている数から余分に書いた数を引いた割合（小数は切り捨て）"
                          onChange={e => update(q.no, { multiScoring: e.target.value as 'all' | 'partial' })}>
                          <option value="all">完答</option>
                          <option value="partial">部分点</option>
                        </select>
                      )}
                    </td>
                    <td>
                      <input className="points" type="number" min={0} value={q.points}
                        onChange={e => update(q.no, { points: Number(e.target.value) })} />
                    </td>
                    {template.handKey && (
                      <td><input type="checkbox" checked={!!q.useHandKey} onChange={e => update(q.no, { useHandKey: e.target.checked })} /></td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </aside>
        </main>
      ) : (
        <div className="hint">
          <p>正答例のPDFを選んで「解析」を押してください（Wordで作った正答例は「PDFとして保存」したもの。印刷物はスキャンしたPDFでも構いません）。白紙の解答用紙と問題用紙も一緒に読み込むと、次のことができます（どちらも任意）。</p>
          {/* 2段で書く：AI を使わなくてもできること（端末の中だけ）と、AI を使うと増えること */}
          <p className="tier"><b>AI を使わなくてもできること</b>（読み込みは端末の中だけで、外には何も送りません）</p>
          <ul>
            <li><b>白紙の解答用紙</b>：「図1」「①」などの印刷済みの文字を正答から除けるので、採点の画面に正しい正答が出ます</li>
            <li><b>問題用紙</b>：採点の画面で、答案の上に問題文が出ます。大問の初めの実験の説明も、問題文にマウスを当てると見られます。問題用紙をめくらずに採点できます（Wordで作った問題用紙のとき）</li>
          </ul>
          <p className="tier"><b>AI を使うと、さらにできること</b>{!aiEnabled && '（「⚙ 初期設定」で AI 読み取りを使うと、できるようになります）'}</p>
          <ul>
            <li><b>白紙の解答用紙</b>：AI に渡す画像から印刷の線や記号を消し、生徒の字だけにするので、読み取りが確かになります</li>
            <li><b>問題用紙</b>：説明問題の採点基準づくりと評価で、問題文と大問の前置きも AI に渡し、問われていることに合わせて判断させます。スキャンした問題用紙も、「④ AI読み取り」の説明問題のところで読み込めます</li>
          </ul>
        </div>
      )}
    </>
  )
}
