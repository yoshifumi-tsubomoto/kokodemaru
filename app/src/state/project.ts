// 1回のテストの採点データ全体と、その更新処理
import type { Annotation } from '../core/annotations'
import { applyChanges, type HistoryEntry, type Marks } from '../core/grading'
import type { AiPack, AiReading } from '../core/term'
import { normalizeTerm } from '../core/term'
import type { EvalItem, Evaluation } from '../core/explain'
import type { FieldKey, Question, Rect, Template } from '../core/types'
import { appendWork, type WorkSegment } from '../core/worktime'

export interface Student {
  id: string
  /** 学年（名簿に学年の列がないときは空） */
  grade: string
  cls: string
  num: number
  name: string
  email: string
  absent: boolean
  /** 実名を隠して採点するときの仮の名前（画面に出すときだけ付ける。保存はしない） */
  alias?: string
}

/** スキャンPDFの1ページ＝1人分の答案 */
export interface Sheet {
  id: string
  page: number
  /** 名簿の生徒（未割り当てなら null） */
  studentId: string | null
  /** 外枠の検出の確かさ（0〜1）。0は検出失敗 */
  confidence: number
  skewDeg: number
  /** 生徒を手で決めた答案（スキャン順の自動の割り当てで動かさない） */
  manual?: boolean
  /** あとから追加で読み込んだ答案（遅れて受けた生徒など） */
  late?: boolean
  /** クラスごとに読み込んだ答案のクラス（classKeyOf）。そのクラスの生徒にだけ、スキャン順に割り当てる */
  cls?: string
}

export interface Project {
  template: Template | null
  students: Student[]
  sheets: Sheet[]
  marks: Marks
  /** 返却する答案への書き込み（答案ID → コメント・波線） */
  annotations?: Record<string, Annotation[]>
  /** 記号問題で、先生が直した読み取り（readingKey(答案ID, 問題番号) → 文字。'' は無答） */
  readings?: Record<string, string>
  /** 先生が読み取りを直した答案の、直す前の自動の読み取りと自信（readingKey → 読み取り） */
  readingFixes?: Record<string, { label: string; level: 'high' | 'mid' | 'low' }>
  /** 理科用語の問題の、AI（Gemini）の読み取り（readingKey(答案ID, 問題番号) → 読み取り） */
  aiReadings?: Record<string, AiReading>
  /** 送り直すために消した読み取りの、前の読み取り（送り直して同じ答えが返ってきたら、確かめ済みにする） */
  aiRereads?: Record<string, string>
  /** 確かめ済みの読み取り（2回読んで同じだった、または先生がこのままでよいとした）。疑わしい読み取りの注意を出さない */
  aiConfirmed?: string[]
  /** 自動採点の精度の記録（改善の前後で比べるため） */
  aiAccuracyLog?: AccuracyRecord[]
  /** Gemini の答えを読み込んだときの、確認用の欄による取り違えの検出の記録（読み取り用PDFごと） */
  aiCheckLog?: CheckRecord[]
  /** 読み取り用PDFの対応表（通し番号 → 答案・問題）。この端末の中だけに保存し、外へは出さない */
  aiPacks?: AiPack[]
  /** これまでに作った読み取り用PDFの数（次の名前 A, B, … を決める） */
  aiPackSeq?: number
  /** 説明問題の、Gemini の評価（readingKey(答案ID, 問題番号) → 評価） */
  aiEvals?: Record<string, Evaluation>
  /** 評価の受け渡しの対応表（#001 → 答案・問題）。この端末の中だけに保存し、外へは出さない */
  evalItems?: EvalItem[]
  /** 答案の切り抜きを作ったときの解答欄の範囲（cropSignature）。今の範囲と違えば作り直しが必要 */
  croppedWith?: string
  /** テスト名（出力するファイルの名前に使う） */
  title?: string
  /** 生徒ダッシュボードでテストを見分ける番号（最初に書き出したときに決める。書き出し直すと上書き） */
  testId?: string
  /** この端末の中でテストを見分ける番号（テストの一覧にしまうときに使う） */
  localId?: string
  /** 答案の画像を外して軽くしたテスト（結果の確認と Excel の出力だけできる） */
  light?: boolean
  /** 作業時間の記録（段階・種類・時刻・版だけ。core/worktime.ts） */
  workLog?: WorkSegment[]
  /** 体験用のダミーのテスト（?demo で作ったもの。生徒も答案も架空） */
  demo?: boolean
}

