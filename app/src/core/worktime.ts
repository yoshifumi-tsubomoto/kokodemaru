// 作業時間の記録：段階（画面のタブ）ごとに、先生が操作していた時間・アプリの処理を待っていた時間を数える。
// ねらい：アプリの改善で時間が短くなったかを、版ごとに比べる。時計を見せて、手早く進める助けにする。
// 記録するのは段階・種類・始めと終わりの時刻・版だけ（答案や生徒のことは入れない）
//
// 数え方
// - 操作（キー・クリック・ホイール）が始まったら数え始める
// - 2分操作がなければ、別の作業をしているとみなし、最後に操作した時刻で止める（待った2分は数えない）
// - アプリのタブを隠したら（ほかのタブやアプリに移ったら）すぐ止める
//   ただし「AI読み取り」の段階では、Gemini の画面で作業するので止めず、「ほかの画面」として別に数える（1回につき10分まで）
// - アプリが処理しているあいだ（答案の読み込み・AI の返事待ちなど）は、操作がなくても止めず、「処理待ち」として別に数える

export type WorkPhase = 'template' | 'roster' | 'scan' | 'ai' | 'grading' | 'export'
/** work：操作していた、wait：アプリの処理を待っていた、away：AI読み取りの段階で、ほかの画面（Gemini など）にいた */
export type WorkKind = 'work' | 'wait' | 'away'

export const PHASES: { id: WorkPhase; label: string }[] = [
  { id: 'template', label: '正答例' },
  { id: 'roster', label: '名簿' },
  { id: 'scan', label: '答案読み込み' },
  { id: 'ai', label: 'AI読み取り' },
  { id: 'grading', label: '採点' },
  { id: 'export', label: '出力' },
]
export const KIND_LABELS: Record<WorkKind, string> = { work: '操作', wait: '処理待ち', away: 'ほかの画面' }

export interface WorkSegment {
  phase: WorkPhase
  kind: WorkKind
  /** 始めと終わりの時刻（ミリ秒） */
  start: number
  end: number
  /** そのときのココデマルの版 */
  version: string
}

/** これだけ操作がなければ止める */
export const IDLE_MS = 2 * 60_000
/** AI読み取りの段階で、ほかの画面にいた時間を、1回につきこれだけまで数える（お昼休みなどを数えないように） */
export const AWAY_CAP_MS = 10 * 60_000
/** 数えている途中でも、これだけたったら記録に書き出す（タブを閉じても、なくすのは少しだけにする） */
export const CHECKPOINT_MS = 60_000
/** これより短い記録は捨てる */
const MIN_MS = 500

interface Open { kind: WorkKind; start: number }

export interface ClockState {
  phase: WorkPhase
  open: Open | null
  /** 最後に操作した時刻 */
  last: number
  hidden: boolean
  waiting: boolean
  /** 先生が「止める」を押した（「再開」を押すまで、何も数えない） */
  stopped?: boolean
}

export const initialClock = (phase: WorkPhase): ClockState => ({ phase, open: null, last: 0, hidden: false, waiting: false })

type Step = { state: ClockState; out: WorkSegment[] }

const seg = (s: ClockState, kind: WorkKind, start: number, end: number, version: string): WorkSegment[] =>
  end - start >= MIN_MS ? [{ phase: s.phase, kind, start, end, version }] : []

/** 今数えている分を閉じる（終わりの時刻は種類で決める） */
function close(s: ClockState, now: number, version: string): Step {
  const o = s.open
  if (!o) return { state: s, out: [] }
  const end = o.kind === 'work' ? (now - s.last > IDLE_MS ? s.last : now)
    : o.kind === 'away' ? Math.min(now, o.start + AWAY_CAP_MS)
      : now
  return { state: { ...s, open: null }, out: seg(s, o.kind, o.start, Math.max(o.start, end), version) }
}

/** 閉じてから、新しく数え始める */
function reopen(s: ClockState, now: number, kind: WorkKind, version: string): Step {
  const c = close(s, now, version)
  return { state: { ...c.state, open: { kind, start: now }, last: kind === 'work' ? now : c.state.last }, out: c.out }
}

