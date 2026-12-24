// 問題別の採点画面。F=〇、D=✕、数字=部分点、←→で移動、クリックで複数選択、Enterで次の問題
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  applyChanges, getMark, markFromScore, markLabel, type HistoryEntry, type Mark, type Marks,
} from '../core/grading'
import { readingKey, studentLabel, type Action, type Project, type Sheet } from '../state/project'
import { imageKey, imageUrl } from '../store/images'
import { oddFirst, similarOrder, type InkFeature } from '../core/similarity'
import { loadFeatures } from '../scan/inkFeatures'
import { testKeyOf, type LibraryComment } from '../core/annotations'
import { ExplainNote } from './AiNotes'
import { commentNote, hitsSummary, judgeExplain } from '../core/explain'
import { capLevel } from '../core/diagnose'
import { applyLearning } from '../core/learn'
import { useLearning } from './useLearning'
import RubricBar from './RubricBar'
import { judgeTerm, trustExactMid } from '../core/term'
import AnnotationLayer from './AnnotationLayer'
import CommentLibraryPanel from './CommentLibraryPanel'
import NoteToolbar from './NoteToolbar'
import { useNoteTools } from './useNoteTools'
import RecropBanner from './RecropBanner'
import NameMasks from './NameMasks'
import { answerFrameStyle, cropRegion, keyCropStyle, sortByStudent, wideCropStyle, wideRegion, type WideLevel } from './shared'
import { isReadable, useSymbolReader, type SymbolReading } from './useSymbolReader'
import { groupByReading, type GroupTone, type TermJudgement } from '../core/term'
import { hasAiReading, judgeMultiReading, judgeQuestion, markSuspect, suspectKeys, useInkAmounts, useInkBlanks } from './useTermJudge'
import { useMultiReader } from './useMultiReader'
import { isMulti, judgeSymbols } from '../core/multi'
import type { ConfidentMode } from '../state/settings'

const SCALE = 150 / 72
const RESULT_ORDER = { none: 0, wrong: 1, partial: 2, correct: 3 } as const

/** blank：無答を確かめる（ココデマルが無答と判定した答案 → ほかの誤答 → 正答の順。保存しない） */
type SortMode = 'student' | 'similar' | 'blank'
const SORT_KEY = 'saiten.sortMode'
function loadSortMode(): SortMode {
  // はじめは「似ている答案をまとめる」（〇候補・✕候補がひとかたまりに並ぶ）。先生が「出席番号順」を選んだら、それを覚える
  try { return localStorage.getItem(SORT_KEY) === 'student' ? 'student' : 'similar' } catch { return 'similar' }
}
/** グループの表示方法：見出しで区切る／色の帯 */
type GroupView = 'header' | 'color'
const VIEW_KEY = 'saiten.groupView'
function loadGroupView(): GroupView {
  try { return localStorage.getItem(VIEW_KEY) === 'color' ? 'color' : 'header' } catch { return 'header' }
}

const COMPACT_KEY = 'saiten.compact'
/** 答案の大きさ（答案1枚の幅の倍率）。ブラウザの拡大（Ctrl＋＋）では、並ぶ数が減るだけで答案は大きくならないので、ここで大きくする */
const ZOOM_KEY = 'saiten.zoom'
/** 無答の確認のときの答案の大きさ（何も書いていないかは一目で分かるので、小さくして多く並べる） */
const BLANK_ZOOM = 0.5
/** 大問の前置きと問題文の全文を、上の段の下に開いておくか */
const QPANEL_KEY = 'saiten.qpanel'
const ZOOMS = [{ v: 1, label: 'ふつう' }, { v: 1.5, label: '大きく' }, { v: 2, label: 'もっと大きく' }, { v: 4, label: '1列（いちばん大きく）' }] as const
const loadZoom = () => { try { const v = Number(localStorage.getItem(ZOOM_KEY)); return ZOOMS.some(z => z.v === v) ? v : 1 } catch { return 1 } }

/** まとめ方の細かさ：似ているとみなす距離（小さいほど細かく分かれる） */
const THRESHOLD_KEY = 'saiten.threshold'
const TH_MIN = 0.1, TH_MAX = 1.0
function loadThreshold(): number {
  try {
    const v = Number(localStorage.getItem(THRESHOLD_KEY))
    return v >= TH_MIN && v <= TH_MAX ? v : 0.45
  } catch { return 0.45 }
}

interface Grouping {
  order: string[]
  group: Map<string, number>
  /** 何も書かれていない答案のグループ番号（なければ -1） */
  blank: number
  count: number
  /** グループの名前（AI の読み取りでまとめたとき。なければ G1, G2, …） */
  names?: Map<number, string>
  tones?: Map<number, GroupTone>
  /** グループの中で、ほかと字の形が特に似ていない答案（黄色の枠を付ける） */
  odd?: Set<string>
}

/** 「外した」答案をそれぞれ単独のグループにして、元のグループの直後に置く */
function applyDetach(order: string[], group: Map<string, number>, detached: Set<string>, next: number): string[] {
  for (const id of order.filter(x => detached.has(x))) {
    const g = group.get(id)!
    order = order.filter(x => x !== id)
    const lastOfGroup = order.reduce((at, x, k) => (group.get(x) === g ? k : at), -1)
    order.splice(lastOfGroup + 1, 0, id)
    group.set(id, next++)
  }
  return order
}

/** AI の読み取りが同じ答案をまとめる（自信のある順） */
function makeTermGrouping(ids: string[], judge: Map<string, TermJudgement>, detached: Set<string>, moved?: Set<string>, featureOf?: (id: string) => InkFeature | undefined): Grouping {
  const groups = groupByReading(moved?.size ? ids.filter(id => !moved.has(id)) : ids, id => judge.get(id))
  if (moved?.size) {
    // 〇候補から外した答案は、✕候補のいちばん前に1つのグループとして置く
    const at = groups.findIndex(g => g.tone !== 'ok')
    groups.splice(at < 0 ? groups.length : at, 0, { name: '〇候補から外した', tone: 'ng', ids: ids.filter(id => moved.has(id)) })
  }
  // グループの中は、ほかと似ていない順（怪しいものを先頭に）
  const odd = new Set<string>()
  if (featureOf) {
    for (const g of groups) {
      const r = oddFirst(g.ids, featureOf)
      g.ids = r.order
      r.odd.forEach(id => odd.add(id))
    }
  }
  const group = new Map<string, number>()
  const names = new Map<number, string>(), tones = new Map<number, GroupTone>()
  groups.forEach((g, k) => { g.ids.forEach(id => group.set(id, k)); names.set(k, g.name); tones.set(k, g.tone) })
  const order = applyDetach(groups.flatMap(g => g.ids), group, detached, groups.length)
  for (const g of group.values()) if (g >= groups.length) names.set(g, '外した')
  return { order, group, blank: groups.findIndex(g => g.tone === 'blank'), count: new Set(group.values()).size, names, tones, odd }
}

/** 似ている順の並びとグループを作る。「外した」答案はそれぞれ単独のグループにして、元のグループの直後に置く */
function makeGrouping(ids: string[], features: InkFeature[], threshold: number, detached: Set<string>): Grouping {
  const res = similarOrder(features, threshold)
  const group = new Map(ids.map((id, i) => [id, res.group[i]]))
  const hasBlank = features.some(f => f.blank)
  const blank = hasBlank ? Math.max(...res.group) : -1
  const order = applyDetach(res.order.map(i => ids[i]), group, detached, Math.max(-1, ...res.group) + 1)
  return { order, group, blank, count: new Set(group.values()).size }
}

interface Props {
  project: Project
  undoStack: HistoryEntry[]
  redoStack: HistoryEntry[]
  dispatch: Dispatch<Action>
  /** コメント集（テストをまたいで使う） */
  library: LibraryComment[]
  onLibraryChange: (lib: LibraryComment[]) => void
  /** Gemini の AI 読み取りを使う（初期設定で有効にした人だけ） */
  aiEnabled: boolean
  /** 読み取りの自信が高い答案の扱い（まとめて選ぶ／自動で採点／自動で採点して隠す／何もしない） */
  confidentMode: ConfidentMode
  /** 開いたときに選んでおく答案（AI読み取りの画面の「食い違いを見る」から来たとき） */
  initialSelect?: { qno: number; ids: string[] } | null
  /** 採点基準を直す画面へ（AI読み取りの画面の、その問題の採点基準） */
  onEditRubric?: (qno: number) => void
  /** 説明問題の答案の下で、要素は ✓1 ✗2 の印だけにする */
  explainBrief?: boolean
  /** 実名を隠す（答案に写った組・番・氏名の欄を白く覆う） */
  hideNames?: boolean
  /** 答案全体を、生徒別の画面で開く（qno：その問題から開く） */
  onOpenSheet?: (sheetId: string, qno?: number) => void
  /** 前に見ていた問題（生徒別の画面から戻ったとき、続きを表示する） */
  qNo?: number | null
  onQNoChange?: (qno: number) => void
}

/** 記号の読み取りを、用語の問題と同じ形の「採点の候補」にする（同じ並べ方・同じ自動採点を使うため） */
function symbolJudge(readings: Map<string, SymbolReading>, answer: string): Map<string, TermJudgement> {
  const out = new Map<string, TermJudgement>()
  for (const [id, r] of readings) {
    out.set(id, { suggest: r.label === answer ? 'correct' : 'wrong', level: r.level, text: r.label, note: r.fixed ? '先生が直した読み取り' : r.ai ? 'Claude の読み取り（端末の読み取りに自信がなかった欄）' : undefined })
  }
  return out
}