export interface State {
  project: Project
  undo: HistoryEntry[]
  redo: HistoryEntry[]
}

export const emptyProject: Project = { template: null, students: [], sheets: [], marks: {} }

export type Action =
  | { type: 'load'; project: Project }
  | { type: 'setTemplate'; template: Template }
  | { type: 'updateQuestion'; no: number; patch: Partial<Question> }
  | { type: 'setPoints'; nos: number[]; points: number }
  | { type: 'addQuestion'; question: Question }
  | { type: 'deleteQuestion'; no: number }
  | { type: 'setField'; key: FieldKey; rect: Rect | null }
  | { type: 'setCropped'; signature: string }
  | { type: 'setTitle'; title: string }
  | { type: 'setTestId'; testId: string }
  | { type: 'setStudents'; students: Student[] }
  /** 名簿に生徒を足す（今の生徒・欠席の印・答案の割り当ては変えない） */
  | { type: 'addStudents'; students: Student[] }
  /** 作業時間を記録に足す（localId が今のテストと違えば足さない：切りかえの途中に届いた分） */
  | { type: 'addWork'; segments: WorkSegment[]; localId?: string }
  | { type: 'toggleAbsent'; studentId: string }
  | { type: 'setSheets'; sheets: Sheet[]; signature: string }
  | { type: 'addSheets'; sheets: Sheet[]; classKey?: string }
  /** クラスの答案を読み込む（そのクラスの前の答案と採点結果は消して入れかえる） */
  | { type: 'setClassSheets'; classKey: string; sheets: Sheet[]; signature: string }
  | { type: 'assignSheet'; sheetId: string; studentId: string | null }
  | { type: 'grade'; entry: HistoryEntry }
  | { type: 'addAiPacks'; packs: AiPack[] }
  | { type: 'removeAiPack'; id: string }
  | { type: 'retireAiPack'; id: string }
  | { type: 'mergeAiReadings'; readings: Record<string, AiReading> }
  | { type: 'confirmAiReadings'; keys: string[] }
  | { type: 'logAccuracy'; record: AccuracyRecord }
  | { type: 'logChecks'; records: CheckRecord[] }
  | { type: 'clearAi' }
  | { type: 'setEvalItems'; items: EvalItem[] }
  | { type: 'mergeAiEvals'; evals: Record<string, Evaluation> }
  | { type: 'clearAiEvals'; qnos: number[] }
  | { type: 'removeAiReadings'; keys: string[] }
  | { type: 'undo' }
  | { type: 'redo' }

/** 自動採点の精度の記録1回分 */
export interface AccuracyRecord {
  at: number; total: number; agree: number; highTotal: number; highAgree: number; note?: string
  /** 取り違えの割合（％）：確認用の欄で捨てた・残っている疑わしい読み取り・採点で分かった取り違えらしいもの */
  rejectPct?: number; suspectPct?: number; mixPct?: number
}
/** 読み取り用PDF 1つ分の答えを読み込んだときの、確認用の欄の結果 */
export interface CheckRecord { at: number; pack: string; received: number; rejected: number; realigned: number }

export const readingKey = (sheetId: string, qno: number) => `${sheetId}:${qno}`

/** クラスの見分け（学年と組） */
export const classKeyOf = (s: Pick<Student, 'grade' | 'cls'>) => `${s.grade}-${s.cls}`
/** 「2年1組」のようなクラスの名前 */
export function classLabel(s: Pick<Student, 'grade' | 'cls'>): string {
  return `${s.grade ? `${s.grade}年` : ''}${s.cls}組`
}
/**
 * 実名を隠して採点するときの仮の名前（「受験者 017」）。
 * 番号は名簿の順と関係ないように、生徒の id から決めた順で付ける（同じ名簿なら、開き直しても同じ番号）
 */
export function withAliases(students: Student[]): Student[] {
  const hash = (id: string) => { let h = 2166136261; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0 }
  const order = [...students].sort((a, b) => hash(a.id) - hash(b.id) || (a.id < b.id ? -1 : 1))
  const no = new Map(order.map((st, i) => [st.id, i + 1]))
  const width = String(students.length).length < 3 ? 3 : String(students.length).length
  return students.map(st => ({ ...st, alias: `受験者 ${String(no.get(st.id)).padStart(width, '0')}` }))
}