/** 何もないときに数え始める種類（処理中なら処理待ち） */
const idleKind = (s: ClockState): WorkKind => (s.waiting ? 'wait' : 'work')

/** 操作した（キー・クリック・ホイール） */
export function activity(s: ClockState, now: number, version: string): Step {
  if (s.hidden || s.stopped) return { state: s, out: [] }
  if (!s.open) return reopen(s, now, idleKind(s), version)
  // 2分を過ぎてから操作した（時計が止まる前に、ここに来た）：前の分を最後の操作で閉じて、数え直す
  if (s.open.kind === 'work' && now - s.last > IDLE_MS) return reopen(s, now, 'work', version)
  if (s.open.kind === 'away') return reopen(s, now, idleKind(s), version)
  return { state: { ...s, last: now }, out: [] }
}

/** 段階（タブ）が変わった。押して移ったので、操作として数え始める */
export function setPhase(s: ClockState, phase: WorkPhase, now: number, version: string): Step {
  if (phase === s.phase) return { state: s, out: [] }
  const c = close(s, now, version)
  const next = { ...c.state, phase }
  if (next.hidden || next.stopped) return { state: next, out: c.out }
  const r = reopen(next, now, idleKind(next), version)
  return { state: r.state, out: [...c.out, ...r.out] }
}

/** アプリの処理が始まった／終わった */
export function setWaiting(s: ClockState, waiting: boolean, now: number, version: string): Step {
  if (waiting === s.waiting) return { state: s, out: [] }
  const next = { ...s, waiting }
  if (next.stopped) return { state: next, out: [] }
  if (waiting) {
    // 処理が始まったら、タブを隠していても待ち時間として数える
    return reopen(next, now, 'wait', version)
  }
  // 処理が終わった：見ていれば操作として数え続ける（終わったのを見て次の操作をするので）。隠していれば止める
  if (next.hidden) {
    if (next.phase === 'ai') return reopen(next, now, 'away', version)
    return close(next, now, version)
  }
  return reopen(next, now, 'work', version)
}

/** タブを隠した／見えるようになった */
export function setHidden(s: ClockState, hidden: boolean, now: number, version: string): Step {
  if (hidden === s.hidden) return { state: s, out: [] }
  const next = { ...s, hidden }
  if (next.stopped) return { state: next, out: [] }
  if (hidden) {
    if (next.waiting) return { state: next, out: [] }
    if (next.phase === 'ai' && next.open) return reopen(next, now, 'away', version)
    return close(next, now, version)
  }
  // 戻ってきた：操作として数え始める
  return reopen(next, now, idleKind(next), version)
}

/** 1秒ごとに呼ぶ：2分操作がなければ止める・ほかの画面が10分を過ぎたら止める・ときどき書き出す */
export function tick(s: ClockState, now: number, version: string): Step {
  const o = s.open
  if (!o) return { state: s, out: [] }
  if (o.kind === 'work' && now - s.last > IDLE_MS) return close(s, now, version)
  if (o.kind === 'away' && now - o.start > AWAY_CAP_MS) return close(s, now, version)
  if (now - o.start < CHECKPOINT_MS) return { state: s, out: [] }
  // 書き出して、続きから数える（操作は最後に操作した時刻まで。ほかの画面は、上限を数えるために続けて持つ）
  if (o.kind === 'work') return { state: { ...s, open: { kind: 'work', start: s.last } }, out: seg(s, 'work', o.start, s.last, version) }
  if (o.kind === 'wait') return { state: { ...s, open: { kind: 'wait', start: now } }, out: seg(s, 'wait', o.start, now, version) }
  return { state: s, out: [] }
}

/** 先生が時計を止めた：今数えている分を書き出し、「再開」まで数えない */
export function stop(s: ClockState, now: number, version: string): Step {
  if (s.stopped) return { state: s, out: [] }
  const c = close(s, now, version)
  return { state: { ...c.state, stopped: true }, out: c.out }
}

/** 先生が時計を再開した：押したところから数え始める */
export function resume(s: ClockState, now: number, version: string): Step {
  if (!s.stopped) return { state: s, out: [] }
  const next = { ...s, stopped: false }
  if (next.hidden) return { state: next, out: [] }
  return reopen(next, now, idleKind(next), version)
}