export default function GradingScreen({ project, aiEnabled, confidentMode, explainBrief, hideNames, initialSelect, onEditRubric, onOpenSheet, qNo, onQNoChange, undoStack, redoStack, dispatch, library, onLibraryChange }: Props) {
  const { template, sheets, students, marks } = project
  const autoGradeOnOpen = confidentMode === 'auto' || confidentMode === 'skip'
  const skipConfident = confidentMode === 'skip'
  // 自信の学習（先生の採点から、正答とぴったり同じ読み取りの自信を上げ下げする）
  const learning = useLearning(project)
  const questions = useMemo(() => template?.questions ?? [], [template])
  const [qIndex, setQIndex] = useState(() => Math.max(0, questions.findIndex(x => x.no === qNo)))
  const q = questions[qIndex]
  // 見ている問題をアプリに伝える（生徒別の画面へ行って戻っても、続きを表示するため）
  useEffect(() => { if (q) onQNoChange?.(q.no) }, [q, onQNoChange])
  const studentById = useMemo(() => new Map(students.map(s => [s.id, s])), [students])

  // 名簿順（組・番）に並べる。未割り当ての答案は最後
  const defaultOrder = useMemo(() => sortByStudent(sheets, studentById).map(s => s.id), [sheets, studentById])
  const [order, setOrder] = useState<string[]>(defaultOrder)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const digitBuf = useRef<{ text: string; timer?: number }>({ text: '' })
  /** 問題を切り替えたときに合わせる答案（アンドゥで別の問題へ戻るときなど） */
  const pendingFocus = useRef<string | null>(null)
  /** 並び順：出席番号順／似ている順 */
  const [sortMode, setSortMode] = useState<SortMode>(loadSortMode)
  const [threshold, setThreshold] = useState(loadThreshold)
  const [groupView, setGroupView] = useState<GroupView>(loadGroupView)
  /** 字の部分だけを小さく表示する（1画面に多く並べる） */
  const [compact, setCompact] = useState(() => { try { return localStorage.getItem(COMPACT_KEY) === '1' } catch { return false } })
  const [zoom, setZoom] = useState(loadZoom)
  // 無答の確認：ココデマルが「何も書いていない」と判定した答案（端末の中で、字の量から調べる）
  const blankQnos = useMemo(() => (sortMode === 'blank' && q ? [q.no] : []), [sortMode, q])
  const blankInk = useInkBlanks(project, blankQnos)
  /** 無答の確認の並び：無答と判定・無答にした答案 → ほかの誤答 → 正答・部分点・未採点（それぞれ出席番号順） */
  const blankOrder = useMemo(() => {
    // 判定が済むまでは待つ（前の問題・前の並び順のときの、空の結果を使わないように）
    if (sortMode !== 'blank' || !q || !blankInk || !defaultOrder.some(id => blankInk.has(readingKey(id, q.no)))) return null
    const rank = (id: string) => { const m = getMark(marks, id, q.no); return blankInk.get(readingKey(id, q.no)) === true || m?.blank ? 0 : m?.result === 'wrong' ? 1 : 2 }
    return [...defaultOrder].sort((a, b) => rank(a) - rank(b))
    // 採点を変えるたびに並びが動くと選びにくいので、並びは問題を開いたときに決める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortMode, q, blankInk, defaultOrder])
  const blankPre = useRef<number | null>(null)
  /** 字だけ表示（無答の確認では使わない。何も書いていない欄が分かりにくいため） */
  const showCompact = compact && sortMode !== 'blank'
  const [qPanel, setQPanel] = useState(() => { try { return localStorage.getItem(QPANEL_KEY) === '1' } catch { return false } })
  const toggleQPanel = () => setQPanel(v => { try { localStorage.setItem(QPANEL_KEY, v ? '0' : '1') } catch { /* 保存できなくても動作は続ける */ } return !v })
  const changeZoom = (v: number) => { setZoom(v); try { localStorage.setItem(ZOOM_KEY, String(v)) } catch { /* 保存できなくても動作は続ける */ } }
  /** 右クリックで広く表示した答案（答案ID → 広さの段）。欄外に書く生徒は少ないので、1枚ずつ広げる。
   * 問題を切り替えたら、すべて元の大きさに戻す */
  const [wideCells, setWideCells] = useState<Map<string, WideLevel>>(new Map())
  useEffect(() => { setWideCells(new Map()) }, [qIndex])
  const setWideLevel = (id: string, level: WideLevel | 0) => setWideCells(m => { const n = new Map(m); if (level) n.set(id, level); else n.delete(id); return n })
  /** コメント集を開いているか（コメントの道具のときだけ。答案の上に重ねて出す） */
  const [libOpen, setLibOpen] = useState(false)
  /** 右クリックのメニュー（画面上の位置と、答案） */
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true) }
  }, [ctxMenu])
  function changeCompact(v: boolean) {
    setCompact(v)
    try { localStorage.setItem(COMPACT_KEY, v ? '1' : '0') } catch { /* 保存できなくても動作は続ける */ }
  }
  /** 今の問題の、答案ごとの字の形の特徴（問題ごとに1回だけ計算する） */
  const [feats, setFeats] = useState<{ qno: number; ids: string[]; features: InkFeature[] } | null>(null)
  /** 問題ごとに、グループから外した答案 */
  const [detached, setDetached] = useState<Record<number, string[]>>({})
  /** まとめて選んだ状態で表示するとき：今選んでいる自信ありの答案（ok＝〇候補、ng＝✕候補） */
  const [pick, setPick] = useState<{ qno: number; phase: PickPhase; ids: Set<string> } | null>(null)
  /** 〇候補の確認で外した答案（✕候補に回す） */
  const [moved, setMoved] = useState<{ qno: number; ids: Set<string> } | null>(null)
  /** 自動で採点して画面に出さない答案（自信のある〇✕を確認しないとき） */
  const [hidden, setHidden] = useState<{ qno: number; ids: Set<string> } | null>(null)
  /** 隠した答案も表示する */
  const [showHidden, setShowHidden] = useState(false)
  /** 次に並びが決まったとき、カーソルを最初の未採点の答案へ移すか（問題を切り替えたとき） */
  const resetFocus = useRef(true)

  const showToast = useCallback((text: string) => setToast({ text, id: Date.now() }), [])
  // 記号問題の読み取り
  const reader = useSymbolReader(project, { ai: aiEnabled })
  const readable = !!q && isReadable(q)
  const { readQuestion } = reader
  const qReadings = useMemo(() => (q && readable ? readQuestion(q) : new Map<string, SymbolReading>()), [q, readable, readQuestion])
  /** 読み取りを直すメニューを開いている答案 */
  const [readMenu, setReadMenu] = useState<string | null>(null)
  /** まとめて選ぶ処理を済ませた問題（問題を切り替えたら、もう一度行う） */
  const pickedFor = useRef<number | null>(null)
  /** 採点済みでも選択に残す答案（AI読み取りの画面の「食い違いを見る」から来たとき。見直すため） */
  const reviewKeep = useRef<Set<string>>(new Set())
  /** 「この問題の採点をやり直す」で増やす（まとめて選ぶ流れ・開いたときの自動採点を、もう一度行うため） */
  const [redoCount, setRedoCount] = useState(0)
  useEffect(() => { setReadMenu(null); setShowHidden(false); pickedFor.current = null; reviewKeep.current = new Set() }, [qIndex])
  // AI読み取りの画面の「食い違いを見る」から来たとき：その答案を選んでおく（まとめて選ぶ流れは行わない）
  const selectUsed = useRef<object | null>(null)
  useEffect(() => {
    if (!q || !initialSelect || initialSelect.qno !== q.no) return
    // （開発版では、問題を開いたときの処理が2回行われて消えるので、毎回入れ直す）
    pickedFor.current = q.no
    const ids = initialSelect.ids
    reviewKeep.current = new Set(ids)
    pendingFocus.current = ids[0] ?? null
    if (selectUsed.current === initialSelect) return
    selectUsed.current = initialSelect
    // 問題を開いたときの「選択を解除する」処理の後で選ぶ
    setTimeout(() => { setSelected(new Set(ids)); setFocusId(ids[0] ?? null) }, 0)
    showToast(`AIの候補と採点が食い違っている${initialSelect.ids.length}人を選びました。採点が正しければそのまま、違えば F／D で直してください`)
    setTimeout(() => scrollToGroup(gridRef.current, initialSelect.ids), 300)
    // 問題を開いたときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, initialSelect])
  // 答案への書き込み（問題別では、その問題の解答欄の中だけに置ける）
  const testKey = useMemo(() => (template ? testKeyOf(template) : ''), [template])
  const labelOf = useCallback((id: string) => studentLabel(studentById.get(sheets.find(s => s.id === id)?.studentId ?? '')), [studentById, sheets])
  const nt = useNoteTools({ project, dispatch, library, onLibraryChange, testKey, labelOf })
  const { setSelected: setSelectedNote } = nt
  useEffect(() => { setSelectedNote(null) }, [qIndex, setSelectedNote])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2500)
    return () => clearTimeout(t)
  }, [toast])

  // 理科用語の問題：AI（Gemini）の読み取りから作った採点の候補
  const isTerm = aiEnabled && q?.kind === 'term'
  /** 説明問題（Gemini の評価を使う） */
  const isExplainQ = aiEnabled && q?.kind === 'explain'
  const termQnos = useMemo(() => (q && (isTerm || isExplainQ) ? [q.no] : []), [q, isTerm, isExplainQ])
  const inkBlanks = useInkBlanks(project, termQnos)
  const inkAmounts = useInkAmounts(project, termQnos)
  /** 読み取りがあるのに、書かれている量が見合わない答案（別の答案の読み取りが入った恐れ） */
  const suspect = useMemo(() => (q ? suspectKeys(project.aiReadings, q, questions, defaultOrder, inkAmounts, project.aiConfirmed) : new Set<string>()), [q, questions, project.aiReadings, defaultOrder, inkAmounts, project.aiConfirmed])
  const termJudge = useMemo(() => {
    if (!q || !isTerm) return new Map<string, TermJudgement>()
    const out = judgeQuestion(project.aiReadings, q, defaultOrder, inkBlanks)
    for (const [id, j] of out) if (suspect.has(readingKey(id, q.no))) out.set(id, markSuspect(j))
    return out
  }, [q, isTerm, project.aiReadings, defaultOrder, inkBlanks, suspect])
  /** AI の読み取りでまとめる（読み取り結果があり、字の有無の確認が済んだとき） */
  const hasAi = !!q && isTerm && hasAiReading(project.aiReadings, q.no, defaultOrder)
  const aiGrouping = hasAi && !!inkBlanks

  // 記号問題：問題を開いたときの読み取りで並べる（採点するたびに見本が増えて読み取りが変わるが、並びは動かさない）
  const [symFrozen, setSymFrozen] = useState<{ qno: number; judge: Map<string, TermJudgement> } | null>(null)
  useEffect(() => {
    if (!q || !readable || !reader.ready || symFrozen?.qno === q.no) return
    setSymFrozen({ qno: q.no, judge: symbolJudge(qReadings, q.answer) })
  }, [q, readable, reader.ready, qReadings, symFrozen])
  /** 読み取り（記号は端末の1文字AI、用語は Gemini）から作った採点の候補。読み取りがなければ null */
  // 記号を順不同で複数答える問題：Gemini の読み取りがあればそれを、なければ端末の1文字AIで1文字ずつ読んだもの
  const multi = !!q && isMulti(q)
  const multiLocal = useMultiReader(project, multi ? q : null)
  const multiJudge = useMemo(() => {
    if (!q || !multi) return null
    const out = new Map<string, TermJudgement>()
    for (const id of defaultOrder) {
      const r = aiEnabled ? project.aiReadings?.[readingKey(id, q.no)] : undefined
      if (r) { out.set(id, judgeMultiReading(q, r)); continue }
      const m = multiLocal?.get(id)
      if (m) out.set(id, judgeSymbols(q, m.labels, m.level, m.note))
    }
    return out.size ? out : null
  }, [q, multi, multiLocal, aiEnabled, project.aiReadings, defaultOrder])
  /** 答案・問題 → 読み取り用PDFの番号（AI の印に出して、PDF や Gemini の答えと見比べられるようにする。後から作ったPDFを優先） */
  const packNo = useMemo(() => {
    const m = new Map<string, string>()
    for (const pk of project.aiPacks ?? []) for (const it of pk.items) if (!it.check) m.set(readingKey(it.sheetId, it.qno), `読み取り用PDF ${pk.id} の ${it.id}番`)
    return m
  }, [project.aiPacks])
  // 説明問題：評価から採点の候補（書き起こしが空なら、無答の候補）
  const explainJudge = useMemo(() => {
    if (!q || !isExplainQ) return null
    const out = new Map<string, TermJudgement>()
    for (const id of defaultOrder) {
      const key = readingKey(id, q.no)
      const e = project.aiEvals?.[key]
      const r = project.aiReadings?.[key]
      if (e) out.set(id, suspect.has(key) ? markSuspect(judgeExplain(q, e)) : judgeExplain(q, e))
      else if (r && !r.text.trim()) out.set(id, judgeTerm(q, r, inkBlanks?.get(key)))
      else if (!r && inkBlanks?.get(key) === true) out.set(id, { suggest: 'wrong', level: 'high', text: '', note: '何も書かれていない（端末で判定）' })
    }
    return out.size && defaultOrder.some(id => project.aiEvals?.[readingKey(id, q.no)]) ? out : null
  }, [q, isExplainQ, project.aiEvals, project.aiReadings, defaultOrder, inkBlanks, suspect])
  const aiJudgeRaw = !q ? null : isExplainQ ? explainJudge : isTerm ? (aiGrouping ? termJudge : null) : multi ? multiJudge : (readable && symFrozen?.qno === q.no ? symFrozen.judge : null)
  // 自信ありを当てにしない問題（AI読み取りの画面の「精度と改善」で決める）は、自信ありを「少し迷う」に下げる
  // 用語の問題は、先生の採点から学んだ自信の上げ下げも当てはめる（当てにしない設定がいちばん強い）
  // 用語の問題は、正答とぴったり同じ読み取りを、AI の自信が「中」でも〇候補にする
  const aiJudge = useMemo(() => {
    const learn = isTerm && learning.decisions.size > 0
    if (!aiJudgeRaw || !q || (!q.aiDistrust && !learn && !isTerm)) return aiJudgeRaw
    return new Map([...aiJudgeRaw].map(([id, j]) => {
      let v = learn ? applyLearning(j, learning.decisions, learning.stats) : j
      if (isTerm) v = trustExactMid(v, q)
      return [id, q.aiDistrust ? capLevel(v) : v] as const
    }))
  }, [aiJudgeRaw, q, isTerm, learning.decisions, learning.stats])

  // 似ている順のグループ分け。つまみを動かすと、ここだけ計算し直す（特徴は計算済みなので一瞬）
  const grouping = useMemo<Grouping | null>(() => {
    if (sortMode !== 'similar' || !q) return null
    if (aiJudge) {
      const fmap = feats?.qno === q.no ? new Map(feats.ids.map((id, i) => [id, feats.features[i]])) : null
      return makeTermGrouping(defaultOrder, aiJudge, new Set(detached[q.no] ?? []), moved?.qno === q.no ? moved.ids : undefined, fmap ? id => fmap.get(id) : undefined)
    }
    if (!feats || feats.qno !== q.no) return null
    return makeGrouping(feats.ids, feats.features, threshold, new Set(detached[q.no] ?? []))
  }, [sortMode, feats, q, threshold, detached, aiJudge, defaultOrder, moved])
  /** グループの名前 */
  const groupLabel = useCallback((g: number) => grouping?.names?.get(g) ?? (g === grouping?.blank ? '無答' : `G${g + 1}`), [grouping])
  const groupOf = grouping
  /** 見出しで区切って表示するか（似ている順のときだけ） */
  const headerView = !!grouping && groupView === 'header'

  // 問題・並び順を切り替えたら、選択を解除する（答案のデータを読み込み直しただけのときは、選択を残す。
  // 開いた直後は読み込み直しが何回か起きるので、ここで消すと、まとめて選んだ〇候補まで消えてしまう）
  useEffect(() => {
    setSelected(new Set())
    resetFocus.current = true
  }, [qIndex, sortMode])

  // 似ている順なら特徴を計算する
  useEffect(() => {
    if (!q) return
    let cancelled = false
    // 字の形の特徴：似ている順のまとめ・グループの中の並べ方・字の部分だけの表示に使う
    if (sortMode === 'similar' || compact) {
      loadFeatures(defaultOrder, q.no)
        .then(features => { if (!cancelled) setFeats({ qno: q.no, ids: defaultOrder, features }) })
        .catch(() => { if (!cancelled) changeSortMode('student') })
    }
    return () => { cancelled = true }
    // 問題・並び順の設定を切り替えたときだけ実行する（採点のたびに計算し直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qIndex, defaultOrder, sortMode, project.croppedWith, compact])

  // 並び順を決める。問題を切り替えたときは最初の未採点の答案へ、つまみを動かしたときは今の位置のまま
  useEffect(() => {
    if (!q) return
    const all = sortMode === 'similar' ? grouping?.order : sortMode === 'blank' ? blankOrder : defaultOrder
    if (!all) return // 特徴の計算待ち
    const hid = skipConfident && !showHidden && hidden?.qno === q.no ? hidden.ids : null
    const ids = hid ? all.filter(id => !hid.has(id)) : all
    setOrder(ids)
    // グループ分けが変わったら、採点済みの答案は選択から外す
    setSelected(s => (s.size ? new Set([...s].filter(x => !getMark(marks, x, q.no) || reviewKeep.current.has(x))) : s))
    if (resetFocus.current) {
      resetFocus.current = false
      const first = pendingFocus.current ?? ids.find(id => !getMark(marks, id, q.no)) ?? ids[0] ?? null
      pendingFocus.current = null
      setFocusId(first)
    }
    // 無答の確認：問題ごとに1回、ココデマルが無答と判定した答案を選んだ状態にする（違うものはクリックで外し・足し、S で無答に）
    if (sortMode === 'blank' && blankOrder && blankInk && blankPre.current !== q.no) {
      blankPre.current = q.no
      setSelected(new Set(ids.filter(id => blankInk.get(readingKey(id, q.no)) === true)))
    }
    if (sortMode !== 'blank') blankPre.current = null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grouping, sortMode, defaultOrder, q, hidden, showHidden, skipConfident, blankOrder])

  function changeSortMode(mode: SortMode) {
    setSortMode(mode)
    // 無答の確認は、採点が済んだあとに一度だけ使うものなので、次に開いたときの並び順にはしない
    if (mode === 'blank') return
    try { localStorage.setItem(SORT_KEY, mode) } catch { /* 保存できなくても動作は続ける */ }
  }

  function changeGroupView(v: GroupView) {
    setGroupView(v)
    try { localStorage.setItem(VIEW_KEY, v) } catch { /* 保存できなくても動作は続ける */ }
  }

  function changeThreshold(v: number) {
    setThreshold(v)
    try { localStorage.setItem(THRESHOLD_KEY, String(v)) } catch { /* 保存できなくても動作は続ける */ }
  }

  /** 同じグループ（似ている答案）をまとめて選ぶ */
  const selectGroup = useCallback((id: string) => {
    const g = groupOf?.group.get(id)
    if (g === undefined) return
    const members = order.filter(x => groupOf!.group.get(x) === g)
    // 採点済みの答案は選ばない。全員採点済みのときだけ、採点し直せるように全員を選ぶ
    const ungraded = q ? members.filter(x => !getMark(marks, x, q.no)) : members
    const ids = ungraded.length ? ungraded : members
    // もう一度押したとき（すでにこのグループを選んでいるとき）は選択を解除する
    if (ids.length === selected.size && ids.every(x => selected.has(x))) {
      setSelected(new Set())
      showToast('グループの選択を解除しました')
      return
    }
    setSelected(new Set(ids))
    setFocusId(ids.includes(id) ? id : ids[0])
    showToast(ungraded.length
      ? `似ている答案のうち未採点の${ids.length}人を選択しました。違う答えはクリックで外してから F／D／数字`
      : `このグループは全員採点済みです。採点し直す場合は、このまま F／D／数字`)
    // 選んだ答案がまとめて見えるよう、グループの先頭（見出し）を正答例の帯のすぐ下までスクロールする
    // （カーソル移動のスクロールが済んだあとに行う）
    setScrollReq(ids)
  }, [groupOf, order, showToast, q, marks, selected])

  /** カーソルの答案をグループから外す（もう一度押すと戻す） */
  const toggleDetach = useCallback((id: string) => {
    if (!q || !groupOf) return
    const cur = detached[q.no] ?? []
    const out = cur.includes(id)
    setDetached({ ...detached, [q.no]: out ? cur.filter(x => x !== id) : [...cur, id] })
    setSelected(s => { const n = new Set(s); n.delete(id); return n })
    showToast(out ? 'グループに戻しました' : 'グループから外しました（もう一度 X で戻す）')
  }, [q, groupOf, detached, showToast])

  // 選んだ答案が見えるように動かす。答案の箱の高さは画像を読み込む前から決まっているので、画面に描く前に1回合わせれば足りる
  // （矢印キーで前の問題に戻ったときも、最後に採点した答案がすぐ見える。待たない）
  // 並びが組み直されたとき（似ている答案のまとめの計算が、問題を開いたあとで済んだときなど）も合わせ直す。
  // 見えている答案なら動かさない（block: 'nearest'）
  useLayoutEffect(() => {
    scrollFocused()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, qIndex, order])

  // まとめて選んだグループが見えるように動かす（〇を付けたあと、✕候補へ移ったときなど）。グループの組み直しが済んでから、画面に描く前に合わせる
  const [scrollReq, setScrollReq] = useState<string[] | null>(null)
  useLayoutEffect(() => {
    if (!scrollReq) return
    scrollToGroup(gridRef.current, scrollReq)
    setScrollReq(null)
  }, [scrollReq])

  function scrollFocused() {
    const grid = gridRef.current
    const cell = focusId ? grid?.querySelector(`[data-id="${focusId}"]`) : null
    if (!grid || !cell) return
    cell.scrollIntoView({ block: 'nearest' })
    // 上に固定した正答例（の帯）の下に隠れたら、その分だけ戻す。
    // グループの先頭の答案なら、見出し（〇／✕ 未採点を全員 のボタンがある行）まで見えるようにする
    const key = grid.querySelector('.keybar') ?? grid.querySelector('.answer.key')
    if (!key) return
    const head = cell.previousElementSibling?.classList.contains('ghead') ? cell.previousElementSibling : null
    const c = (head ?? cell).getBoundingClientRect(), k = key.getBoundingClientRect()
    const cr = cell.getBoundingClientRect()
    if (cr.left < k.right && cr.right > k.left && c.top < k.bottom) grid.scrollTop -= k.bottom - c.top + 8
  }

  const goQuestion = useCallback((i: number) => {
    if (i < 0 || i >= questions.length) return
    setQIndex(i)
  }, [questions.length])

  /** 記号問題を、読み取りの自信が「高」の未採点の答案だけ採点する（qs を渡すと、それらの問題をまとめて） */
  const autoGrade = useCallback((qs: typeof questions) => {
    const changes: HistoryEntry['changes'] = []
    let ok = 0, ng = 0, left = 0
    for (const x of qs) {
      const rs = x.no === q?.no ? qReadings : readQuestion(x)
      for (const s of sheets) {
        if (getMark(marks, s.id, x.no)) continue
        const r = rs.get(s.id)
        if (!r || r.level !== 'high') { left++; continue }
        const after: Mark = { result: r.label === x.answer ? 'correct' : 'wrong' }
        if (after.result === 'correct') ok++
        else ng++
        changes.push({ sheetId: s.id, qno: x.no, before: undefined, after })
      }
    }
    if (!changes.length) { showToast(left ? `自信の高い読み取りがありません。残り${left}人は手で採点してください` : '未採点の答案はありません'); return }
    const what = qs.length === 1 ? `問${qs[0].no}` : `記号問題${qs.length}問`
    const entry: HistoryEntry = { description: `${what}：自動採点（〇${ok}・✕${ng}）`, changes }
    dispatch({ type: 'grade', entry })
    if (q && qs.some(x => x.no === q.no)) {
      const next = applyChanges(marks, changes, 'forward')
      setSelected(new Set())
      setFocusId(order.find(id => !getMark(next, id, q.no)) ?? focusId)
    }
    showToast(`${entry.description}。${left ? `自信の低い${left}人は未採点のまま残しました` : 'すべて採点しました。念のため見直してください'}`)
  }, [q, qReadings, readQuestion, sheets, marks, dispatch, showToast, order, focusId])

  // 問題を開いたとき、読み取りの自信が高い未採点の答案を自動で採点する（問題ごとに1回だけ。取り消したあとにやり直さない）
  const autoDone = useRef(new Set<number>())
  const AUTO_LABEL = '自信の高い読み取りで自動採点'
  useEffect(() => {
    if (!autoGradeOnOpen || !q || !aiJudge || autoDone.current.has(q.no)) return
    autoDone.current.add(q.no)
    const changes: HistoryEntry['changes'] = []
    let ok = 0, ng = 0
    for (const id of defaultOrder) {
      const j = aiJudge.get(id)
      // 学習で自信を上げた答案は、自動では採点しない（先生がまとめて確かめて付ける。自動で付けると、その採点がまた学習に入ってしまう）
      if (!j || j.level !== 'high' || j.learned === 'up' || getMark(marks, id, q.no)) continue
      changes.push({ sheetId: id, qno: q.no, before: undefined, after: j.partial !== undefined ? { result: 'partial', score: j.partial } : { result: j.suggest } })
      if (j.suggest === 'correct') ok++
      else ng++
    }
    if (!changes.length) return
    const entry: HistoryEntry = { description: `問${q.no}：${AUTO_LABEL}（〇${ok}・✕${ng}）`, changes }
    dispatch({ type: 'grade', entry })
    const next = applyChanges(marks, changes, 'forward')
    const left = defaultOrder.filter(id => !getMark(next, id, q.no)).length
    if (skipConfident) {
      // 自動で採点した答案は画面に出さない。全員そうなら、確認せずに次の問題へ
      setHidden({ qno: q.no, ids: new Set(changes.map(c => c.sheetId)) })
      if (!left && qIndex + 1 < questions.length) {
        goQuestion(qIndex + 1)
        showToast(`${entry.description}。全員自信ありなので、問${questions[qIndex + 1].no}へ進みました（Ctrl+Z で取り消し）`)
        return
      }
      showToast(`${entry.description}。自信のない${left}人だけを表示しています（Ctrl+Z で取り消し）`)
      return
    }
    const ids = sortMode === 'similar' && grouping ? grouping.order : defaultOrder
    setFocusId(ids.find(id => !getMark(next, id, q.no)) ?? ids[0] ?? null)
    showToast(`${entry.description}。${left ? `残りの${left}人を確かめてください` : '念のため見直してください'}（Ctrl+Z で取り消し）`)
    // 問題を開いて、読み取りがそろったときだけ行う
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGradeOnOpen, q, aiJudge, redoCount])

  /** 自信ありの未採点の答案（〇候補・✕候補） */
  const confidentIds = useCallback((judge: Map<string, TermJudgement>, qno: number, m: Marks, suggest: 'correct' | 'wrong') =>
    // 部分点の候補は、まとめての〇／✕には入れない（数字キーで部分点を入れる）
    defaultOrder.filter(id => { const j = judge.get(id); return !!j && j.level === 'high' && j.suggest === suggest && j.partial === undefined && !getMark(m, id, qno) }), [defaultOrder])

  // まとめて選んだ状態で表示する：問題を開いて読み取りがそろったら、自信ありの〇候補を全員選ぶ（なければ✕候補）
  // 問題を開くたびに1回（別の問題から戻ってきたときも、まだ採点していない〇候補があれば選び直す）
  useEffect(() => {
    if (confidentMode !== 'select' || !q || !aiJudge || pickedFor.current === q.no) return
    pickedFor.current = q.no
    const ok = confidentIds(aiJudge, q.no, marks, 'correct')
    const ng = ok.length ? [] : confidentIds(aiJudge, q.no, marks, 'wrong')
    const ids = ok.length ? ok : ng
    if (!ids.length) return
    setPick({ qno: q.no, phase: ok.length ? 'ok' : 'ng', ids: new Set(ids) })
    setSelected(new Set(ids))
    setFocusId(ids[0])
    showToast(ok.length
      ? `自信ありの〇候補 ${ids.length}人を選びました。違うものはクリックで外して F（外したものは✕候補に回ります）`
      : `自信ありの✕候補 ${ids.length}人を選びました。違うものはクリックで外して D`)
    setScrollReq(ids)
    // 問題を開いて、読み取りがそろったときだけ行う
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confidentMode, q, aiJudge, redoCount])

  /** この問題の採点をすべて消して、最初からやり直す（Ctrl+Z で元に戻せる） */
  const redoQuestion = useCallback(() => {
    if (!q) return
    const changes = order.flatMap(id => { const before = getMark(marks, id, q.no); return before ? [{ sheetId: id, qno: q.no, before, after: undefined }] : [] })
    if (!changes.length) return
    if (!confirm(`問${q.no}の採点（${changes.length}人分）をすべて消して、最初からやり直しますか？（Ctrl+Z で元に戻せます）`)) return
    dispatch({ type: 'grade', entry: { description: `問${q.no}：採点をやり直す（${changes.length}人の採点を消す）`, changes } })
    setSelected(new Set())
    setPick(null)
    setMoved(null)
    setHidden(null)
    pickedFor.current = null
    autoDone.current.delete(q.no)
    setRedoCount(n => n + 1)
    setFocusId(order[0] ?? null)
    showToast(`問${q.no}の採点を消しました。最初から採点し直してください（Ctrl+Z で元に戻せます）`)
  }, [q, order, marks, dispatch, showToast])

  /** 理科用語の問題を、AI の自信が高い未採点の答案だけ採点する */
  const autoGradeTerm = useCallback(() => {
    if (!q) return
    const changes: HistoryEntry['changes'] = []
    let ok = 0, ng = 0, left = 0
    for (const id of order) {
      if (getMark(marks, id, q.no)) continue
      const j = aiJudge?.get(id)
      // 学習で自信を上げた答案は、画面で確かめてから付ける（自動採点の対象にしない）
      if (!j || j.level !== 'high' || j.learned === 'up') { left++; continue }
      const after: Mark = j.partial !== undefined ? { result: 'partial', score: j.partial } : { result: j.suggest }
      if (j.suggest === 'correct') ok++
      else ng++
      changes.push({ sheetId: id, qno: q.no, before: undefined, after })
    }
    if (!changes.length) { showToast(left ? `自信の高い読み取りがありません。残り${left}人は手で採点してください` : '未採点の答案はありません'); return }
    const entry: HistoryEntry = { description: `問${q.no}：AIの読み取りで自動採点（〇${ok}・✕${ng}）`, changes }
    dispatch({ type: 'grade', entry })
    const next = applyChanges(marks, changes, 'forward')
    setSelected(new Set())
    setFocusId(order.find(id => !getMark(next, id, q.no)) ?? focusId)
    showToast(`${entry.description}。${left ? `自信の低い${left}人は未採点のまま残しました` : 'すべて採点しました。念のため見直してください'}`)
  }, [q, order, marks, aiJudge, dispatch, showToast, focusId])

  /** 読み取りを直す。その字で採点もし直す（正答と同じなら〇、違えば✕） */
  const fixReading = useCallback((id: string, label: string) => {
    if (!q) return
    setReadMenu(null)
    const after: Mark = { result: label === q.answer ? 'correct' : 'wrong' }
    const before = getMark(marks, id, q.no)
    const who = studentLabel(studentById.get(sheetOf(sheets, id)?.studentId ?? ''))
    const key = readingKey(id, q.no)
    /** 直す前の読み取り（初めて直すときだけ、自動の読み取りとして記録する） */
    const cur = qReadings.get(id)
    // 読み取りと採点を1つの操作として記録する（Ctrl+Z で両方もとに戻る）
    dispatch({
      type: 'grade', entry: {
        description: `問${q.no}：読み取りを「${label || '無答'}」に直して${markLabel(after)}（${who}）`,
        changes: before?.result === after.result ? [] : [{ sheetId: id, qno: q.no, before, after }],
        reading: { key, before: project.readings?.[key], after: label, ...(cur && !cur.fixed ? { auto: { label: cur.label, level: cur.level } } : {}) },
      },
    })
    showToast(`読み取りを「${label || '無答'}」に直しました（${markLabel(after)}）。この字を見本として覚えます`)
  }, [q, marks, dispatch, studentById, sheets, showToast, project.readings, qReadings])

  /** targets を渡したときは、その答案にまとめて入力する（グループの見出しのボタン） */
  const grade = useCallback((mark: Mark, targetIds?: string[]) => {
    if (!q || (!focusId && !targetIds)) return
    // 似ている順のときは、1人だけのグループを選んでいてもグループ単位で続ける
    const batch = !!targetIds || selected.size >= 2 || (!!groupOf && selected.size === 1 && !!focusId && selected.has(focusId))
    const targets = targetIds ?? (batch ? order.filter(id => selected.has(id)) : [focusId!])
    if (!targets.length) return
    const entry: HistoryEntry = {
      description: batch
        ? `問${q.no}：${markLabel(mark)} を${targets.length}人に一括入力`
        : `問${q.no}：${markLabel(mark)}（${studentLabel(studentById.get(sheetOf(sheets, targets[0])?.studentId ?? ''))}）`,
      changes: targets.map(id => ({ sheetId: id, qno: q.no, before: getMark(marks, id, q.no), after: mark })),
    }
    // この入力の前から全員採点済みだった＝見直し・修正中。このときは次の問題へ進まない
    const reviewing = order.every(id => getMark(marks, id, q.no))
    dispatch({ type: 'grade', entry })

    // まとめて選んだ自信ありの答案を確定したとき（〇候補 → ✕候補 → ✕候補から外した答案 → 1人ずつ）
    if (targetIds && pick?.qno === q.no && pick.phase !== 'rest' && aiJudge) {
      const done = new Set(targetIds)
      setSelected(sel => new Set([...sel].filter(x => !done.has(x))))
      setPick({ ...pick, ids: new Set([...pick.ids].filter(x => !done.has(x))) })
      showToast(`${entry.description}。残りの選んでいる答案は、そのまま F／D で確定できます`)
      return
    }
    if (batch && sortMode !== 'blank' && pick?.qno === q.no && pick.phase !== 'rest' && aiJudge) {
      const next = applyChanges(marks, entry.changes, 'forward')
      /** 残りを1人ずつ採点する段階へ（全員済んだら次の問題へ） */
      const toRest = () => {
        const rest = order.filter(id => !getMark(next, id, q.no))
        setSelected(new Set())
        setPick({ qno: q.no, phase: 'rest', ids: new Set() })
        if (rest.length) {
          setFocusId(rest[0])
          showToast(`${entry.description}。残りの${rest.length}人を1人ずつ確かめてください`)
          setScrollReq([rest[0]])
          return
        }
        if (qIndex + 1 < questions.length) {
          goQuestion(qIndex + 1)
          showToast(`${entry.description}。問${q.no}は全員採点しました。問${questions[qIndex + 1].no}へ進みます`)
        }
      }
      if (pick.phase === 'ok' && mark.result === 'correct') {
        // 〇候補から外した答案は✕候補に回し、自信ありの✕候補と一緒に選ぶ
        const out = [...pick.ids].filter(id => !getMark(next, id, q.no))
        if (out.length) setMoved({ qno: q.no, ids: new Set(out) })
        const ng = [...out, ...confidentIds(aiJudge, q.no, next, 'wrong').filter(id => !out.includes(id))]
        if (ng.length) {
          setPick({ qno: q.no, phase: 'ng', ids: new Set(ng) })
          setSelected(new Set(ng))
          setFocusId(ng[0])
          showToast(`${entry.description}。次は自信ありの✕候補 ${ng.length}人${out.length ? `（〇候補から外した${out.length}人を含む）` : ''}を選びました。違うものはクリックで外して D`)
          setScrollReq(ng)
          return
        }
        toRest()
        return
      }
      if (pick.phase === 'ng' && mark.result === 'wrong') {
        // ✕候補から外した答案（✕ではない＝〇か部分点かもしれない）は、まとめて選んだ状態にする
        const out = [...pick.ids].filter(id => !getMark(next, id, q.no))
        if (out.length) {
          setPick({ qno: q.no, phase: 'out', ids: new Set(out) })
          setSelected(new Set(out))
          setFocusId(out[0])
          showToast(`${entry.description}。✕候補から外した${out.length}人を選びました。〇なら F、部分点なら数字キー`)
          setScrollReq(out)
          return
        }
        toRest()
        return
      }
      if (pick.phase === 'out') {
        toRest()
        return
      }
      // 段階と違うキーを押したとき（〇候補の段階で D など）は、ふつうの採点に戻る
      setPick({ qno: q.no, phase: 'rest', ids: new Set() })
    }

    if (batch) {
      // 採点結果で並び替え、未採点の残りを自動で選択する
      const next = applyChanges(marks, entry.changes, 'forward')
      const rank = (id: string) => RESULT_ORDER[getMark(next, id, q.no)?.result ?? 'none']
      // 見出しで区切って表示しているときは、グループの中だけで並び替える（グループがばらけないように）
      const firstOfGroup = new Map<number, number>()
      if (headerView && groupOf) order.forEach((id, i) => { const g = groupOf.group.get(id)!; if (!firstOfGroup.has(g)) firstOfGroup.set(g, i) })
      const gpos = (id: string) => (headerView && groupOf ? firstOfGroup.get(groupOf.group.get(id)!)! : 0)
      const sorted = [...order].sort((a, b) => gpos(a) - gpos(b) || rank(a) - rank(b) || order.indexOf(a) - order.indexOf(b))
      const rest = sorted.filter(id => !getMark(next, id, q.no))
      // 似ている順のときはグループ単位で続ける：同じグループの残り → なければ次のグループの未採点
      if (groupOf && rest.length) {
        const groupOfId = (id: string) => groupOf.group.get(id)
        const targetGroups = new Set(targets.map(groupOfId))
        let pick = rest.filter(id => targetGroups.has(groupOfId(id)))
        let label = '同じグループの残り'
        if (!pick.length) {
          const last = Math.max(...targets.map(id => sorted.indexOf(id)))
          const nextId = sorted.slice(last + 1).find(id => rest.includes(id)) ?? rest[0]
          const g = groupOfId(nextId)
          pick = rest.filter(id => groupOfId(id) === g)
          label = `次のグループ（${groupLabel(g!)}）`
        }
        // AI の読み取りがない・自信なしのグループは、まとめて選ばずに1人ずつ採点する
        const tone = groupOf.tones?.get(groupOfId(pick[0])!)
        if (aiJudge && (tone === 'none' || tone === 'unsure')) {
          setOrder(sorted)
          setSelected(new Set())
          setFocusId(pick[0])
          showToast(`${entry.description}。${label}は${tone === 'none' ? 'AIの読み取りがない' : 'AIの自信がない'}ので、1人ずつ採点してください`)
          setScrollReq([pick[0]])
          return
        }
        setOrder(sorted)
        setSelected(new Set(pick))
        setFocusId(pick[0])
        showToast(`${entry.description}。${label}の${pick.length}人を選択しました`)
        setScrollReq(pick)
        return
      }
      if (rest.length) {
        setOrder(sorted)
        setSelected(new Set(rest))
        setFocusId(rest[0])
        showToast(`${entry.description}。残り${rest.length}人を選択しました`)
      } else if (reviewing) {
        // 見直し中：まとめて直した答案のすぐ後ろ（次のグループの先頭）へ移る
        const last = Math.max(...targets.map(id => sorted.indexOf(id)))
        setOrder(sorted)
        setSelected(new Set())
        setFocusId(sorted[last + 1] ?? sorted[last])
        showToast(`${entry.description}（修正）。次の問題へは Enter`)
      } else if (qIndex + 1 < questions.length) {
        // 全員採点し終わったら、1人ずつ採点したときと同じく次の問題へ
        goQuestion(qIndex + 1)
        showToast(`${entry.description}。問${q.no}は全員採点しました。問${questions[qIndex + 1].no}へ進みます`)
      } else {
        setOrder(sorted)
        setSelected(new Set())
        showToast(`${entry.description}。最後の問題まで採点しました`)
      }
      return
    }
    setSelected(new Set())
    // 次の未採点の答案へ（後ろになければ先頭から探す）。全員採点済みなら次の問題へ
    const next = applyChanges(marks, entry.changes, 'forward')
    const i = order.indexOf(targets[0])
    const ungraded = (id: string) => !getMark(next, id, q.no)
    const target = order.slice(i + 1).find(ungraded) ?? order.slice(0, i).find(ungraded)
    if (reviewing) {
      // 見直し中は、採点済みかどうかに関係なく隣の答案へ
      setFocusId(order[i + 1] ?? order[i])
      showToast(`${entry.description}（修正）。次の問題へは Enter`)
    } else if (target) {
      setFocusId(target)
    } else if (qIndex + 1 < questions.length) {
      goQuestion(qIndex + 1)
      showToast(`問${q.no}は全員採点しました。問${questions[qIndex + 1].no}へ進みます`)
    } else {
      showToast('最後の問題の最後の答案です')
    }
  }, [q, focusId, selected, order, marks, sheets, studentById, dispatch, showToast, qIndex, questions, goQuestion, headerView, groupOf, groupLabel, pick, aiJudge, confidentIds])

  const commitDigits = useCallback(() => {
    const buf = digitBuf.current
    clearTimeout(buf.timer)
    const text = buf.text
    buf.text = ''
    if (!q || !text) return
    const score = Number(text)
    if (score > q.points) { showToast(`配点（${q.points}点）より大きい点数は入力できません`); return }
    grade(markFromScore(score, q.points))
  }, [q, grade, showToast])

  const undoOrRedo = useCallback((kind: 'undo' | 'redo') => {
    const entry = (kind === 'undo' ? undoStack : redoStack).at(-1)
    if (!entry) { showToast(kind === 'undo' ? '取り消せる操作はありません' : 'やり直せる操作はありません'); return }
    dispatch({ type: kind })
    showToast(`${kind === 'undo' ? '取り消し' : 'やり直し'}：${entry.description}`)
    // 自動採点を取り消したら、隠していた答案を戻す（やり直したら、また隠す）
    if (entry.description.includes(AUTO_LABEL) && entry.changes[0]) {
      setHidden(kind === 'undo' ? null : { qno: entry.changes[0].qno, ids: new Set(entry.changes.map(c => c.sheetId)) })
    }
    const ch = entry.changes[0]
    if (!ch) return // 答案への書き込みだけの変更（生徒別の画面で行ったもの）
    const i = questions.findIndex(x => x.no === ch.qno)
    if (i !== qIndex) {
      pendingFocus.current = ch.sheetId
      goQuestion(i)
    } else {
      setFocusId(ch.sheetId)
      // 一括入力を取り消したときは、対象の答案を選び直す（すぐに別の点を一括入力できるように）
      if (entry.changes.length >= 2) setSelected(new Set(entry.changes.map(c => c.sheetId)))
    }
  }, [undoStack, redoStack, dispatch, showToast, questions, qIndex, goQuestion])

  const moveFocus = useCallback((delta: number) => {
    const at = focusId ? order.indexOf(focusId) : -1
    // 先頭の答案で ← を押したら、前の問題へ戻り、その問題で最後に採点した答案を選ぶ
    // （最後の1人を採点すると次の問題へ進むので、付け間違えに気づいたら ← だけで戻れるように）
    if (delta < 0 && at <= 0 && qIndex > 0) {
      const prevNo = questions[qIndex - 1].no
      const last = [...undoStack].reverse().flatMap(e => [...e.changes].reverse()).find(c => c.qno === prevNo)
      pendingFocus.current = last?.sheetId ?? null
      goQuestion(qIndex - 1)
      return
    }
    // 最後の答案で → を押したら、次の問題へ（最初の未採点の答案を選ぶ）
    if (delta > 0 && at >= order.length - 1 && qIndex < questions.length - 1) {
      goQuestion(qIndex + 1)
      return
    }
    if (!focusId) return
    const i = Math.min(order.length - 1, Math.max(0, at + delta))
    setFocusId(order[i])
  }, [focusId, order, qIndex, questions, undoStack, goQuestion])

  /** 画面で見たときの、すぐ下（上）の答案へ移る。グループの見出しで行が区切られていても、見た目どおりに動く */
  const moveVertical = useCallback((dir: 1 | -1) => {
    const grid = gridRef.current
    if (!grid || !focusId) return
    const cur = grid.querySelector(`[data-id="${focusId}"]`)?.getBoundingClientRect()
    if (!cur) return
    const cells = [...grid.querySelectorAll<HTMLElement>('.answer[data-id]')].map(el => ({ id: el.dataset.id!, r: el.getBoundingClientRect() }))
    const rows = cells.filter(c => (dir > 0 ? c.r.top > cur.top + 4 : c.r.top < cur.top - 4))
    if (!rows.length) return
    // いちばん近い行（下なら最も上、上なら最も下）の中で、横の位置がいちばん近い答案
    const rowTop = dir > 0 ? Math.min(...rows.map(c => c.r.top)) : Math.max(...rows.map(c => c.r.top))
    const cx = cur.left + cur.width / 2
    const target = rows.filter(c => Math.abs(c.r.top - rowTop) < 4)
      .sort((a, b) => Math.abs(a.r.left + a.r.width / 2 - cx) - Math.abs(b.r.left + b.r.width / 2 - cx))[0]
    if (target) setFocusId(target.id)
  }, [focusId])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement
      if (el instanceof Element && el.closest('input, select, textarea')) return
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && e.code === 'KeyZ' && !e.shiftKey) { e.preventDefault(); undoOrRedo('undo'); return }
      if (ctrl && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) { e.preventDefault(); undoOrRedo('redo'); return }
      if (ctrl || e.altKey) return
      // 日本語入力がオンでも動くように、文字ではなくキーの位置（e.code）で判定する
      const digit = /^(Digit|Numpad)(\d)$/.exec(e.code)?.[2]
      if (digit !== undefined && q) {
        e.preventDefault()
        const buf = digitBuf.current
        buf.text += digit
        clearTimeout(buf.timer)
        // 配点が1桁なら即確定。2桁のときは、もう1桁来る可能性がなくなったら確定
        if (q.points < 10 || Number(buf.text) * 10 > q.points) commitDigits()
        else buf.timer = window.setTimeout(commitDigits, 800)
        return
      }
      switch (e.code) {
        case 'KeyF': e.preventDefault(); grade({ result: 'correct' }); break
        case 'KeyD': e.preventDefault(); grade({ result: 'wrong' }); break
        // 無答（誤答と同じ0点。反応表・S-P表で区別する）
        case 'KeyS': e.preventDefault(); grade({ result: 'wrong', blank: true }); break
        case 'ArrowRight': e.preventDefault(); moveFocus(1); break
        case 'ArrowLeft': e.preventDefault(); moveFocus(-1); break
        case 'ArrowDown': e.preventDefault(); moveVertical(1); break
        case 'ArrowUp': e.preventDefault(); moveVertical(-1); break
        case 'Enter': case 'NumpadEnter':
          e.preventDefault()
          goQuestion(qIndex + (e.shiftKey ? -1 : 1))
          break
        case 'Escape': setCtxMenu(null); setReadMenu(null); setSelected(new Set()); nt.chooseTool('select'); nt.setSelected(null); break
        case 'KeyV': nt.chooseTool('select'); break
        case 'KeyC': nt.chooseTool('text'); break
        case 'KeyW': nt.chooseTool('wave'); break
        case 'KeyT': nt.chooseTool('strike'); break
        case 'KeyR': nt.chooseTool('arrow'); break
        case 'KeyP': nt.chooseTool('pen'); break
        case 'KeyB': nt.chooseTool('cross'); break
        case 'Delete': case 'Backspace': if (nt.selected) { e.preventDefault(); nt.deleteSelected() } break
        case 'KeyG': if (focusId) selectGroup(focusId); break
        case 'KeyX': if (focusId) toggleDetach(focusId); break
        case 'Space':
          e.preventDefault()
          if (focusId) setSelected(s => toggled(s, focusId))
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [q, grade, moveFocus, moveVertical, goQuestion, qIndex, focusId, undoOrRedo, commitDigits, selectGroup, toggleDetach, nt])

  function onCellClick(id: string, e: React.MouseEvent) {
    if (e.shiftKey && focusId) {
      // Shift+クリックで範囲選択
      const [a, b] = [order.indexOf(focusId), order.indexOf(id)].sort((x, y) => x - y)
      setSelected(s => new Set([...s, ...order.slice(a, b + 1)]))
    } else {
      setSelected(s => toggled(s, id))
    }
    setFocusId(id)
  }

  if (!template || !q) return <p className="hint">先に「正答例」を読み込んでください。</p>
  if (!sheets.length) return <p className="hint">先に「答案読み込み」でスキャンPDFを読み込んでください。</p>

  const graded = sheets.filter(s => getMark(marks, s.id, q.no)).length
  const keyCell = (
    <div className="answer key">
      <div className="who">正答例　{q.answer && <b>{q.answer}</b>}</div>
      <div className="img" style={keyCropStyle(template, q)} />
      {isExplainQ && <RubricBar q={q} onEdit={onEditRubric} />}
    </div>
  )
  // 解答欄が縦に長い問題（説明問題など）は、正答例を上ではなく左に置く（上に置くと、答案を見る場所が狭くなる）
  const keyLeft = isExplainQ || q.answerRect.h > 60
  const cellWidth = Math.round(Math.min(640, Math.max(170, q.answerRect.w * SCALE * 0.8)))

  return (
    <div className="grading">
      <RecropBanner project={project} dispatch={dispatch} />
      {sortMode === 'blank' && (
        <div className="blankbar">
          <b>無答の確認</b>　ココデマルが「何も書いていない」と判定した答案を、はじめから選んであります（{selected.size}人）。違うものはクリック（Ctrl＋クリックでも可）で外したり足したりして、<kbd>S</kbd> で無答にします。<kbd>D</kbd> で無答でない✕に戻せます。<kbd>Enter</kbd> で次の問題
          {!blankInk && <span className="muted">　（判定中…）</span>}
        </div>
      )}
      <div className="qbar">
        <button onClick={e => { goQuestion(qIndex - 1); e.currentTarget.blur() }} disabled={qIndex === 0} title="Shift+Enter">◀ 前</button>
        <select value={qIndex} onChange={e => { goQuestion(Number(e.target.value)); e.target.blur() }}>
          {questions.map((x, i) => (
            <option key={x.no} value={i}>問{x.no}（{countGraded(sheets, marks, x.no)}/{sheets.length}）{KIND_LABEL[kindShown(x.kind, aiEnabled)]}</option>
          ))}
        </select>
        <button onClick={e => { goQuestion(qIndex + 1); e.currentTarget.blur() }} disabled={qIndex === questions.length - 1} title="Enter">次 ▶</button>
        {/* 採点のしかた（記号・用語・説明・手採点）。問題の情報は狭いと右が切れるので、切れない所に大きく出す */}
        {(() => { const k = kindShown(q.kind, aiEnabled); return <span className={`kindbadge kind-${k}`} title={`${KIND_HELP[k]}（①正答例で変えられます）`}>{KIND_LABEL[k]}</span> })()}
        {/* 大問の前置き・問題文の全文を開く札（問題文は長いと右が切れるので、全文はここから見る） */}
        {(q.questionText || (q.section && template.intros?.[q.section.daimon])) && (
          <button className={`qpanelbtn${qPanel ? ' active' : ''}`} onClick={e => { toggleQPanel(); e.currentTarget.blur() }}
            title={qPanel ? '大問の前置きと問題文の全文を閉じる' : '大問の前置き（実験の説明など）と、問題文の全文を開く'}>
            {q.section ? `大問${q.section.daimon}` : '問題文'}{qPanel ? ' ▲' : ' ▼'}
          </button>
        )}
        <span className="qinfo">
          {/* 問題文は、この行の下に全文を出す（この行に入れると、長い問題文が「…」で切れて読めない） */}
          <span className="qtext"><b>正答：</b>{q.answer || '（図・記述）'}</span>
          　<b>配点：</b>{q.points}点
          <span className={`tag ${q.viewpoint}`}>{q.viewpoint === 'thinking' ? '思考・判断・表現' : '知識・技能'}</span>
        </span>
        <label className="sortmode compactsw" title="答案の字のある所だけを小さく切り出して、1画面に多く並べます（このときは答案への書き込みはできません）">
          <input type="checkbox" checked={compact} onChange={e => { changeCompact(e.target.checked); e.target.blur() }} />字だけ表示
        </label>
        <label className="sortmode" title="答案を大きくして、細かい所まで見ます（図やグラフの問題など）。ブラウザの拡大（Ctrl＋＋）では答案は大きくなりません">大きさ
          <select value={zoom} onChange={e => { changeZoom(Number(e.target.value)); e.target.blur() }}>
            {ZOOMS.map(z => <option key={z.v} value={z.v}>{z.label}</option>)}
          </select>
        </label>
        <label className="sortmode">並び順
          <select value={sortMode} onChange={e => { changeSortMode(e.target.value as SortMode); e.target.blur() }}>
            <option value="student">出席番号順</option>
            <option value="similar">似ている答案をまとめる</option>
            <option value="blank">無答を確かめる（無答→誤答→正答）</option>
          </select>
          {sortMode === 'similar' && aiJudge && (
            <span className="coarse"><b className="gcount">{isExplainQ ? 'AIの評価' : isTerm ? 'AIの読み取り' : '記号の読み取り'}でまとめています（{grouping?.count ?? 0}グループ）</b></span>
          )}
          {sortMode === 'similar' && !aiJudge && (
            <span className="coarse" title="似ているとみなす範囲。違う答えが同じグループになるときは「細かく」へ">
              細かく
              <input type="range" min={TH_MIN} max={TH_MAX} step={0.01} value={threshold}
                onChange={e => changeThreshold(Number(e.target.value))}
                onPointerUp={e => e.currentTarget.blur()} />
              大まかに
              <b className="gcount">{grouping ? `${grouping.count}グループ` : '計算中…'}</b>
            </span>
          )}
          {sortMode === 'similar' && (
            <label className="sortmode">表示
              <select value={groupView} onChange={e => { changeGroupView(e.target.value as GroupView); e.target.blur() }}>
                <option value="header">見出しで区切る</option>
                <option value="color">色の帯</option>
              </select>
            </label>
          )}
        </label>
        <span className="progress">採点済み {graded} / {sheets.length}
          {graded > 0 && <button className="redo" onClick={e => { redoQuestion(); e.currentTarget.blur() }} title="この問題の採点をすべて消して、最初から採点し直します（Ctrl+Z で元に戻せます）">この問題の採点をやり直す</button>}
        </span>
      </div>
      {/* 問題文（1行。入りきらない分は、カーソルを置くと全文が出る。大問の前置きを開いているときは、下の欄に出すので、ここには出さない） */}
      {q.questionText && !qPanel && (
        <div className="qtextline" title={[
          q.section && template.intros?.[q.section.daimon] ? `【大問${q.section.daimon}の前置き】\n${template.intros[q.section.daimon]}` : '',
          `【問題】\n${q.questionText}`,
          `【正答】\n${q.answer || '（図・記述）'}`,
        ].filter(Boolean).join('\n\n')}><b>問題{q.section ? `（大問${q.section.daimon}の(${q.section.shomon})）` : ''}：</b>{q.questionText}</div>
      )}
      {qPanel && (q.questionText || (q.section && template.intros?.[q.section.daimon])) && (
        <div className="qpanel">
          {q.section && template.intros?.[q.section.daimon] && <p><b>大問{q.section.daimon}の前置き</b>{template.intros[q.section.daimon]}</p>}
          {q.section && !template.intros?.[q.section.daimon] && <p className="muted"><b>大問{q.section.daimon}の前置き</b>（入っていません。「④ AI読み取り」の説明問題のところで入れられます）</p>}
          {!q.section && <p className="muted">この問題には大問の番号が入っていないので、大問の前置きは出せません。スキャンした問題用紙は、「④ AI読み取り」で Claude に読み直させると入ります。</p>}
          {q.questionText && <p><b>問題{q.section ? `（小問(${q.section.shomon})）` : ''}</b>{q.questionText}</p>}
        </div>
      )}
      {readable && <AutoBar minimal={confidentMode !== 'off'} q={q} readings={qReadings} ready={reader.ready} sheets={sheets} marks={marks} fixes={project.readingFixes}
        symbolCount={questions.filter(isReadable).length}
        onAuto={() => autoGrade([q])} onAutoAll={() => autoGrade(questions.filter(isReadable))}
        onShowMismatch={ids => { setSelected(new Set(ids)); setFocusId(ids[0]); showToast(`読み取りと採点が違う${ids.length}人を選択しました。採点が正しければそのまま、違えば F／D で直してください`) }} />}
      {(isTerm || isExplainQ) && <TermBar minimal={confidentMode !== 'off'} hasAi={isExplainQ ? !!explainJudge : hasAi} explain={isExplainQ} judge={isExplainQ ? explainJudge ?? new Map() : termJudge} ready={!!inkBlanks} sheets={sheets} marks={marks} qno={q.no}
        similar={sortMode === 'similar'} onSimilar={() => changeSortMode('similar')}
        onAuto={autoGradeTerm}
        onShowMismatch={ids => { setSelected(new Set(ids)); setFocusId(ids[0]); showToast(`AIの読み取りと採点が違う${ids.length}人を選択しました。採点が正しければそのまま、違えば F／D で直してください`) }} />}
      {confidentMode === 'select' && aiJudge && (
        <PhaseBar phase={pick?.qno === q.no ? pick.phase : (order.every(id => getMark(marks, id, q.no)) ? 'done' : 'rest')}
          count={selected.size} left={order.filter(id => !getMark(marks, id, q.no)).length} />
      )}
      {skipConfident && hidden?.qno === q.no && hidden.ids.size > 0 && (
        <div className="autobar skipbar">
          <span>自信ありで自動採点した <b>{hidden.ids.size}人</b>{showHidden ? 'も表示しています' : 'は表示していません'}</span>
          <button onClick={e => { setShowHidden(v => !v); e.currentTarget.blur() }}>{showHidden ? '隠す' : '表示する'}</button>
        </div>
      )}
      <div className="keys">
        {/* お知らせ：答案に重ならないよう、キー操作の説明の行に重ねて表示する */}
        {toast && <div className="toast" key={toast.id}>{toast.text}</div>}
        <kbd>F</kbd>〇　<kbd>D</kbd>✕　<kbd>S</kbd>無答　<kbd>数字</kbd>部分点　<kbd>←</kbd><kbd>→</kbd>移動（先頭で←は前の問題へ、最後で→は次の問題へ）
        クリック／<kbd>Space</kbd>で選択（2人以上で一括）　<kbd>Esc</kbd>選択解除
        {readable && <>答案の「読」をクリックで読み取りを直す　</>}
        {groupOf && <><kbd>G</kbd>／ダブルクリックで似ている答案をまとめて選択（もう一度で解除）　<kbd>X</kbd>グループから外す　</>}
        <kbd>Enter</kbd>次の問題　<kbd>Shift</kbd>+<kbd>Enter</kbd>前の問題　<kbd>Ctrl</kbd>+<kbd>Z</kbd>/<kbd>Y</kbd>取り消し/やり直し
      </div>
      <NoteToolbar t={nt} qno={q.no} hintText="答案の解答欄の中をクリックして入力（Enterで確定）。置けるのは点線の枠の中だけ"
        hintWave="解答欄の中で、波線を引きたい区間をドラッグ" />

      {ctxMenu && (
        <div className="ctxmenu" style={{ left: ctxMenu.x, top: ctxMenu.y }} onClick={e => e.stopPropagation()}>
          {(() => {
            const id = ctxMenu.id
            const level = wideCells.get(id) ?? 0
            const pickLevel = (l: WideLevel | 0) => () => { setWideLevel(id, l); setCtxMenu(null) }
            return (
              <>
                {level === 0 && <button onClick={pickLevel(1)}>解答欄の周囲も表示する</button>}
                {level === 1 && <button onClick={pickLevel(2)}>もう一段広く表示する</button>}
                {level > 0 && <button onClick={pickLevel(0)}>元の大きさに戻す</button>}
                {onOpenSheet && <button onClick={() => { setCtxMenu(null); onOpenSheet(id, q.no) }}>答案全体を見る（生徒別の画面で開く）</button>}
                {aiEnabled && project.aiReadings?.[readingKey(id, q.no)] && (
                  <button onClick={() => {
                    setCtxMenu(null)
                    const key = readingKey(id, q.no)
                    // 取り消せるように、採点の履歴に入れる（Ctrl+Z で元に戻る）
                    dispatch({ type: 'grade', entry: {
                      description: `問${q.no}：${labelOf(id)}のAI読み取りを消す`, changes: [],
                      aiRemoved: [{ key, reading: project.aiReadings?.[key], evaluation: project.aiEvals?.[key] }],
                    } })
                    showToast('この答案のAI読み取りと評価を消しました（Ctrl+Z で元に戻す）。「AI読み取り」の画面で ① まとめて準備 を押すと、送り直す欄に入ります')
                  }}>この答案のAI読み取りを消す（送り直す）</button>
                )}
              </>
            )
          })()}
        </div>
      )}
      <div className="board">
        {keyLeft && <aside className="keyside">{keyCell}</aside>}
        <div className={`grid${showCompact ? ' compact' : ''}${sortMode === 'blank' ? ' blankcheck' : ''}${pick?.qno === q.no ? ` phase-${pick.phase}` : ''}`} ref={gridRef} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${Math.round((showCompact ? 130 : cellWidth) * (sortMode === 'blank' ? BLANK_ZOOM : zoom))}px), 1fr))` }}>
          {/* 正答例：見出し表示のときは一覧の上の帯に、色の帯の表示のときは左上のマスに固定 */}
          {keyLeft ? null : headerView
            ? <div className="keybar"><div style={{ width: cellWidth }}>{keyCell}</div></div>
            : keyCell}
          {order.map((id, i) => {
            // 別のテストを開いた直後は、前のテストの並びが一度だけ残ることがあるので、ない答案は飛ばす
            const sheet = sheetOf(sheets, id)
            if (!sheet) return null
            const mark = getMark(marks, id, q.no)
            const g = groupOf?.group.get(id)
            const isDetached = (detached[q.no] ?? []).includes(id)
            const groupName = g === undefined ? '' : isDetached ? '外した' : groupLabel(g)
            // 何も選んでいないときは、カーソルのある答案が F／D で採点される答案（選択中と同じオレンジで示す）
            const cls = ['answer', mark?.result ?? 'none', focusId === id && 'focused', selected.has(id) && 'selected', !selected.size && focusId === id && 'target', groupOf?.odd?.has(id) && 'odd', wideCells.get(id) === 2 && 'span2',
              !headerView && g !== undefined && (g === groupOf?.blank ? 'gblank' : `g${g % 6}`)]
              .filter(Boolean).join(' ')
            const startsGroup = headerView && g !== undefined && (i === 0 || groupOf!.group.get(order[i - 1]) !== g)
            return (
              <Fragment key={id}>
                {startsGroup && <GroupHeader name={groupName} tone={isDetached ? undefined : groupOf?.tones?.get(g!)} ids={order.filter(x => groupOf!.group.get(x) === g)}
                  isGraded={x => !!getMark(marks, x, q.no)} onGrade={(m, ids) => grade(m, ids)}
                  selectedCount={order.filter(x => groupOf!.group.get(x) === g && selected.has(x)).length}
                  detail={(() => {
                    // 説明問題：このグループで書けている要素と、足りない要素
                    if (!isExplainQ || isDetached) return undefined
                    const e = project.aiEvals?.[readingKey(id, q.no)]
                    return e ? hitsSummary(q.rubric ?? [], e.hits) : undefined
                  })()}
                  onUnselect={ids => { setSelected(sel => { const n = new Set(sel); ids.forEach(x => n.delete(x)); return n }); showToast('このグループを選択から外しました') }} />}
                <div data-id={id} className={cls} onClick={e => onCellClick(id, e)} onDoubleClick={() => selectGroup(id)}
                  onContextMenu={e => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, id }) }}
                  title={groupOf?.odd?.has(id) ? '赤紫の点線：同じグループの中で、字の形がほかと似ていない答案です（読み取りが違う可能性が少し高いので、念のため確かめてください）' : undefined}>
                  <div className="who">
                    {mark && <span className={`res${mark.blank ? ' blankmark' : ''}`}>{mark.result === 'correct' ? '〇' : mark.result === 'wrong' ? (mark.blank ? '無答' : '✕') : `△ ${mark.score}点`}</span>}
                    {!headerView && g !== undefined && <span className="gtag">{groupName}</span>}
                    {readable && qReadings.get(id) && (
                      <ReadBadge reading={qReadings.get(id)!} answer={q.answer} mark={mark}
                        onToggle={() => setReadMenu(readMenu === id ? null : id)} />
                    )}
                    {isTerm && termJudge.get(id) && <AiBadge judge={termJudge.get(id)!} raw={project.aiReadings?.[readingKey(id, q.no)]?.text ?? ''} mark={mark} where={packNo.get(readingKey(id, q.no))} />}
                    {multi && multiJudge?.get(id) && <AiBadge judge={multiJudge.get(id)!} raw={multiJudge.get(id)!.text} mark={mark} prefix={aiEnabled && project.aiReadings?.[readingKey(id, q.no)] ? 'AI' : '読'} where={packNo.get(readingKey(id, q.no))} />}
                    {studentLabel(studentById.get(sheet.studentId ?? ''))}
                  </div>
                  {readable && readMenu === id && (
                    <ReadMenu choices={q.choices} current={qReadings.get(id)?.label} onFix={label => fixReading(id, label)} />
                  )}
                  {showCompact ? <InkOnly url={imageUrl(imageKey.answer(id, q.no))} feature={feats?.qno === q.no ? feats.features[feats.ids.indexOf(id)] : undefined} />
                    : wideCells.has(id) ? (
                      <div className="img wide" style={wideCropStyle(template, q.answerRect, id, wideCells.get(id))}>
                        {/* 2段目は隣の問題の答えも写るので、この問題の解答欄に枠を重ねる */}
                        {wideCells.get(id) === 2 && <div className="answerframe" style={answerFrameStyle(template, q.answerRect, 2)} />}
                        {hideNames && <NameMasks t={template} region={wideRegion(template, q.answerRect, wideCells.get(id))} />}
                        {/* 広く表示しても、採点の印・コメントなどの書き込みを重ねる（書き込めるのは解答欄の中だけ） */}
                        <AnnotationLayer region={wideRegion(template, q.answerRect, wideCells.get(id))} bounds={q.answerRect} notes={nt.notesOf(id)}
                          tool={nt.tool} newSize={nt.newSize} selectedId={nt.selected?.sheetId === id ? nt.selected.id : null}
                          onSelect={nid => nt.setSelected(nid ? { sheetId: id, id: nid } : null)} pendingText={nt.pendingText}
                          onCommit={(after, d) => nt.commit(id, after, d)} extraSelected={nt.selectedIdsOf(id)} onToggleSelect={nid => nt.toggleSelect(id, nid)} stamp={nt.pendingStamp} onStamped={nt.stampUsed} onNewText={(text, _x, _y, fromLib) => nt.recordText(text, q.no, fromLib)} />
                      </div>
                    ) : (
                  <div className="img" style={{ aspectRatio: `${cropRegion(template, q.answerRect).w} / ${cropRegion(template, q.answerRect).h}` }}>
                    <img src={imageUrl(imageKey.answer(id, q.no))} alt="" draggable={false} />
                    {hideNames && <NameMasks t={template} region={cropRegion(template, q.answerRect)} />}
                    <AnnotationLayer region={cropRegion(template, q.answerRect)} bounds={q.answerRect} notes={nt.notesOf(id)}
                      tool={nt.tool} newSize={nt.newSize} selectedId={nt.selected?.sheetId === id ? nt.selected.id : null}
                      onSelect={nid => nt.setSelected(nid ? { sheetId: id, id: nid } : null)} pendingText={nt.pendingText}
                      onCommit={(after, d) => nt.commit(id, after, d)} extraSelected={nt.selectedIdsOf(id)} onToggleSelect={nid => nt.toggleSelect(id, nid)} stamp={nt.pendingStamp} onStamped={nt.stampUsed} onNewText={(text, _x, _y, fromLib) => nt.recordText(text, q.no, fromLib)} />
                  </div>
                  )}
                  {isExplainQ && (project.aiReadings?.[readingKey(id, q.no)] || project.aiEvals?.[readingKey(id, q.no)]) && (
                    <ExplainNote q={q} text={project.aiReadings?.[readingKey(id, q.no)]?.text ?? ''} evaluation={project.aiEvals?.[readingKey(id, q.no)]} brief={explainBrief} suspect={suspect.has(readingKey(id, q.no))} where={packNo.get(readingKey(id, q.no))}
                      written={nt.notesOf(id).some(n => n.kind === 'text' && n.text === project.aiEvals?.[readingKey(id, q.no)]?.comment)}
                      onComment={comment => {
                        nt.commit(id, [...nt.notesOf(id), commentNote(q, comment)], 'コメント案を書き込む')
                        showToast('コメント案を答案に書き込みました。位置や文は、書き込みの道具で直せます（Ctrl+Z で取り消し）')
                      }} />
                  )}
                </div>
              </Fragment>
            )
          })}
        </div>
        {/* コメント集は答案の上に重ねて出す（答案の並びがずれて、クリックしようとした答案が動かないように）。ふだんはたたんでおく */}
        {nt.tool === 'text' && (libOpen ? (
          <aside className="qlib overlay">
            <button className="qlib-close" onClick={e => { setLibOpen(false); e.currentTarget.blur() }} title="コメント集をたたむ">たたむ ▶</button>
            <CommentLibraryPanel library={library} onChange={onLibraryChange} testKey={testKey} qno={q.no}
              pendingText={nt.pendingText}
              onPick={t => { nt.pick(t); if (t) { setLibOpen(false); showToast('コメントを置きたい答案の、解答欄の中をクリックしてください') } }} />
          </aside>
        ) : (
          <button className="qlib-tab" onClick={e => { setLibOpen(true); e.currentTarget.blur() }} title="よく使うコメントを選んで置けます">◀ コメント集</button>
        ))}
      </div>

    </div>
  )
}

/** 解答の種類（正答例の画面と同じ呼び方） */
const KIND_LABEL = { symbol: '記号', term: '用語', explain: '説明', manual: '手採点' } as const
/** 採点のしかたの説明（札にマウスを当てると出す） */
const KIND_HELP = {
  symbol: '記号の問題：端末の中で字を読み、〇✕の候補を出します',
  term: '用語の問題：AI が字を読み、正答・別解と比べて〇✕の候補を出します',
  explain: '説明の問題：AI が採点基準の要素に照らして、点数の候補を出します',
  manual: '手採点：候補は出しません。先生が答案を見て採点します',
} as const
/** 画面に出す採点のしかた（AI を使わない設定では、用語・説明も手採点） */
const kindShown = (kind: keyof typeof KIND_LABEL, aiEnabled: boolean) => (!aiEnabled && (kind === 'term' || kind === 'explain') ? 'manual' : kind)

const LEVEL_LABEL ={ high: '高', mid: '中', low: '低' } as const

/** 読み取りと採点が食い違っている（自信の高い読み取りだけで判断する） */
function mismatch(r: SymbolReading | undefined, answer: string, mark: Mark | undefined): boolean {
  if (!r || !mark || r.level !== 'high') return false
  return (r.label === answer) !== (mark.result === 'correct')
}

/** 必要なときだけ出すボタン：画面の上の「問題別に採点／生徒別に採点」の行の右側に出す（なければ1行の欄） */
function SlimBar({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => { setSlot(document.getElementById('modebar-slot')) }, [])
  return slot ? createPortal(children, slot) : <div className="autobar">{children}</div>
}

/** 記号問題の自動採点の欄 */
function AutoBar({ minimal, q, readings, ready, sheets, marks, fixes, symbolCount, onAuto, onAutoAll, onShowMismatch }: {
  /** 自信の高い答案を自動で扱う設定（まとめて選ぶ・自動採点）のとき：自動採点のボタンや内訳は出さず、採点と違う答案があるときだけ出す */
  minimal: boolean
  q: { no: number; answer: string }
  readings: Map<string, SymbolReading>
  ready: boolean
  sheets: Sheet[]
  marks: Marks
  /** 先生が直した読み取りの、直す前の読み取り */
  fixes: Project['readingFixes']
  symbolCount: number
  onAuto: () => void
  onAutoAll: () => void
  onShowMismatch: (ids: string[]) => void
}) {
  if (!ready) return <div className="autobar">記号の読み取り中…</div>
  const n = { high: 0, mid: 0, low: 0 }
  let target = 0
  const wrong: string[] = []
  for (const s of sheets) {
    const r = readings.get(s.id)
    if (!r) continue
    n[r.level]++
    const m = getMark(marks, s.id, q.no)
    if (!m && r.level === 'high') target++
    if (mismatch(r, q.answer, m)) wrong.push(s.id)
  }
  // 読み取りを直した答案（直す前と違う字にしたものだけ）。自信「高」だったものは、自動採点で〇✕を誤ったおそれがある
  let fixed = 0, fixedHigh = 0
  for (const s of sheets) {
    const f = fixes?.[readingKey(s.id, q.no)]
    const r = readings.get(s.id)
    if (!f || !r?.fixed || r.label === f.label) continue
    fixed++
    if (f.level === 'high') fixedHigh++
  }
  const blur = (f: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => { f(); e.currentTarget.blur() }
  if (minimal) return wrong.length > 0
    ? <SlimBar><button className="warn" onClick={blur(() => onShowMismatch(wrong))}>⚠ 読み取りと採点が違う {wrong.length}人</button></SlimBar>
    : null
  return (
    <div className="autobar">
      <b>記号の読み取り</b>
      <span>自信 高 {n.high}人・中 {n.mid}人・低 {n.low}人</span>
      <button onClick={blur(onAuto)} disabled={!target} title="読み取りの自信が高い未採点の答案だけに〇✕をつけます。自信の低い答案は未採点のまま残ります">
        自動採点（未採点のうち {target}人）
      </button>
      {symbolCount > 1 && <button onClick={blur(onAutoAll)}>記号問題{symbolCount}問をまとめて自動採点</button>}
      {wrong.length > 0 && <button className="warn" onClick={blur(() => onShowMismatch(wrong))}>⚠ 読み取りと採点が違う {wrong.length}人</button>}
      {fixed > 0 && (
        <span className={fixedHigh ? 'fixcount high' : 'fixcount'} title="「読」から直した答案の数。自信「高」だったものは、自動採点で読み違えていたもの">
          直した {fixed}人（うち自信 高 {fixedHigh}人）
        </span>
      )}
      <span className="autohint">読み取りが違うときは、答案の「読」をクリックして直す</span>
    </div>
  )
}

/** 答案の字のある所だけを切り出して表示する（字の範囲が分からなければ答案全体） */
function InkOnly({ url, feature }: { url: string | undefined; feature: InkFeature | undefined }) {
  if (feature?.blank) return <div className="inkonly blank">（何も書かれていない）</div>
  const b = feature?.box
  if (!b) return <div className="inkonly"><img src={url} alt="" draggable={false} style={{ position: 'static', width: '100%' }} /></div>
  // 字の周りに少し余白を足す
  const pad = Math.round(Math.max(b.w, b.h) * 0.08) + 4
  const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad)
  const w = Math.min(b.W - x, b.w + pad * 2), h = Math.min(b.H - y, b.h + pad * 2)
  return (
    <div className="inkonly" style={{ aspectRatio: `${w} / ${h}` }}>
      <img src={url} alt="" draggable={false}
        style={{ left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%`, width: `${(b.W / w) * 100}%` }} />
    </div>
  )
}