/** 名簿に出てくる順のクラスの一覧 */
export function classesOf(students: Student[]): { key: string; label: string; students: Student[] }[] {
  const map = new Map<string, { key: string; label: string; students: Student[] }>()
  for (const st of students) {
    const key = classKeyOf(st)
    if (!map.has(key)) map.set(key, { key, label: classLabel(st), students: [] })
    map.get(key)!.students.push(st)
  }
  return [...map.values()]
}

/**
 * 欠席者を飛ばして、スキャン順に名簿の生徒を割り当てる。
 * クラスごとに読み込んだ答案は、そのクラスの生徒にだけ割り当てる（ずれても、そのクラスの中で止まる）。
 * クラスを決めずに読み込んだ答案は、クラスごとに読み込んでいないクラスの生徒に、名簿の順で割り当てる。
 * 生徒を手で決めた答案（追加で読み込んだ答案を含む）はそのままにし、その生徒は自動の割り当てから外す
 */
export function assignInOrder(sheets: Sheet[], students: Student[]): Sheet[] {
  const exists = new Set(students.map(s => s.id))
  const taken = new Set(sheets.filter(s => s.manual && s.studentId && exists.has(s.studentId)).map(s => s.studentId))
  const loaded = new Set(sheets.filter(s => s.cls && !s.manual).map(s => s.cls))
  const queues = new Map<string, Student[]>()
  const queueOf = (cls: string | undefined) => {
    const k = cls ?? ''
    if (!queues.has(k)) queues.set(k, students.filter(st => !st.absent && !taken.has(st.id) && (cls ? classKeyOf(st) === cls : !loaded.has(classKeyOf(st)))))
    return queues.get(k)!
  }
  return sheets.map(sh => (sh.manual
    ? { ...sh, studentId: sh.studentId && exists.has(sh.studentId) ? sh.studentId : null }
    : { ...sh, studentId: queueOf(sh.cls).shift()?.id ?? null }))
}

/** 答案の枚数と出席者の数の食い違い（label：クラス名。1つのPDFで読み込んだ答案は '' ） */
export interface CountIssue { label: string; sheets: number; present: number }

/**
 * 答案はスキャン順に出席者へ割り当てるので、枚数が出席者と違うと、そこから後ろの割り当てがずれる。
 * クラスごとに読み込んだ答案はクラスごとに、1つのPDFで読み込んだ答案は、クラスごとに読み込んでいない生徒と比べる（追加で読み込んだ答案は除く）
 */
export function countIssues(sheets: Sheet[], students: Student[]): CountIssue[] {
  const scanned = sheets.filter(sh => !sh.late)
  const loaded = new Set(scanned.filter(sh => sh.cls).map(sh => sh.cls!))
  const out: CountIssue[] = []
  for (const c of classesOf(students)) {
    if (!loaded.has(c.key)) continue
    const n = scanned.filter(sh => sh.cls === c.key).length
    const present = c.students.filter(st => !st.absent).length
    if (n !== present) out.push({ label: c.label, sheets: n, present })
  }
  const rest = scanned.filter(sh => !sh.cls)
  if (rest.length) {
    const present = students.filter(st => !st.absent && !loaded.has(classKeyOf(st))).length
    if (rest.length !== present) out.push({ label: '', sheets: rest.length, present })
  }
  return out
}

/** 枚数の食い違いの知らせ（多いときと少ないときで、ずれる理由を変える） */
export function countMessage(x: CountIssue): string {
  const who = x.label ? `${x.label}：` : ''
  return x.sheets > x.present
    ? `${who}答案が出席者（${x.present}人）より${x.sheets - x.present}枚多くあります。名簿にない生徒（転入生・特別支援学級の生徒など）の答案が混ざっていると、その答案から後ろの割り当てが1人ずつずれます。名簿に足すか、その答案の生徒を下の一覧で選び直してください`
    : `${who}答案が出席者（${x.present}人）より${x.present - x.sheets}枚少なくあります。欠席した生徒を名簿で欠席にしていないと、その生徒から後ろの割り当てが1人ずつずれます。名簿で欠席にするか、下の一覧で選び直してください`
}

/**
 * 追加で読み込んだ答案を、まだ答案のない生徒に割り当てる。
 * 欠席にした生徒を先に、次にそれ以外の生徒を、それぞれ名簿の順で（いなければ未割り当て）
 */
