// 記号問題の読み取り（採点画面で使う）。すべて端末の中で計算し、画像や結果を外へは送らない。
// 見本：このテストで先生が〇をつけた答案（正答の字）と、読み取りを直した答案。
// 見本はテストごとに端末に保存し、ほかのテストの読み取りにも使う（使うほどその学校の字に合う）
import { useCallback, useEffect, useMemo, useState } from 'react'
import { decodeModel, forward, readGlyph, unitHidden, type Exemplar, type Glyph, type GlyphModel, type GlyphModelFile, type Reading } from '../core/glyph'
import { getMark } from '../core/grading'
import { testKeyOf } from '../core/annotations'
import type { Question } from '../core/types'
import { readingKey, type Project } from '../state/project'
import type { AiReading } from '../core/term'
import { glyphOf, glyphOfQuestion } from '../scan/inkFeatures'
import { kvGet, kvSet } from '../store/db'

/** 端末に保存する見本（テストの見分け → 見本） */
type StoredExemplars = Record<string, { label: string; h: number[] }[]>
const STORE_KEY = 'glyphExemplars'
/** ほかのテストの見本は、文字ごとに新しいものからこの数まで使う */
const PER_LABEL = 40
const PER_TEST = 300

/** 隠れ層の値（見本にするとき使う）。読み取りのたびに計算し直さないよう覚えておく（ネットは1つだけなので字ごとに） */
const hiddenCache = new WeakMap<Glyph, Float32Array>()

let modelPromise: Promise<GlyphModel> | null = null
export function loadModel(): Promise<GlyphModel> {
  // 学習済みのネットは、記号問題を開いたときに初めて読み込む（アプリの起動を重くしない）
  modelPromise ??= import('../assets/glyph-model.json').then(m => decodeModel(m.default as unknown as GlyphModelFile))
  return modelPromise
}

/** 自動で読める問題か（正答が1文字で、選択肢がある） */
export function isReadable(q: Question): boolean {
  return q.kind === 'symbol' && [...q.answer].length === 1 && q.choices.length > 0
}

export interface SymbolReading extends Reading {
  /** 先生が直した読み取り */
  fixed?: boolean
  /** Claude の読み取り（端末の読み取りに自信がなく、送って読み直した欄） */
  ai?: boolean
}

/** Claude の読み取りを、記号の読み取りの形にする（選択肢の字が1つだけ含まれていれば、その字と読む） */
export function symbolFromAi(r: AiReading, choices: string[]): SymbolReading {
  const level = r.conf === 'high' ? 'high' : r.conf === 'mid' ? 'mid' : 'low'
  const text = r.text.replace(/[\s()（）「」]/g, '')
  if (!text) return { label: '', prob: 1, level, ai: true }
  if (choices.includes(text)) return { label: text, prob: 1, level, ai: true }
  const found = choices.filter(c => text.includes(c))
  if (found.length === 1) return { label: found[0], prob: 1, level: level === 'high' ? 'mid' : level, ai: true }
  return { label: text, prob: 0, level: 'low', ai: true }
}

export interface SymbolReader {
  ready: boolean
  /** その問題の、答案ごとの読み取り（計算が済んでいない答案は入らない） */
  readQuestion: (q: Question) => Map<string, SymbolReading>
}

/**
 * ai：Claude の読み取りがあれば、端末の読み取りの代わりに使う（AI読み取りを有効にしたとき）
 * enabled：false なら何も計算しない
 */