/** 今数えている分を、すべて書き出して止める（テストを切りかえるとき・タブを閉じるとき） */
export const flush = (s: ClockState, now: number, version: string): Step => close(s, now, version)

/** 今数えている分の長さ（画面の時計に足す。止まっていれば 0） */
export function pendingMs(s: ClockState, now: number): number {
  const o = s.open
  if (!o) return 0
  if (o.kind === 'work') return Math.max(0, (now - s.last > IDLE_MS ? s.last : now) - o.start)
  if (o.kind === 'away') return Math.max(0, Math.min(now, o.start + AWAY_CAP_MS) - o.start)
  return Math.max(0, now - o.start)
}

/** 時計が動いているか（操作がなく止まっている・何も数えていないときは false） */
export const running = (s: ClockState, now: number) => !!s.open && !(s.open.kind === 'work' && now - s.last > IDLE_MS)

/** 記録に足す（続いている同じ段階・種類・版の記録は1つにまとめる） */
export function appendWork(log: WorkSegment[] | undefined, add: WorkSegment[]): WorkSegment[] {
  const out = [...(log ?? [])]
  for (const a of add) {
    const prev = out[out.length - 1]
    if (prev && prev.phase === a.phase && prev.kind === a.kind && prev.version === a.version && a.start - prev.end <= 1000 && a.start >= prev.start) {
      out[out.length - 1] = { ...prev, end: Math.max(prev.end, a.end) }
    } else out.push(a)
  }
  return out
}

export type KindTotals = Record<WorkKind, number>
const zero = (): KindTotals => ({ work: 0, wait: 0, away: 0 })
export const sumKinds = (t: KindTotals) => t.work + t.wait + t.away

export interface WorkSummary {
  /** 段階ごとの時間（ミリ秒） */
  byPhase: Record<WorkPhase, KindTotals>
  total: KindTotals
  /** 版ごとの合計（記録に出てきた順） */
  byVersion: { version: string; total: KindTotals }[]
  /** 記録の始めと終わり（記録がなければ null） */
  first: number | null
  last: number | null
}

export function summarizeWork(log: WorkSegment[] | undefined): WorkSummary {
  const byPhase = Object.fromEntries(PHASES.map(p => [p.id, zero()])) as Record<WorkPhase, KindTotals>
  const total = zero()
  const versions = new Map<string, KindTotals>()
  let first: number | null = null, last: number | null = null
  for (const s of log ?? []) {
    const d = Math.max(0, s.end - s.start)
    if (!byPhase[s.phase]) continue
    byPhase[s.phase][s.kind] += d
    total[s.kind] += d
    if (!versions.has(s.version)) versions.set(s.version, zero())
    versions.get(s.version)![s.kind] += d
    first = first === null ? s.start : Math.min(first, s.start)
    last = last === null ? s.end : Math.max(last, s.end)
  }
  return { byPhase, total, byVersion: [...versions].map(([version, t]) => ({ version, total: t })), first, last }
}

export interface WorkRow { label: string; t: KindTotals; total: number }

/** 表の行：時間のあった段階と、最後に合計（画面の表と Excel で同じものを使う） */
export function workRows(sum: WorkSummary): WorkRow[] {
  const rows = PHASES.map(p => ({ label: p.label, t: sum.byPhase[p.id], total: sumKinds(sum.byPhase[p.id]) })).filter(r => r.total > 0)
  return rows.length ? [...rows, { label: '合計', t: sum.total, total: sumKinds(sum.total) }] : []
}

/** 12:34（1時間を超えたら 1:02:03） */
export function formatClock(ms: number): string {
  const sec = Math.floor(Math.max(0, ms) / 1000)
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

/** 1時間2分 / 5分30秒 / 40秒（表や Excel の説明に） */
export function formatDuration(ms: number): string {
  // 10秒より短いとき（採点1欄あたりなど）は、比べられるように小数1けたまで
  if (ms < 9950) return `${(Math.max(0, ms) / 1000).toFixed(1).replace(/\.0$/, '')}秒`
  const sec = Math.round(Math.max(0, ms) / 1000)
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60
  if (h) return `${h}時間${m}分`
  if (m) return s ? `${m}分${s}秒` : `${m}分`
  return `${s}秒`
}