export function assignLate(newSheets: Sheet[], existing: Sheet[], students: Student[], classKey?: string): Sheet[] {
  const has = new Set(existing.map(s => s.studentId).filter(Boolean))
  const free = students.filter(s => !has.has(s.id) && (!classKey || classKeyOf(s) === classKey))
  const waiting = [...free.filter(s => s.absent), ...free.filter(s => !s.absent)]
  return newSheets.map((sh, i) => ({ ...sh, studentId: waiting[i]?.id ?? null, manual: true, late: true, ...(classKey ? { cls: classKey } : {}) }))
}

/** 変更の記録を進める（forward）／戻す（backward）：〇✕と、答案への書き込み */
function applyEntry(p: Project, entry: HistoryEntry, dir: 'forward' | 'backward'): Project {
  const next: Project = { ...p, marks: applyChanges(p.marks, entry.changes, dir) }
  if (entry.notes) {
    next.annotations = { ...(p.annotations ?? {}), [entry.notes.sheetId]: dir === 'forward' ? entry.notes.after : entry.notes.before }
  }
  if (entry.reading) {
    const { key, before, after } = entry.reading
    const readings = { ...(p.readings ?? {}) }
    const v = dir === 'forward' ? after : before
    if (v === undefined) delete readings[key]
    else readings[key] = v
    next.readings = readings
    if (entry.reading.auto) {
      const fixes = { ...(p.readingFixes ?? {}) }
      if (dir === 'forward') fixes[key] = entry.reading.auto
      else delete fixes[key]
      next.readingFixes = fixes
    }
  }
  if (entry.aiRemoved) {
    const aiReadings = { ...(p.aiReadings ?? {}) }, aiEvals = { ...(p.aiEvals ?? {}) }
    for (const r of entry.aiRemoved) {
      if (dir === 'forward') { delete aiReadings[r.key]; delete aiEvals[r.key] }
      else {
        if (r.reading) aiReadings[r.key] = r.reading
        if (r.evaluation) aiEvals[r.key] = r.evaluation
      }
    }
    next.aiReadings = aiReadings
    next.aiEvals = aiEvals
  }
  return next
}

