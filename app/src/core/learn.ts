// 自信の付け方を、先生の採点から学ぶ。
// AI の読み取りを「自信の段 × 正答とぴったり同じか」の組に分け、先生の採点と合った件数を数える。
// 件数が十分たまり、ほぼいつも合っている組は自信ありに上げ、自信ありでも当てにならない組は下げる。
// 上げるのは「正答とぴったり同じ」の組だけ（AI は正答を知らずに読むので、たまたま正答と一致することはまずない。
// 正答と違う読み取りには、正しい答えの読み落としが混ざるので上げない）。
// 覚えるのは組ごとの件数だけで、生徒の情報・答案の画像・答えの文字は入らない
import { aiKey, judgeTerm, type AiReading, type Conf, type TermJudgement } from './term'
import { TRUST } from './diagnose'
import type { Template } from './types'
import type { Marks } from './grading'

/** 組ごとの件数（n：先生が採点した数、agree：AI の候補と先生の採点が合った数） */
export interface Stat { n: number; agree: number }
export type Stats = Record<string, Stat>

/** 学習の組の名前（今は「正答とぴったり同じ」の組だけ） */
export const bucketOf = (level: Conf) => `exact:${level}`
export const BUCKET_LABEL: Record<string, string> = {
  'exact:high': '自信あり・正答とぴったり同じ',
  'exact:mid': '少し迷う・正答とぴったり同じ',
  'exact:low': '自信なし・正答とぴったり同じ',
}

/** 合った割合の、件数の少なさを見込んだ幅（ウィルソンの方法、95%） */
export function wilson(agree: number, n: number, z = 1.96): { lo: number; hi: number } {
  if (!n) return { lo: 0, hi: 1 }
  const p = agree / n, z2 = z * z
  const c = p + z2 / (2 * n), d = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n), e = 1 + z2 / n
  return { lo: (c - d) / e, hi: (c + d) / e }
}

/** 上げる：低めに見積もっても TRUST 以上。下げる：自信ありの組が、高めに見積もっても TRUST に届かない（MIN_DOWN 件以上） */
const MIN_DOWN = 20

export type Decision = 'up' | 'down'

/** 組ごとの決め方 */
export function decide(stats: Stats): Map<string, Decision> {
  const out = new Map<string, Decision>()
  for (const level of ['mid', 'low'] as Conf[]) {
    const s = stats[bucketOf(level)]
    if (s && wilson(s.agree, s.n).lo >= TRUST) out.set(bucketOf(level), 'up')
  }
  const h = stats[bucketOf('high')]
  if (h && h.n >= MIN_DOWN && wilson(h.agree, h.n).hi < TRUST) out.set(bucketOf('high'), 'down')
  return out
}

/** 学習の結果を、候補に当てはめる（正答とぴったり同じ〇候補だけ） */
export function applyLearning(j: TermJudgement, decisions: Map<string, Decision>, stats: Stats): TermJudgement {
  if (j.suggest !== 'correct' || j.partial !== undefined) return j
  const b = bucketOf(j.level)
  const d = decisions.get(b)
  if (!d) return j
  const s = stats[b]
  const rate = s ? `これまで${s.n}件中${s.agree}件が先生の採点と一致` : ''
  return d === 'up'
    ? { ...j, level: 'high', learned: 'up', note: [j.note, `学習で自信ありに上げた（${rate}）`].filter(Boolean).join('　') }
    : { ...j, level: 'mid', learned: 'down', note: [j.note, `学習で自信を下げた（${rate}）`].filter(Boolean).join('　') }
}

/**
 * このテストの件数：用語の問題で、AI の読み取りがあり、先生が採点した答案を数える。
 * 候補は採点画面と同じ judgeTerm で作る（学習で変える前の自信）。自動で採点したものは自信ありの組なので、上げる組には入らない
 */
export function collectStats(template: Template | null, readings: Record<string, AiReading> | undefined, marks: Marks, sheetIds: string[]): Stats {
  const out: Stats = {}
  if (!template || !readings) return out
  for (const q of template.questions) {
    if (q.kind !== 'term') continue
    for (const id of sheetIds) {
      const r = readings[aiKey(id, q.no)]
      const m = marks[id]?.[q.no]
      if (!r || !m || !r.text.trim()) continue
      const j = judgeTerm(q, r)
      if (j.suggest !== 'correct') continue
      const b = bucketOf(j.level)
      const s = (out[b] ??= { n: 0, agree: 0 })
      s.n++
      if (m.result === 'correct') s.agree++
    }
  }
  return out
}

/** 組ごとの件数を足し合わせる */
export function addStats(...list: (Stats | undefined)[]): Stats {
  const out: Stats = {}
  for (const st of list) for (const [k, v] of Object.entries(st ?? {})) {
    const s = (out[k] ??= { n: 0, agree: 0 })
    s.n += v.n
    s.agree += v.agree
  }
  return out
}

/** 端末に残すときの名前（IndexedDB のキー。バックアップのファイルにも入れる） */
export const LEARN_KEY = 'confidenceLearning'

/** 端末に残す形：テストごとの件数（同じテストを採点し直しても二重に数えない）と、学習を使うか */
export interface LearnStore { enabled: boolean; tests: Record<string, Stats> }
export const emptyLearnStore = (): LearnStore => ({ enabled: true, tests: {} })

/** 2つの端末の分を合わせる（バックアップを読み込むとき。同じテストは、件数の多い方を使う） */
export function mergeLearnStore(now: LearnStore, other: LearnStore): LearnStore {
  const tests: Record<string, Stats> = { ...other.tests }
  const total = (s: Stats) => Object.values(s).reduce((n, v) => n + v.n, 0)
  for (const [k, s] of Object.entries(now.tests)) if (!tests[k] || total(s) >= total(tests[k])) tests[k] = s
  return { enabled: now.enabled, tests }
}