/** まとめて選んで確定する流れの段階 */
type PickPhase = 'ok' | 'ng' | 'out' | 'rest'

const PHASES: [PickPhase, string][] = [['ok', '〇候補を確認'], ['ng', '✕候補を確認'], ['out', '外した答案'], ['rest', '1人ずつ']]

/** 今どの段階かと、次にすること（押すキー）を1行で示す */
function PhaseBar({ phase, count, left }: { phase: PickPhase | 'done'; count: number; left: number }) {
  const at = phase === 'done' ? PHASES.length : PHASES.findIndex(([p]) => p === phase)
  const next = phase === 'ok' ? <>〇候補 <b>{count}人</b>を選んでいます。違うものはクリックで外して <kbd>F</kbd></>
    : phase === 'ng' ? <>✕候補 <b>{count}人</b>を選んでいます。違うものはクリックで外して <kbd>D</kbd></>
    : phase === 'out' ? <>✕候補から外した <b>{count}人</b>を選んでいます。〇なら <kbd>F</kbd>、部分点なら <kbd>数字</kbd></>
    : phase === 'rest' ? <>残り <b>{left}人</b>を1人ずつ。<kbd>F</kbd>〇 <kbd>D</kbd>✕ <kbd>数字</kbd>部分点</>
    : <>この問題は全員採点しました。<kbd>Enter</kbd> 次の問題</>
  return (
    <div className="phasebar">
      <span className="plabel">採点の段階</span>
      {PHASES.map(([p, label], i) => (
        <span key={p} className={`pstep${i < at ? ' done' : i === at ? ' now' : ''}`}>{i < at ? '✔' : i === at ? '▶' : ''}{i + 1} {label}</span>
      ))}
      <span className="pnext">{next}</span>
    </div>
  )
}