export function reducer(state: State, action: Action): State {
  const p = state.project
  const set = (project: Project): State => ({ ...state, project })
  switch (action.type) {
    case 'load':
      return { project: action.project, undo: [], redo: [] }
    case 'setTemplate':
      return set({ ...p, template: action.template })
    case 'setPoints': {
      if (!p.template) return state
      const nos = new Set(action.nos)
      return set({
        ...p,
        template: { ...p.template, questions: p.template.questions.map(q => (nos.has(q.no) ? { ...q, points: action.points } : q)) },
      })
    }
    case 'updateQuestion':
      if (!p.template) return state
      return set({
        ...p,
        template: {
          ...p.template,
          questions: p.template.questions.map(q => (q.no === action.no ? { ...q, ...action.patch } : q)),
        },
      })
    case 'addQuestion':
      if (!p.template) return state
      return set({
        ...p,
        template: { ...p.template, questions: [...p.template.questions, action.question].sort((a, b) => a.no - b.no) },
      })
    case 'deleteQuestion':
      if (!p.template) return state
      return set({ ...p, template: { ...p.template, questions: p.template.questions.filter(q => q.no !== action.no) } })
    case 'setField': {
      if (!p.template) return state
      const fields = { ...(p.template.fields ?? {}) }
      if (action.rect) fields[action.key] = action.rect
      else delete fields[action.key]
      return set({ ...p, template: { ...p.template, fields } })
    }
    case 'setTitle':
      return set({ ...p, title: action.title })
    case 'setTestId':
      return set({ ...p, testId: action.testId })
    case 'setCropped':
      return set({ ...p, croppedWith: action.signature })
    case 'setStudents':
      return set({ ...p, students: action.students, sheets: assignInOrder(p.sheets, action.students) })
    case 'addStudents':
      // 答案の割り当ては動かさない（足した組の答案は、そのあと「クラスごとに読み込む」で割り当てる）
      return set({ ...p, students: mergeRoster(p.students, action.students).students })
    case 'addWork':
      if (!action.segments.length || action.localId !== p.localId) return state
      return set({ ...p, workLog: appendWork(p.workLog, action.segments) })
    case 'toggleAbsent': {
      const students = p.students.map(s => (s.id === action.studentId ? { ...s, absent: !s.absent } : s))
      return set({ ...p, students, sheets: assignInOrder(p.sheets, students) })
    }
    case 'setSheets':
      return {
        // 新しい答案は別のテストとみなし、ダッシュボードの番号も付け直す（前のテストを上書きしない）
        project: { ...p, sheets: assignInOrder(action.sheets, p.students), marks: {}, annotations: {}, readings: {}, readingFixes: {}, aiReadings: {}, aiPacks: [], aiEvals: {}, evalItems: [], croppedWith: action.signature, testId: undefined },
        undo: [], redo: [],
      }
    case 'setClassSheets': {
      const fresh = action.sheets.map(sh => ({ ...sh, cls: action.classKey }))
      // まだ答案がひとつもない：新しいテストとして始める（setSheets と同じ）
      if (!p.sheets.length) {
        return {
          project: { ...p, sheets: assignInOrder(fresh, p.students), marks: {}, annotations: {}, readings: {}, readingFixes: {}, aiReadings: {}, aiPacks: [], aiEvals: {}, evalItems: [], croppedWith: action.signature, testId: undefined },
          undo: [], redo: [],
        }
      }
      // そのクラスの前の答案（追加で読み込んだ答案は残す）と、その採点結果・書き込み・読み取りを消す
      const gone = new Set(p.sheets.filter(sh => sh.cls === action.classKey && !sh.late).map(sh => sh.id))
      const drop = <T,>(rec: Record<string, T> | undefined) => Object.fromEntries(Object.entries(rec ?? {}).filter(([k]) => !gone.has(k.split(':')[0])))
      return {
        project: {
          ...p,
          sheets: assignInOrder([...p.sheets.filter(sh => !gone.has(sh.id)), ...fresh], p.students),
          marks: drop(p.marks), annotations: drop(p.annotations), readings: drop(p.readings), readingFixes: drop(p.readingFixes),
          aiReadings: drop(p.aiReadings), aiEvals: drop(p.aiEvals),
        },
        // 消した答案の採点は戻せないので、取り消しの記録は消す
        undo: gone.size ? [] : state.undo, redo: gone.size ? [] : state.redo,
      }
    }
    case 'addSheets':
      // 今の答案と採点結果はそのまま残して、後ろに足す
      return set({ ...p, sheets: [...p.sheets, ...assignLate(action.sheets, p.sheets, p.students, action.classKey)] })
    case 'assignSheet':
      // 手で選んだ割り当ては、欠席のチェックを変えても動かさない
      return set({ ...p, sheets: p.sheets.map(s => (s.id === action.sheetId ? { ...s, studentId: action.studentId, manual: true } : s)) })
    case 'addAiPacks':
      return set({ ...p, aiPacks: [...(p.aiPacks ?? []), ...action.packs], aiPackSeq: (p.aiPackSeq ?? 0) + action.packs.length })
    case 'removeAiPack':
      return set({ ...p, aiPacks: (p.aiPacks ?? []).filter(x => x.id !== action.id) })
    case 'retireAiPack':
      return set({ ...p, aiPacks: (p.aiPacks ?? []).map(x => (x.id === action.id ? { ...x, retired: true } : x)) })
    case 'mergeAiReadings': {
      // 送り直した欄：前と同じ答えが返ってきたら、確かめ済みにする（2回読んで同じなら、生徒が本当にそう書いた）
      const rereads = { ...(p.aiRereads ?? {}) }
      const confirmed = new Set(p.aiConfirmed ?? [])
      for (const [k, r] of Object.entries(action.readings)) {
        if (!(k in rereads)) continue
        if (normalizeTerm(rereads[k]) === normalizeTerm(r.text)) confirmed.add(k)
        delete rereads[k]
      }
      return set({ ...p, aiReadings: { ...(p.aiReadings ?? {}), ...action.readings }, aiRereads: rereads, aiConfirmed: [...confirmed] })
    }
    case 'logChecks':
      return set({ ...p, aiCheckLog: [...(p.aiCheckLog ?? []), ...action.records].slice(-300) })
    case 'logAccuracy':
      return set({ ...p, aiAccuracyLog: [...(p.aiAccuracyLog ?? []), action.record].slice(-30) })
    case 'confirmAiReadings':
      return set({ ...p, aiConfirmed: [...new Set([...(p.aiConfirmed ?? []), ...action.keys])] })
    case 'removeAiReadings': {
      const aiReadings = { ...(p.aiReadings ?? {}) }, aiEvals = { ...(p.aiEvals ?? {}) }
      const rereads = { ...(p.aiRereads ?? {}) }
      const confirmed = new Set(p.aiConfirmed ?? [])
      for (const k of action.keys) {
        if (aiReadings[k]) rereads[k] = aiReadings[k].text
        confirmed.delete(k)
        delete aiReadings[k]; delete aiEvals[k]
      }
      return set({ ...p, aiReadings, aiEvals, aiRereads: rereads, aiConfirmed: [...confirmed] })
    }
    case 'clearAi':
      return set({ ...p, aiReadings: {}, aiPacks: [], aiEvals: {}, evalItems: [] })
    case 'setEvalItems':
      return set({ ...p, evalItems: action.items })
    case 'mergeAiEvals':
      return set({ ...p, aiEvals: { ...(p.aiEvals ?? {}), ...action.evals } })
    case 'clearAiEvals': {
      const aiEvals = { ...(p.aiEvals ?? {}) }
      for (const k of Object.keys(aiEvals)) if (action.qnos.includes(Number(k.split(':').at(-1)))) delete aiEvals[k]
      return set({ ...p, aiEvals })
    }
    case 'grade':
      return {
        project: applyEntry(p, action.entry, 'forward'),
        undo: [...state.undo, action.entry].slice(-500),
        redo: [],
      }
    case 'undo': {
      const entry = state.undo.at(-1)
      if (!entry) return state
      return {
        project: applyEntry(p, entry, 'backward'),
        undo: state.undo.slice(0, -1),
        redo: [...state.redo, entry],
      }
    }
    case 'redo': {
      const entry = state.redo.at(-1)
      if (!entry) return state
      return {
        project: applyEntry(p, entry, 'forward'),
        undo: [...state.undo, entry],
        redo: state.redo.slice(0, -1),
      }
    }
  }
}