export function useSymbolReader(project: Project, { ai = false, enabled = true }: { ai?: boolean; enabled?: boolean } = {}): SymbolReader {
  const { template, sheets, marks, readings } = project
  const aiReadings = ai ? project.aiReadings : undefined
  const symbolQs = useMemo(() => (enabled ? (template?.questions ?? []).filter(isReadable) : []), [template, enabled])
  const testKey = useMemo(() => (template ? testKeyOf(template) : ''), [template])
  const [model, setModel] = useState<GlyphModel | null>(null)
  const [glyphs, setGlyphs] = useState<Map<string, Glyph>>(new Map())
  const [stored, setStored] = useState<StoredExemplars | null>(null)

  useEffect(() => {
    if (!symbolQs.length) return
    let cancelled = false
    loadModel().then(m => { if (!cancelled) setModel(m) }).catch(() => { /* 読めなくても手での採点は続けられる */ })
    kvGet<StoredExemplars>(STORE_KEY).then(s => { if (!cancelled) setStored(s ?? {}) }).catch(() => setStored({}))
    return () => { cancelled = true }
  }, [symbolQs.length])

  // 記号問題の全員分の特徴を取り出す（切り抜きを作り直したときもやり直す）
  useEffect(() => {
    if (!symbolQs.length) return
    let cancelled = false
    // 解答欄に印刷された文字（「最も少ないもの」など）は消してから読む
    const jobs = symbolQs.flatMap(q => sheets.map(s => ({ key: readingKey(s.id, q.no), p: template ? glyphOfQuestion(s.id, q, template) : glyphOf(s.id, q.no) })))
    Promise.all(jobs.map(j => j.p.catch(() => null))).then(list => {
      if (cancelled) return
      const m = new Map<string, Glyph>()
      list.forEach((g, i) => { if (g) m.set(jobs[i].key, g) })
      setGlyphs(m)
    })
    return () => { cancelled = true }
  }, [symbolQs, sheets, template, project.croppedWith])

  const hiddenOf = useCallback((g: Glyph) => {
    let h = hiddenCache.get(g)
    if (!h && model) { h = unitHidden(forward(model, g.vec).h); hiddenCache.set(g, h) }
    return h!
  }, [model])

  // このテストの見本：先生が直した読み取りと、〇をつけた答案（正答の字）
  const current = useMemo(() => {
    const list: (Exemplar & { key: string })[] = []
    if (!model) return list
    for (const q of symbolQs) {
      for (const s of sheets) {
        const key = readingKey(s.id, q.no)
        const g = glyphs.get(key)
        if (!g || g.blank) continue
        const label = readings?.[key] ?? (getMark(marks, s.id, q.no)?.result === 'correct' ? q.answer : undefined)
        if (label) list.push({ key, label, h: hiddenOf(g) })
      }
    }
    return list
  }, [model, symbolQs, sheets, glyphs, readings, marks, hiddenOf])

  // ほかのテストの見本（文字ごとに新しいものから）
  const others = useMemo(() => {
    const byLabel = new Map<string, Exemplar[]>()
    for (const [k, list] of Object.entries(stored ?? {}).reverse()) {
      if (k === testKey) continue
      for (const e of list) {
        const arr = byLabel.get(e.label) ?? []
        if (arr.length < PER_LABEL) { arr.push({ label: e.label, h: Float32Array.from(e.h) }); byLabel.set(e.label, arr) }
      }
    }
    return [...byLabel.values()].flat()
  }, [stored, testKey])

  // このテストの見本を端末に保存する（採点が落ち着いてから）
  useEffect(() => {
    if (!stored || !testKey || !model) return
    const t = setTimeout(() => {
      const list = current.slice(-PER_TEST).map(e => ({ label: e.label, h: [...e.h].map(v => Math.round(v * 1e4) / 1e4) }))
      const next = { ...stored }
      delete next[testKey]
      if (list.length) next[testKey] = list // 最後に入れる＝新しいテスト
      kvSet(STORE_KEY, next).catch(() => { /* 保存できなくても読み取りは続けられる */ })
    }, 3000)
    return () => clearTimeout(t)
  }, [current, stored, testKey, model])

  const readQuestion = useCallback((q: Question) => {
    const out = new Map<string, SymbolReading>()
    if (!model || !isReadable(q)) return out
    for (const s of sheets) {
      const key = readingKey(s.id, q.no)
      const fixed = readings?.[key]
      if (fixed !== undefined) { out.set(s.id, { label: fixed, prob: 1, level: 'high', fixed: true }); continue }
      const air = aiReadings?.[key]
      if (air) { out.set(s.id, symbolFromAi(air, q.choices)); continue }
      const g = glyphs.get(key)
      if (!g) continue
      // その答案自身は見本から除く（自分自身と比べると、いつも当たってしまうため）
      const ex = [...others, ...current.filter(e => e.key !== key)]
      out.set(s.id, readGlyph(model, g, q.choices, ex))
    }
    return out
  }, [model, sheets, glyphs, readings, aiReadings, current, others])

  return { ready: !!model && glyphs.size > 0, readQuestion }
}