/** 理科用語の問題の、AI の読み取りの欄 */
function TermBar({ minimal, hasAi, explain, judge, ready, sheets, marks, qno, similar, onSimilar, onAuto, onShowMismatch }: {
  /** 自信の高い答案を自動で扱う設定のとき：自動採点のボタンや内訳は出さず、必要なときだけ出す */
  minimal: boolean
  explain?: boolean
  hasAi: boolean
  judge: Map<string, TermJudgement>
  ready: boolean
  sheets: Sheet[]
  marks: Marks
  qno: number
  similar: boolean
  onSimilar: () => void
  onAuto: () => void
  onShowMismatch: (ids: string[]) => void
}) {
  const blur = (f: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => { f(); e.currentTarget.blur() }
  if (!hasAi && explain) return <div className="autobar"><b>AIの評価</b><span>この説明問題はまだ評価していません。「AI読み取り」のタブで、書き起こし（2.）と評価（3.）を行うと、書けている要素ごとにまとめて表示できます</span></div>
  if (!hasAi) return <div className="autobar"><b>AIの読み取り</b><span>この問題はまだ読み取っていません。「AI読み取り」のタブで AI に読み取らせると、読み取りごとにまとめて表示できます</span></div>
  if (!ready) return <div className="autobar">AIの読み取りを準備中…</div>
  let ok = 0, ng = 0, part = 0, unsure = 0, target = 0
  const wrong: string[] = []
  for (const s of sheets) {
    const j = judge.get(s.id)
    if (!j) continue
    if (j.level !== 'high') unsure++
    else if (j.suggest === 'correct') ok++
    else if (j.partial !== undefined) part++
    else ng++
    const m = getMark(marks, s.id, qno)
    if (!m && j.level === 'high') target++
    if (termMismatch(j, m)) wrong.push(s.id)
  }
  const unread = sheets.length - judge.size
  if (minimal) return wrong.length > 0 || !similar
    ? (
      <SlimBar>
        {!similar && <button onClick={blur(onSimilar)} title="並び順を「似ている答案をまとめる」にすると、AIの読み取りごとにまとまります">読み取りごとにまとめる</button>}
        {wrong.length > 0 && <button className="warn" onClick={blur(() => onShowMismatch(wrong))}>⚠ AIと採点が違う {wrong.length}人</button>}
      </SlimBar>
    )
    : null
  return (
    <div className="autobar">
      <b>{explain ? 'AIの評価' : 'AIの読み取り'}</b>
      <span>自信あり 〇候補 {ok}人・{part ? `△候補 ${part}人・` : ''}✕候補 {ng}人／自信なし {unsure}人{unread ? `／${explain ? '未評価' : '未読み取り'} ${unread}人` : ''}</span>
      {!similar && <button onClick={blur(onSimilar)} title="並び順を「似ている答案をまとめる」にすると、AIの読み取りごとにまとまります">読み取りごとにまとめる</button>}
      <button onClick={blur(onAuto)} disabled={!target} title="AIの自信が高い未採点の答案だけに〇✕をつけます。自信の低い答案は未採点のまま残ります">
        自動採点（未採点のうち {target}人）
      </button>
      {wrong.length > 0 && <button className="warn" onClick={blur(() => onShowMismatch(wrong))}>⚠ AIと採点が違う {wrong.length}人</button>}
    </div>
  )
}

/** AI の候補と採点が食い違っている（自信ありの候補だけで判断する） */
function termMismatch(j: TermJudgement | undefined, mark: Mark | undefined): boolean {
  if (!j || !mark || j.level !== 'high') return false
  if (j.partial !== undefined) return mark.result !== 'partial' || mark.score !== j.partial
  return (j.suggest === 'correct') !== (mark.result === 'correct')
}

/** 答案ごとの AI の読み取り */
function AiBadge({ judge, raw, mark, prefix = 'AI', where }: { judge: TermJudgement; raw: string; mark: Mark | undefined; prefix?: string; where?: string }) {
  const warn = termMismatch(judge, mark)
  const title = `${prefix === 'AI' ? 'AIの' : ''}読み取り：${raw || '無答'}（自信 ${LEVEL_LABEL[judge.level]}・${judge.suggest === 'correct' ? '〇候補' : judge.partial !== undefined ? `△候補（${judge.partial}点）` : '✕候補'}）${judge.note ? `。${judge.note}` : ''}${warn ? '。採点と違います' : ''}${where && prefix === 'AI' ? `\n（${where}）` : ''}`
  return (
    <span className={`read ai lv-${judge.level}${warn ? ' warn' : ''}`} title={title}>
      {warn ? '⚠' : prefix} {raw || '無答'}{judge.level !== 'high' && <small>{LEVEL_LABEL[judge.level]}</small>}{judge.learned === 'up' && <small className="learned" title={judge.note}>学</small>}
    </span>
  )
}

/** 答案ごとの読み取りの印。クリックで読み取りを直すメニュー */
function ReadBadge({ reading, answer, mark, onToggle }: {
  reading: SymbolReading
  answer: string
  mark: Mark | undefined
  onToggle: () => void
}) {
  const warn = mismatch(reading, answer, mark)
  const title = reading.fixed ? '先生が直した読み取り。クリックで直す'
    : `読み取り：${reading.label || '無答'}（自信 ${LEVEL_LABEL[reading.level]}・${Math.round(reading.prob * 100)}%）${warn ? '。採点と違います' : ''}。クリックで直す`
  return (
    <button onDoubleClick={e => e.stopPropagation()} className={`read lv-${reading.level}${reading.fixed ? ' fixed' : ''}${warn ? ' warn' : ''}`} title={title}
        onClick={e => { e.stopPropagation(); onToggle(); e.currentTarget.blur() }}>
        {warn ? '⚠' : '読'} {reading.label || '無答'}{!reading.fixed && reading.level !== 'high' && <small>{LEVEL_LABEL[reading.level]}</small>}
      </button>
  )
}

/** 読み取りを直すメニュー（答案の名前の帯の下に出す） */
function ReadMenu({ choices, current, onFix }: { choices: string[]; current: string | undefined; onFix: (label: string) => void }) {
  return (
    <div className="readmenu" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <span>正しい読み取り：</span>
      {[...choices, ''].map(c => (
        <button key={c || 'blank'} className={c === current ? 'on' : ''} onClick={e => { onFix(c); e.currentTarget.blur() }}>{c || '無答'}</button>
      ))}
    </div>
  )
}

const TONE_HINT: Record<GroupTone, string> = {
  ok: 'AIの読み取りが正答と同じ（自信あり）',
  ng: 'AIの読み取りが正答と違う（自信あり）',
  blank: '何も書かれていない',
  unsure: 'AIの自信が低い。1枚ずつ確かめてください',
  none: 'AIで読み取っていない答案',
  part: '一部だけ合っている（部分点の候補）。G で選んで数字キーで点を入れる',
}

/** グループの見出し：名前・人数と、未採点の答案にまとめて〇／✕をつけるボタン */
function GroupHeader({ name, tone, ids, isGraded, onGrade, selectedCount, onUnselect, detail }: {
  name: string
  /** 説明問題：書けている要素・足りない要素の説明 */
  detail?: string
  /** このグループで選んでいる答案の数（あれば「選択から外す」を出す） */
  selectedCount: number
  onUnselect: (ids: string[]) => void
  /** AI の読み取りでまとめたときの種類（〇候補・✕候補・自信なし など） */
  tone?: GroupTone
  ids: string[]
  isGraded: (id: string) => boolean
  onGrade: (mark: Mark, ids: string[]) => void
}) {
  const ungraded = ids.filter(id => !isGraded(id))
  // 未採点の答案だけが対象。全員採点済みなら、採点し直せるように全員
  const targets = ungraded.length ? ungraded : ids
  const click = (m: Mark) => (e: React.MouseEvent<HTMLButtonElement>) => { onGrade(m, targets); e.currentTarget.blur() }
  return (
    <div className={`ghead${tone ? ` tone-${tone}` : ''}`}>
      <b>{name}</b>
      {detail ? <span className="gdetail">{detail}</span> : tone && <span className="tonehint">{TONE_HINT[tone]}</span>}
      <span>{ids.length}人{ungraded.length ? `・未採点 ${ungraded.length}` : '・採点済み'}</span>
      <span className="gbtns">
        {selectedCount > 0 && (
          <button className="unsel" title="このグループの答案を、まとめて選択から外します（このグループ以外を F／D で確定するとき）"
            onClick={e => { onUnselect(ids); e.currentTarget.blur() }}>このグループを選択から外す（{selectedCount}人）</button>
        )}
        <button onClick={click({ result: 'correct' })}>〇 {ungraded.length ? '未採点を全員' : '全員'}</button>
        <button onClick={click({ result: 'wrong' })}>✕ {ungraded.length ? '未採点を全員' : '全員'}</button>
      </span>
    </div>
  )
}

/** グループの先頭（見出しがあれば見出し）を、上に固定した正答例の帯のすぐ下に合わせる */
function scrollToGroup(grid: HTMLElement | null, ids: string[]) {
  if (!grid || !ids.length) return
  const cells = ids.map(id => grid.querySelector<HTMLElement>(`[data-id="${id}"]`)).filter((x): x is HTMLElement => !!x)
  if (!cells.length) return
  let first = cells.reduce((a, b) => (a.getBoundingClientRect().top <= b.getBoundingClientRect().top ? a : b))
  const prev = first.previousElementSibling
  if (prev?.classList.contains('ghead')) first = prev as HTMLElement
  const bar = grid.querySelector('.keybar')
  const barBottom = bar ? bar.getBoundingClientRect().bottom : grid.getBoundingClientRect().top
  grid.scrollTop += first.getBoundingClientRect().top - barBottom - 6
}

function sheetOf(sheets: Sheet[], id: string) {
  return sheets.find(s => s.id === id)
}

function countGraded(sheets: Sheet[], marks: Marks, qno: number) {
  return sheets.filter(s => getMark(marks, s.id, qno)).length
}

function toggled(set: Set<string>, id: string): Set<string> {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}