/** 「3組12番 ダミー」のような表示名 */
export function studentLabel(st: Student | undefined): string {
  if (st?.alias) return st.alias
  return st ? `${st.grade ? `${st.grade}年` : ''}${st.cls}組${st.num}番 ${st.name}` : '（未割り当て）'
}

/**
 * 名簿に生徒を足す。今の生徒は、欠席の印も含めてそのまま残す。
 * 同じ生徒（学年・組・番が同じ）がもういれば足さずに dup に入れる（貼り付けた名簿の中で重なったときも）
 */
export function mergeRoster(current: Student[], incoming: Student[]): { students: Student[]; added: Student[]; dup: Student[] } {
  const ids = new Set(current.map(s => s.id))
  const added: Student[] = [], dup: Student[] = []
  for (const st of incoming) {
    if (ids.has(st.id)) { dup.push(st); continue }
    ids.add(st.id)
    added.push(st)
  }
  return { students: [...current, ...added], added, dup }
}

/**
 * 名簿の貼り付け（Excelからコピー）を読む。
 * 列：学年, 組, 番, 氏名, メール（学年の列はなくてもよい：組, 番, 氏名, メール）
 */
export function parseRoster(text: string): Student[] {
  const out: Student[] = []
  // 「２年」「１組」「３番」のような書き方も数字として読む
  const numOf = (s: string | undefined) => {
    const m = /^(\d+)(年|組|番)?$/.exec((s ?? '').trim().normalize('NFKC'))
    return m ? m[1] : null
  }
  for (const line of text.split(/\r?\n/)) {
    const cols = line.split(/\t|,/).map(c => c.trim())
    // 3列目が数字なら「学年, 組, 番, 氏名, メール」、そうでなければ「組, 番, 氏名, メール」
    // （組は「A」「1」「A組」のどれでもよい）
    const clsOf = (c: string | undefined) => numOf(c) ?? (c ?? '').normalize('NFKC').replace(/組$/, '')
    const withGrade = numOf(cols[0]) !== null && numOf(cols[2]) !== null
    const [grade, cls, num, name, email] = withGrade
      ? [numOf(cols[0]), clsOf(cols[1]), numOf(cols[2]), cols[3], cols[4]]
      : ['', clsOf(cols[0]), numOf(cols[1]), cols[2], cols[3]]
    if (num === null || !cls || !name) continue // 見出し行などは飛ばす
    const id = grade ? `${grade}-${cls}-${num}` : `${cls}-${num}`
    out.push({ id, grade: grade ?? '', cls, num: Number(num), name, email: email ?? '', absent: false })
  }
  return out
}
