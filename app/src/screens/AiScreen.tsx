// AI読み取り：理科用語の問題の解答欄を、学校アカウントの Gemini に読み取らせる。
// Gemini へ渡すのは「誰の答案か分からない切り抜き＋通し番号」のPDFだけ。番号と答案の対応表はこの端末の中に残す。
// API は使わない（学校アカウントでは使えない）。先生の操作は「① まとめて準備 → PDFごとに Gemini のタブを開いて添付・貼り付け・送信（同時に）→ 終わったタブから答えをコピー → ② 読み込む」
import { useEffect, useMemo, useState, type Dispatch } from 'react'
import { useKept } from './keptState'
import { getMark } from '../core/grading'
import {
  agreement, aiKey, answerItems, applyResponse, CHECK_EVERY, checkSources, EXPLAIN_CHECK_EVERY, EXPLAIN_PACK, buildPrompt, guessUnit, hasEndMark, makePacks, missingItems, parseAiResponse,
  type AiPack, type Agreement,
} from '../core/term'
import type { Question } from '../core/types'
import { buildPackPdf } from '../export/aiPackPdf'
import type { Action, Project } from '../state/project'
import { judgesForDiag, suspectKeys, useInkAmounts, useInkBlanks } from './useTermJudge'
import ImprovePanel from './ImprovePanel'
import ClaudeReadPanel from './ClaudeReadPanel'
import { knowsNameField } from '../core/privacy'
import { askText, checkBudget, loadClaudeKey, makeClient } from './claudeClient'
import type { ClaudeModel } from '../core/claudeRead'
import type { DiagCell } from '../core/diagnose'
import { isMulti } from '../core/multi'
import ExplainPanel from './ExplainPanel'
import { isReadable, useSymbolReader } from './useSymbolReader'
import { loadBlankSheet } from './blankSheet'
import BusyStatus from './BusyStatus'
import KanaFill from './KanaFill'
import { ensurePermission, forgetWorkFolder, loadWorkFolder, packFileName, pickWorkFolder, removeFromWorkFolder, saveToWorkFolder, workFolderSupported } from './workFolder'

const GEMINI_URL = 'https://gemini.google.com/app'
/** 開発用のボタンを出すか（開発版で、アドレスの最後に ?dev を付けたときだけ。先生がふだん使う画面には出さない） */
const DEV_TOOLS = import.meta.env.DEV && new URLSearchParams(location.search).has('dev')
// 1つのPDFに入れる欄の数。300 では Gemini のページが固まりやすかったので 150 に（前の初期値を覚えている端末も 150 から始めるよう、保存の名前を変えた）
// 欄が多いと Gemini が番号と画像を取り違えやすいので 50 に（前の値を覚えている端末も 50 から始めるよう、保存の名前を変えた）
const BATCH_KEY = 'saiten.aiBatchSize50'
function loadBatch(): number {
  try { const v = Number(localStorage.getItem(BATCH_KEY)); return v >= 20 && v <= 1000 ? v : 50 } catch { return 50 }
}

export default function AiScreen({ project, dispatch, onGrade, onShowIds, rubricQNo, method = 'gemini', claudeModel = 'claude-haiku-5-5', claudeLimitYen = 1000 }: {
  project: Project
  dispatch: Dispatch<Action>
  onGrade: () => void
  /** 問題別の画面で、その答案を選んで開く（食い違いを見る） */
  onShowIds?: (qno: number, ids: string[]) => void
  /** AI 読み取りの方法（初期設定）。claude のときは Gemini 用の手作業の部分を出さない */
  method?: 'gemini' | 'claude'
  claudeModel?: ClaudeModel
  /** Claude API の1か月の利用額の上限（円） */
  claudeLimitYen?: number
  /** 採点画面の採点基準から来たとき：その問題の採点基準を開いておく */
  rubricQNo?: number | null
}) {
  const { template, sheets, marks } = project
  // 用語の問題と、記号を順不同で複数答える問題（端末の1文字AIより正確に読めることが多いので、こちらでも読み取れる）
  const termQs = useMemo(() => (template?.questions ?? []).filter(q => q.kind === 'term' || q.kind === 'explain' || isMulti(q)), [template])
  const termQnos = useMemo(() => termQs.map(q => q.no), [termQs])
  const ids = useMemo(() => sheets.map(s => s.id), [sheets])
  const blanks = useInkBlanks(project, termQnos)
  const amounts = useInkAmounts(project, termQnos)
  const packs = useMemo(() => project.aiPacks ?? [], [project.aiPacks])
  const [checked, setChecked] = useState<Set<number> | null>(null)
  const chosen = useMemo(() => checked ?? new Set(termQnos), [checked, termQnos])
  const [batch, setBatch] = useState(loadBatch)
  const [msg, setMsg] = useKept('ai.msg', '')
  /** PDFごとの、最後に読み込んだ答えで合わなかった確認用の欄（表に出したままにする。次の答えを読み込んでもお知らせに消されないように） */
  const [badByPack, setBadByPack] = useState<Record<string, { id: string; expected: string; got: string; rejected: number }>>({})
  const [busy, setBusy] = useKept('ai.busy', '')
  /** クリップボードを読めなかったときに出す、貼り付けの欄 */
  const [paste, setPaste] = useState<string | null>(null)
  /** 表から Gemini を開いたPDF */
  const [opened, setOpened] = useState<Set<string>>(new Set())
  /** 読み取り用PDFを置く作業用フォルダ（なければダウンロードフォルダに保存する） */
  const [folder, setFolder] = useState<FileSystemDirectoryHandle | null>(null)
  useEffect(() => { loadWorkFolder().then(setFolder) }, [])

  /** 作業用フォルダに書き込めるか（なければ、または許可されなければ、ダウンロードフォルダに保存する） */
  const canUseFolder = async () => !!folder && await ensurePermission(folder).catch(() => false)
  /** 読み取り用PDFを、作業用フォルダかダウンロードフォルダに保存する */
  async function savePack(id: string, bytes: Uint8Array, toFolder: boolean) {
    if (toFolder && folder) await saveToWorkFolder(folder, packFileName(id), bytes)
    else download(bytes, packFileName(id))
  }

  /** 読み終わったPDF・もう送らないPDFを、作業用フォルダから消す。作業用フォルダがなければ、消すように知らせる文を返す */
  async function cleanUp(ids: string[]): Promise<string> {
    if (!ids.length) return ''
    if (folder) {
      try {
        if (await ensurePermission(folder)) {
          const n = await removeFromWorkFolder(folder, ids)
          return n ? `読み終わったPDF（${n}つ）を、作業用フォルダから消しました。` : ''
        }
      } catch { /* 消せなくても読み取りは続ける */ }
      return `作業用フォルダのPDF（${ids.map(packFileName).join('・')}）を消せませんでした。フォルダを開いて消してください。`
    }
    return `${ids.map(packFileName).join('・')} は、もう使いません。ダウンロードフォルダから消してください（生徒の字が入っています）。`
  }

  // 問題ごとの読み取りの数と、AI の候補と先生の採点の一致
  // 採点画面と同じ作り方の候補（疑わしい読み取りは自信なし、自信ありを当てにしない問題は自信を下げる）と、先生の採点を比べる
  const perQ = useMemo(() => termQs.map(q => {
    const judge = judgesForDiag(project, q, ids, blanks, amounts)
    const read = ids.filter(id => project.aiReadings?.[aiKey(id, q.no)]).length
    const blank = ids.filter(id => !project.aiReadings?.[aiKey(id, q.no)] && blanks?.get(aiKey(id, q.no))).length
    const cells: DiagCell[] = ids.flatMap(id => {
      const m = getMark(marks, id, q.no), j = judge.get(id)
      return m && j ? [{ key: aiKey(id, q.no), sheetId: id, qno: q.no, kind: q.kind, judge: j, mark: m, reading: project.aiReadings?.[aiKey(id, q.no)]?.text ?? '' }] : []
    })
    return { q, read, blank, cells, agree: agreement(cells.map(c => ({ judge: c.judge, mark: c.mark }))) }
    // project 全体ではなく、使うものだけで計算し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [termQs, project.aiReadings, project.aiEvals, project.aiConfirmed, project.template, ids, blanks, amounts, marks])
  const total = useMemo(() => perQ.reduce<Agreement>((a, x) => ({
    total: a.total + x.agree.total, agree: a.agree + x.agree.agree,
    highTotal: a.highTotal + x.agree.highTotal, highAgree: a.highAgree + x.agree.highAgree,
  }), { total: 0, agree: 0, highTotal: 0, highAgree: 0 }), [perQ])

  /** 送り中（答えをまだ読み込んでいない、または一部が抜けた）読み取り用PDF */
  const unfinished = useMemo(() => packs.filter(p => !p.retired && missingItems(p, project.aiReadings).length > 0), [packs, project.aiReadings])
  // これから送る欄：選んだ問題の、まだ読み取っていない・送り中のPDFにも入っていない・白紙でない欄
  const inPacks = useMemo(() => new Set(unfinished.flatMap(p => missingItems(p, project.aiReadings)).map(it => aiKey(it.sheetId, it.qno))), [unfinished, project.aiReadings])
  const todo = useMemo(() => {
    if (!blanks) return []
    return termQs.filter(q => chosen.has(q.no)).flatMap(q => ids
      .filter(id => {
        const k = aiKey(id, q.no)
        return !project.aiReadings?.[k] && !inPacks.has(k) && blanks.get(k) === false
      })
      .map(id => ({ sheetId: id, qno: q.no })))
  }, [termQs, chosen, ids, project.aiReadings, inPacks, blanks])
  /** Gemini は無答と読んだが、端末で調べると字が書いてある欄（読み落としの恐れ。送り直せる） */
  const missedBlank = useMemo(() => {
    if (!blanks) return []
    return termQs.filter(q => chosen.has(q.no)).flatMap(q => ids
      .map(id => aiKey(id, q.no))
      .filter(k => project.aiReadings?.[k]?.text.trim() === '' && blanks.get(k) === false && !project.aiConfirmed?.includes(k)))
  }, [termQs, chosen, ids, project.aiReadings, blanks, project.aiConfirmed])
  /** 読み取りがあるのに、書かれている量が見合わない欄（Gemini が番号を取り違えて、別の答案の読み取りが入った恐れ） */
  const suspects = useMemo(() => termQs.filter(q => chosen.has(q.no)).flatMap(q => [...suspectKeys(project.aiReadings, q, template?.questions ?? [], ids, amounts, project.aiConfirmed)]),
    [termQs, chosen, ids, project.aiReadings, amounts, project.aiConfirmed])
  /**
   * 古い方式で読んだ欄：確認用の欄が正答例の画像になっている読み取り用PDFで読んだもの以外（確認用の欄が活字の英単語だったPDFや、
   * 記録から消したPDFで読んだ欄）。番号と画像の取り違えを見つけられていない
   */
  const oldKeys = useMemo(() => {
    const checked = new Set<string>()
    for (const pk of packs) if (pk.items.some(it => it.checkQ)) for (const it of answerItems(pk)) checked.add(aiKey(it.sheetId, it.qno))
    const qnos = new Set(termQs.filter(q => chosen.has(q.no)).map(q => q.no))
    return Object.entries(project.aiReadings ?? {})
      .filter(([k, r]) => r.text.trim() && !checked.has(k) && qnos.has(Number(k.slice(k.lastIndexOf(':') + 1))))
      .map(([k]) => k)
  }, [packs, project.aiReadings, termQs, chosen])
  // Claude API のとき：まだ読み取っていない、字のある欄（Gemini の読み取り用PDFで送り中のものも含める）
  const api = method === 'claude'
  const who = api ? 'Claude' : 'Gemini'
  const termTodo = useMemo(() => {
    if (!blanks) return []
    return termQs.filter(q => chosen.has(q.no)).flatMap(q => ids
      .filter(id => !project.aiReadings?.[aiKey(id, q.no)] && blanks.get(aiKey(id, q.no)) === false)
      .map(id => ({ sheetId: id, qno: q.no })))
  }, [termQs, chosen, ids, project.aiReadings, blanks])
  // 記号問題（1字）：端末の読み取りに自信のない欄だけを送る（まだ採点していない・まだ送っていない・白紙でない欄）
  const symReader = useSymbolReader(project, { enabled: api })
  const symQs = useMemo(() => (template?.questions ?? []).filter(isReadable), [template])
  const [sendSymbols, setSendSymbols] = useState(true)
  const symTodo = useMemo(() => {
    if (!api || !symReader.ready) return []
    return symQs.flatMap(q => [...symReader.readQuestion(q)]
      .filter(([id, r]) => r.level !== 'high' && !r.fixed && r.label !== '' && !getMark(marks, id, q.no) && !project.aiReadings?.[aiKey(id, q.no)])
      .map(([id]) => ({ sheetId: id, qno: q.no, symbol: true })))
  }, [api, symReader, symQs, marks, project.aiReadings])
  const apiTodo = useMemo(() => (sendSymbols ? [...termTodo, ...symTodo] : termTodo), [termTodo, symTodo, sendSymbols])
  const resendWord = api ? '「読み取りを始める」を押して読み取り直してください' : '① を押して送ってください'
  const remaining = todo.length + unfinished.reduce((n, p) => n + missingItems(p, project.aiReadings).length, 0)

  if (!template) return <p className="hint">先に「正答例」を読み込んでください。</p>
  if (!sheets.length) return <p className="hint">先に「答案読み込み」でスキャンPDFを読み込んでください。</p>

  const update = (no: number, patch: Partial<Question>) => dispatch({ type: 'updateQuestion', no, patch })
  /** 残りの欄が、どの問題の何欄か（「問23：31欄、問30：2欄」） */
  const byQuestion = (items: { qno: number }[]) => {
    const m = new Map<number, number>()
    for (const it of items) m.set(it.qno, (m.get(it.qno) ?? 0) + 1)
    const list = [...m].sort((x, y) => x[0] - y[0]).map(([no, n]) => `問${no}：${n}欄`)
    return list.length > 6 ? `${list.slice(0, 6).join('、')} ほか${list.length - 6}問` : list.join('、')
  }
  const toggle = (no: number) => {
    const n = new Set(chosen)
    if (n.has(no)) n.delete(no)
    else n.add(no)
    setChecked(n)
  }

  /** 送り中のPDFのうち、まだ1欄も読み込んでいないもの（そのまま送り直せる）と、一部だけ読めたものの抜けた欄 */
  // 欄の数を減らしたときは、まだ1欄も読み込んでいないPDFも、今の欄の数で作り直す
  // 画像の横に記号のない古い形のPDFも作り直す
  const untouched = unfinished.filter(p => missingItems(p, project.aiReadings).length === answerItems(p).length && answerItems(p).length <= batch && p.items.every(it => it.code))
  const partial = unfinished.filter(p => !untouched.includes(p))
  const redo = partial.flatMap(p => missingItems(p, project.aiReadings).map(({ sheetId, qno }) => ({ sheetId, qno })))
  // 説明問題の欄は、用語の問題とは別の読み取り用PDFにする（少なめの欄・細かめの確認用の欄）
  const qKind = new Map((template?.questions ?? []).map(q => [q.no, q.kind]))
  const isExplainItem = (it: { qno: number }) => qKind.get(it.qno) === 'explain'
  const freshItems = [...redo, ...todo]
  const explainSize = Math.min(batch, EXPLAIN_PACK)
  const fileCount = untouched.length + Math.ceil(freshItems.filter(x => !isExplainItem(x)).length / batch) + Math.ceil(freshItems.filter(isExplainItem).length / explainSize)

  /** 送る読み取り用PDFをそろえる：まだ読み込んでいないものはそのまま、一部だけ読めたものは抜けた欄で作り直し、まだの欄は新しく作る */
  function preparePacks(): AiPack[] {
    const seq = project.aiPackSeq ?? 0
    const others = freshItems.filter(x => !isExplainItem(x)), explains = freshItems.filter(isExplainItem)
    // 確認用の欄は、正答例の解答欄の画像（答案と同じ形にして、番号と画像の取り違えを見つける）
    const pool = checkSources(template?.questions ?? [])
    const madeOthers = others.length ? makePacks(others, batch, seq, Math.random, Date.now(), CHECK_EVERY, pool) : []
    const made = [...madeOthers, ...(explains.length ? makePacks(explains, explainSize, seq + madeOthers.length, Math.random, Date.now(), EXPLAIN_CHECK_EVERY, pool) : [])]
    if (made.length) dispatch({ type: 'addAiPacks', packs: made })
    // 一部だけ読めたPDF（と、欄の数を減らす前のPDF）は、もう送らない（対応表は残すので、あとから届いた答えも読み込める）
    for (const p of partial) dispatch({ type: 'retireAiPack', id: p.id })
    return [...untouched, ...made]
  }

  /** ① まとめて準備：指示文をコピーし、読み取り用PDFをすべて保存する（Gemini のタブは、PDFごとに表から開く） */
  async function prepare() {
    const list = preparePacks()
    if (!list.length) return
    try { localStorage.setItem(BATCH_KEY, String(batch)) } catch { /* 保存できなくても動作は続ける */ }
    let copied = true
    try { await navigator.clipboard.writeText(buildPrompt()) } catch { copied = false }
    setOpened(new Set())
    // 前に作って、もう送らないPDF（読み終わった・作り直した）は、作業用フォルダから消しておく
    const stale = folder ? packs.filter(p => p.retired || missingItems(p, project.aiReadings).length === 0).map(p => p.id) : []
    if (stale.length) await cleanUp(stale)
    const toFolder = await canUseFolder()
    try {
      for (const [k, p] of list.entries()) {
        const bytes = await buildPackPdf(p, template, (d, n) => setBusy(`PDFを作成中… ${k + 1}/${list.length}つ目（${d}/${n}）`))
        await savePack(p.id, bytes, toFolder)
        if (!toFolder) await new Promise(r => setTimeout(r, 400)) // 続けてダウンロードするとブラウザに止められることがあるので、少し間をあける
      }
      setMsg(`読み取り用PDFを${list.length}つ（${list.map(p => p.id).join('・')}）${toFolder ? `作業用フォルダ「${folder!.name}」に` : ''}保存し、${copied ? '指示文をコピーしました' : '（指示文はコピーできませんでした。「指示文をもう一度コピー」を押してください）'}。`
        + `下の表の「Gemini を開く」を順に押し、開いたタブごとに、そのPDFを${toFolder ? '作業用フォルダから' : ''}ドラッグ → 指示文を貼り付け（Ctrl+V）→ 送信してください。`
        + 'すべてのタブで送ったら、「--- おわり ---」が出たタブから順に、答えをコピーして ② を押します（順番はばらばらでかまいません）')
      setPaste(null)
    } catch (e) {
      setMsg(`PDFを作れませんでした：${(e as Error).message}`)
    } finally {
      setBusy('')
    }
  }

  function openGemini(id: string) {
    // PDFごとに別のタブで開く（同時に読み取らせる）
    window.open(GEMINI_URL, `saiten-gemini-${id}`)
    setOpened(s => new Set(s).add(id))
  }

  async function copyAgain() {
    try { await navigator.clipboard.writeText(buildPrompt()); setMsg('指示文をコピーしました（どのPDFにも同じ指示文を使います）') } catch { setMsg('コピーできませんでした') }
  }

  /** ② 読み込む：クリップボードの Gemini の答えを読む（読めなければ貼り付けの欄を出す） */
  async function loadFromClipboard() {
    let text = ''
    try { text = await navigator.clipboard.readText() } catch {
      setPaste('')
      setMsg('クリップボードを読めませんでした。Gemini の答えを、下の欄に貼り付けて「読み込む」を押してください')
      return
    }
    loadText(text)
  }

  function loadText(text: string) {
    const parsed = parseAiResponse(text)
    if (!parsed.length) {
      setMsg('Gemini の答えが見つかりませんでした。Gemini の答えの下にあるコピーのボタンを押してから、もう一度 ② を押してください')
      return
    }
    const { readings, unknown, rejected, firstBad, realigned } = applyResponse(packs, parsed)
    // 新しく読み取れた欄がない：Gemini の「回答をコピー」がうまくいかず、前にコピーした答えが残っていることが多い
    const fresh = Object.keys(readings).filter(k => !project.aiReadings?.[k])
    if (!fresh.length && !unknown.length && !rejected) {
      setMsg('この答えは、もう読み込んであります。Gemini の「回答をコピー」がうまくいかず、前にコピーした答えが残っている可能性があります。'
        + 'Gemini の答えが最後まで出ているのを確かめてから、もう一度「回答をコピー」を押してください。それでもだめなときは、答えの最初の行から「--- おわり ---」までをマウスでなぞって選び、Ctrl+C でコピーしてください')
      return
    }
    dispatch({ type: 'mergeAiReadings', readings })
    const after = { ...(project.aiReadings ?? {}), ...readings }
    // どのPDFの答えだったか（番号の英字の部分で分かる）
    const touched = packs.filter(p => parsed.some(r => r.id.startsWith(p.id) && /^\d{3}$/.test(r.id.slice(p.id.length))))
    const cut = touched.filter(p => !p.retired && missingItems(p, after).length > 0)
    // 取り違えの割合を数えるため、PDFごとに「答えた欄・捨てた欄・付け直した欄」を記録する
    dispatch({ type: 'logChecks', records: touched.map(pk => {
      const r = applyResponse([pk], parsed)
      const ids = new Set(parsed.map(x => x.id))
      return { at: Date.now(), pack: pk.id, received: answerItems(pk).filter(it => ids.has(it.id)).length, rejected: r.rejected, realigned: r.realigned }
    }) })
    setBadByPack(prev => {
      const next = { ...prev }
      for (const pk of touched) {
        const r = applyResponse([pk], parsed)
        if (r.firstBad) next[pk.id] = { ...r.firstBad, got: r.firstBad.got ?? '', rejected: r.rejected }
        else delete next[pk.id]
      }
      return next
    })
    const waiting = unfinished.filter(p => !touched.includes(p) && missingItems(p, after).length > 0)
    const rest = todo.length + unfinished.reduce((n, p) => n + missingItems(p, after).length, 0)
    setPaste(null)
    setMsg([
      `${touched.map(p => p.id).join('・') || '？'} の答えから ${fresh.length}欄を読み込みました。`,
      cut.length ? `${cut.map(p => `${p.id} は ${missingItems(p, after).length}欄`).join('、')}が読み取れていません（${hasEndMark(text) ? 'Gemini が一部の番号を飛ばしました' : 'Gemini の答えが途中で切れていました。最後の「おわり」の行がありません'}）。` : '',
      waiting.length ? `まだ ${waiting.map(p => p.id).join('・')} の答えが残っています。終わったタブから、答えをコピーして ② を押してください。`
        : rest ? `残り ${rest}欄です。① を押すと、まとめて送り直します。` : 'すべて読み取りました。「採点へ進む」から採点できます。',
      realigned ? `${realigned}欄は、Gemini が番号と画像を1つずらして答えていたので、確認用の欄で確かめて正しい答案に付け直しました。` : '',
      rejected ? `⚠ ${rejected}欄は、確認用の欄の読み取りが合わなかったため使いませんでした（Gemini が途中で欄を読み飛ばして番号がずれたか、別のPDFの古い答えの可能性があります）。${firstBad ? `最初に合わなかった確認用の欄：${firstBad.id}（正しくは ${firstBad.expected}、Gemini の答えは「${firstBad.got || '空欄'}」）。` : ''}① を押すと送り直します。` : '',
      unknown.length ? `対応表にない番号がありました（${unknown.slice(0, 5).join('・')}${unknown.length > 5 ? '…' : ''}）。古い答えを貼っていないか確かめてください。` : '',
    ].join(''))
    // すべての欄を読み終えたPDFは、もう使わないので、端末に残さない
    const done = touched.filter(p => missingItems(p, after).length === 0).map(p => p.id)
    cleanUp(done).then(note => { if (note) setMsg(m => m + note) })
  }

  /** 開発用：正答例の答えで作った、Gemini の答えの見本を読み込む（?dev のときだけ） */
  function devLoad() {
    const p = unfinished.find(x => missingItems(x, project.aiReadings).length === answerItems(x).length) ?? unfinished[0]
    if (!p) return
    const qs = new Map((template?.questions ?? []).map(q => [q.no, q]))
    const confs = ['h', 'h', 'h', 'm', 'l']
    // 最後の2欄は、答えが途中で切れたことにする
    loadText(p.items.slice(0, -2).map((it, i) => `${it.id}|${it.check ?? (i % 4 === 3 ? '呼吸' : qs.get(it.qno)?.answer ?? '')}|${confs[i % confs.length]}`).join('\n'))
  }

  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '―')

  return (
    <div className="aiscreen">
      {!template.blankDiff && (
        <section className="missed">
          {template.blankMatch !== undefined
            ? <><b>読み込んだ白紙の解答用紙と、正答例の線の位置が合いません（{Math.round(template.blankMatch * 100)}%）。</b>
              答案と同じ版の白紙の解答用紙のPDFを選び直してください。合うまでは、印刷の線や記号を消さずに AI に渡します。</>
            : <><b>白紙の解答用紙（答えを書いていないもの）が入っていません。</b>
              白紙の解答用紙のPDFを選ぶと、白紙と比べて、印刷の線・小問の記号（①、A など）・単位を消し、生徒が書いた字だけを AI に渡します。
              印刷の字を答えと読む誤りや、最初の字の読み落としが減ります。解答欄をはみ出して書いた字も入れます（配点などの設定はそのままです）。</>}
          <label className="filepick">白紙の解答用紙PDF <input type="file" accept="application/pdf" onChange={async e => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            try {
              const r = await loadBlankSheet(f, template)
              dispatch({ type: 'setTemplate', template: r.template })
              setMsg(r.message)
            } catch (err) {
              setMsg(`白紙の解答用紙を読めませんでした：${(err as Error).message}`)
            }
          }} /></label>
        </section>
      )}
      {api ? (
        <section className="ainote">
          <b>使う前に</b>：Claude API を使います（初期設定で選んだ方法）。教育委員会・学校の許可を得たうえで使ってください。
          Claude に送るのは、名前・組・番・問題番号のない解答欄の切り抜きだけで、1枚ずつ送ります（組・番・氏名・点数の欄と重なる所は、送る前に白く消します）。どれが誰の答案かは、この端末でしか分かりません。
          何も書かれていない欄は送らず、無答として扱います。費用は、APIキーの持ち主に請求されます。
        </section>
      ) : (
      <section className="ainote">
        <b>使う前に</b>：学校のアカウントでログインした Gemini（入力欄に盾のマークが出ているもの）だけを使ってください。個人のアカウントには入れないでください。
        Gemini に渡すのは、名前・組・番・問題番号のない解答欄の切り抜きと通し番号だけです。どれが誰の答案かは、この端末の対応表でしか分かりません。
        何も書かれていない欄は送らず、無答として扱います。
      </section>
      )}

      {!knowsNameField(template) && (
        <section className="missed">
          <b>氏名の欄の位置が分かっていません。</b>
          AI に送る切り抜きに名前が写り込んでも、白く消せません（解答欄が氏名の欄から離れていれば、写り込むことはありません）。
          「① 正答例」の画面で、氏名の欄を描いておくと、重なる所を送る前に白く消します。
        </section>
      )}
      <section>
        <h3>1. 読み取る問題（種類が「用語」「説明」の問題と、記号を順不同で答える問題）</h3>
        {template && <KanaFill questions={template.questions} dispatch={dispatch} method={method} claudeModel={claudeModel} claudeLimitYen={claudeLimitYen} />}
        {termQs.length === 0 ? (
          <p className="hint-inline">用語の問題がありません。「正答例」の一覧で、語句で答える問題の種類を「用語」にしてください。</p>
        ) : (
          <table className="aitable">
            <thead>
              <tr><th></th><th>問</th><th>正答</th><th title="これと同じでも〇にする答え。「、」で区切る">別解（「、」で区切る）</th>
                <th title="入れておくと、ひらがな・カタカナで書いた答えも〇候補にします。空なら漢字で書いたものだけ〇候補">読み（ひらがなも〇にするとき）</th>
                <th title="正答が「数字＋単位」の問題で、単位を入れておくと、数字だけ合っていて単位のない答えを △候補（配点−1点）にします。空なら✕候補">単位（ないとき−1点）</th>
                <th>読み取り</th><th title="採点済みの答案で、AIの候補（〇／〇以外）と先生の採点が同じだった割合">AIと採点の一致</th></tr>
            </thead>
            <tbody>
              {perQ.map(({ q, read, blank, agree }) => (
                <tr key={q.no}>
                  <td><input type="checkbox" checked={chosen.has(q.no)} onChange={() => toggle(q.no)} /></td>
                  <td className="no">{q.no}</td>
                  <td>{q.answer}</td>
                  {q.kind === 'explain' ? <td colSpan={3} className="hint-inline">説明（採点基準は 3. で作ります）</td>
                    : isMulti(q) ? <td colSpan={3} className="hint-inline">記号・順不同（{q.multiScoring === 'partial' ? '部分点' : '完答'}）</td> : <>
                  <td><input value={(q.term?.alts ?? []).join('、')} placeholder="例：光合成作用"
                    onChange={e => update(q.no, { term: { kana: '', ...q.term, alts: e.target.value.split(/[、,，]/) } })} /></td>
                  <td><input value={q.term?.kana ?? ''} placeholder="例：こうごうせい"
                    onChange={e => update(q.no, { term: { alts: [], ...q.term, kana: e.target.value } })} /></td>
                  <td>{(() => {
                    const g = guessUnit(q.answer)
                    if (!g && !q.term?.unit) return <span className="hint-inline">—</span>
                    return <>
                      <input className="unit-input" value={q.term?.unit ?? ''} placeholder={g ? `例：${g}` : ''}
                        onChange={e => update(q.no, { term: { alts: [], kana: '', ...q.term, unit: e.target.value } })} />
                      {g && !q.term?.unit && <button className="small" onClick={() => update(q.no, { term: { alts: [], kana: '', ...q.term, unit: g } })}>「{g}」にする</button>}
                    </>
                  })()}</td>
                  </>}
                  <td>{read + blank}/{ids.length}{blank ? <small>（無答{blank}）</small> : null}</td>
                  <td>{agree.total ? <>{pct(agree.agree, agree.total)}<small>（{agree.agree}/{agree.total}）</small></> : '―'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h3>2. {who} で読み取る</h3>
        <p className="remain">
          {!blanks ? '準備中…' : api ? (apiTodo.length ? <>残り <b>{apiTodo.length}</b>欄<small className="remainby">（{byQuestion(apiTodo)}。何も書かれていない欄は送りません）</small></> : <b className="okmark">✔ 選んだ問題は、すべて読み取りました</b>) : remaining
            ? <>残り <b>{remaining}</b>欄{unfinished.length ? `（送り中のPDF ${unfinished.length}つ）` : ''}</>
            : <b className="okmark">✔ 選んだ問題は、すべて読み取りました</b>}
        </p>
        {missedBlank.length > 0 && (
          <p className="missed">
            ⚠ {who} が「何も書かれていない」と答えたのに、字が書いてある欄が <b>{missedBlank.length}欄</b> あります（読み落としの恐れ）。
            <button onClick={() => { dispatch({ type: 'removeAiReadings', keys: missedBlank }); setMsg(`${missedBlank.length}欄を、もう一度送る欄に加えました。${resendWord}`) }}>
              この{missedBlank.length}欄をもう一度送る
            </button>
            <button onClick={() => { dispatch({ type: 'confirmAiReadings', keys: missedBlank }); setMsg(`${missedBlank.length}欄は、確かめ済みにしました（この注意に出しません）`) }}
              title="採点画面で画像を確かめて、本当に何も書かれていなかった（赤ペンや罫線だった）ときに">確かめたので、このままにする</button>
          </p>
        )}
        {suspects.length > 0 && (
          <p className="missed">
            ⚠ 別の答案の読み取りが入った恐れのある欄が <b>{suspects.length}欄</b> あります（白紙の欄に文章を読んだ、長い答えを数文字に読んだ、別の問題の正答と同じなど。{api ? '読み違いの恐れ' : 'Gemini が番号を取り違えて、別の答案の読み取りが入った恐れ'}）。
            <button onClick={() => { dispatch({ type: 'removeAiReadings', keys: suspects }); setMsg(`${suspects.length}欄の読み取りと評価を消しました。何も書かれていない欄は無答になります。字のある欄は${resendWord}`) }}>
              この{suspects.length}欄の読み取りを消して、送り直す
            </button>
            <button onClick={() => { dispatch({ type: 'confirmAiReadings', keys: suspects }); setMsg(`${suspects.length}欄は、確かめ済みにしました（疑わしい読み取りとして扱いません）`) }}
              title="送り直しても同じ読み取りだった、または採点画面で画像を確かめて読み取りが正しかったときに">確かめたので、このままにする</button>
          </p>
        )}
        {oldKeys.length > 0 && !api && (
          <p className="missed">
            ⚠ 古い方式の読み取り用PDF（確認用の欄が活字の英単語のもの・記録から消したもの）で読んだ欄が <b>{oldKeys.length}欄</b> あります。この方式では、Gemini が番号と画像を取り違えても見つけられませんでした。
            <button onClick={() => { if (!confirm(`${oldKeys.length}欄の読み取りと評価を消して、新しい方式で送り直しますか？（採点結果は消えません）`)) return; dispatch({ type: 'removeAiReadings', keys: oldKeys }); setMsg(`${oldKeys.length}欄の読み取りを消しました。① を押して送り直してください`) }}>
              この{oldKeys.length}欄を新しい方式で送り直す
            </button>
          </p>
        )}
        {api && symQs.length > 0 && (
          <label className="setting-inline" title="記号問題は、ふだんは端末の中で読み取ります。そのうち自信のない欄だけを Claude で読み直します（選択肢を知らせて読ませます）">
            <input type="checkbox" checked={sendSymbols} onChange={e => setSendSymbols(e.target.checked)} />
            記号問題で、端末の読み取りに自信のない欄も読み取る（{symReader.ready ? `${symTodo.length}欄` : '端末で読み取り中…'}）
          </label>
        )}
        {api && <ClaudeReadPanel items={apiTodo} template={template} model={claudeModel} apiKey={loadClaudeKey()} limitYen={claudeLimitYen} dispatch={dispatch} />}
        {!api && <>
        <div className="row workfolder">
          {!workFolderSupported()
            ? <small>読み取り用PDFは、ダウンロードフォルダに保存します。読み終わったら、ダウンロードフォルダから消してください（生徒の字が入っています）。</small>
            : folder
              ? <>
                <span>読み取り用PDFの保存先：作業用フォルダ「<b>{folder.name}</b>」（読み終わったPDFは、ココデマルが消します）</span>
                <button onClick={async () => { const d = await pickWorkFolder(); if (d) setFolder(d) }}>変える</button>
                <button onClick={async () => { await forgetWorkFolder(); setFolder(null) }}>使わない</button>
              </>
              : <>
                <span>読み取り用PDFの保存先：ダウンロードフォルダ</span>
                <button onClick={async () => { const d = await pickWorkFolder(); if (d) setFolder(d) }}>作業用フォルダを選ぶ</button>
                <small>選ぶと、そのフォルダに保存し、読み終わったPDFをココデマルが消します（ダウンロードフォルダに生徒の字をためません）。ココデマル専用の空のフォルダを選んでください</small>
              </>}
        </div>
        <div className="aiflow">
          <div className="step">
            <button className="primary big" disabled={!remaining || !!busy} onClick={prepare}>
              ① まとめて準備{remaining ? `（${remaining}欄・PDF ${fileCount}つ）` : ''}
            </button>
            <small>指示文をコピーし、読み取り用PDFをすべて保存します</small>
          </div>
          <div className="step hand">
            <span>Gemini で（PDFごとに1つのタブ）</span>
            <small>下の表の「Gemini を開く」→ PDFをドラッグ → 貼り付け（Ctrl+V）→ 送信。ほかのPDFも、別のタブで同時に。答えの途中に「--- 50/300 ---」のような進み具合が出ます。「--- おわり ---」が出たら、答えの下のコピーのボタン</small>
          </div>
          <div className="step">
            <button className="primary big" disabled={!unfinished.length || !!busy} onClick={loadFromClipboard}>② 答えを読み込む</button>
            <small>コピーした答えを読み込みます。タブごとに、順番はばらばらでかまいません</small>
          </div>
        </div>
        <div className="row">
          <BusyStatus text={busy} />
          {unfinished.length > 0 && <button onClick={copyAgain}>指示文をもう一度コピー</button>}
          {unfinished.length > 0 && DEV_TOOLS && <button onClick={devLoad}>（開発用）見本の答えで読み込む</button>}
        </div>
        {unfinished.length > 0 && (
          <table className="aitable worklist">
            <thead><tr><th>PDF</th><th>欄の数</th><th>読み取り</th><th></th></tr></thead>
            <tbody>
              {unfinished.map(p => {
                const left = missingItems(p, project.aiReadings).length
                return (
                  <tr key={p.id}>
                    <td className="no">読み取り用_{p.id}.pdf</td>
                    <td>{answerItems(p).length}</td>
                    <td>
                      {left === answerItems(p).length ? '答え待ち' : `${answerItems(p).length - left}/${answerItems(p).length}（${left}欄抜け）`}
                      {badByPack[p.id] && (
                        <div className="checkbad" title="確認用の欄（正答例の画像）の読み取りが合わなかったので、その前後の区間の読み取りは使っていません。Gemini が番号と画像を取り違えた恐れがあります">
                          ⚠ 確認用の欄 {badByPack[p.id].id} が合わない（正しくは「{badByPack[p.id].expected}」、Gemini は「{badByPack[p.id].got || '空欄'}」）→ {badByPack[p.id].rejected}欄を使わず
                        </div>
                      )}
                    </td>
                    <td>
                      <button className={opened.has(p.id) ? '' : 'primary'} onClick={() => openGemini(p.id)}>{opened.has(p.id) ? '✔ 開いた（もう一度開く）' : 'Gemini を開く'}</button>
                      <button onClick={async () => { const toFolder = await canUseFolder(); await savePack(p.id, await buildPackPdf(p, template), toFolder) }}>PDFをもう一度保存</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {msg && <p className="packmsg">{msg}</p>}
        {paste !== null && (
          <div className="pastebox">
            <textarea rows={4} value={paste} onChange={e => setPaste(e.target.value)} placeholder="Gemini の答えをここに貼り付ける" />
            <button className="primary" disabled={!paste.trim()} onClick={() => loadText(paste)}>読み込む</button>
          </div>
        )}
        <details className="aiopts">
          <summary>細かい設定・読み取り用PDFの記録</summary>
          <p>
            1つのPDFに入れる欄の数（上限）
            <input type="number" className="points" min={20} max={1000} step={10} value={batch} onChange={e => setBatch(Number(e.target.value) || 150)} />
            欄。Gemini の答えが途中で切れることが多いときは小さくしてください（PDFの数が増えるだけで、同時に送れば時間はほとんど変わりません）。
          </p>
          {packs.length > 0 && (
            <table className="aitable">
              <tbody>
                {packs.map(p => {
                  const left = missingItems(p, project.aiReadings).length
                  return (
                    <tr key={p.id}>
                      <td className="no">{p.id}</td>
                      <td>{answerItems(p).length}欄・読み取り済み {answerItems(p).length - left}</td>
                      <td>{!left ? '✔ 完了' : p.retired ? '抜けた欄は別のPDFで送り直し' : '送り中'}</td>
                      <td>
                        <button onClick={() => { if (confirm(`読み取り用PDF ${p.id} の対応表を消しますか？（読み込み済みの結果は残ります）`)) dispatch({ type: 'removeAiPack', id: p.id }) }}>消す</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </details>
        </>}
      </section>

      <ExplainPanel project={project} dispatch={dispatch} openQNo={rubricQNo} onBack={rubricQNo != null ? onGrade : undefined}
        ask={api ? async (prompt: string) => { checkBudget(claudeLimitYen); return (await askText(makeClient(loadClaudeKey()), claudeModel, prompt)).text } : undefined}
        claude={api && claudeModel ? { model: claudeModel, limitYen: claudeLimitYen ?? 0 } : undefined} />

      <section>
        <h3>4. 精度と改善（採点済みの答案で、AIの候補と先生の採点を比べて直す）</h3>
        <ImprovePanel project={project} dispatch={dispatch} perQ={perQ} total={total} onShowIds={onShowIds} api={api}
          readCount={termQs.reduce((n, q) => n + ids.filter(id => project.aiReadings?.[aiKey(id, q.no)]?.text.trim()).length, 0)}
          suspectCount={termQs.reduce((n, q) => n + suspectKeys(project.aiReadings, q, template?.questions ?? [], ids, amounts, project.aiConfirmed).size, 0)} />
        <div className="row">
          <button className="primary" onClick={onGrade}>採点へ進む</button>
          <button onClick={async () => {
            if (!confirm('AIの読み取り結果と、読み取り用PDFの対応表をすべて消しますか？（採点結果は消えません）')) return
            dispatch({ type: 'clearAi' })
            setMsg(folder && await canUseFolder() ? (await removeFromWorkFolder(folder) ? '作業用フォルダの読み取り用PDFも消しました。' : '') : '')
          }}>
            読み取り結果をすべて消す
          </button>
        </div>
      </section>
    </div>
  )
}

function download(bytes: Uint8Array, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
