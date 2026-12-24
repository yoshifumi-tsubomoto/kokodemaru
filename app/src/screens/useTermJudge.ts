// 理科用語の問題：AI の読み取りと、端末で調べた「字が書かれているか」から、答案ごとの採点の候補を作る
import { useEffect, useState } from 'react'
import { aiKey, judgeTerm, normalizeTerm, suspectByInk, SUSPECT_NOTE, type AiReading, type TermJudgement } from '../core/term'
import { isMulti, judgeSymbols, symbolsOf } from '../core/multi'
import type { Question } from '../core/types'
import { judgeExplain } from '../core/explain'
import { capLevel } from '../core/diagnose'
import type { Project } from '../state/project'
import { loadInkAmounts, loadInkBlanks } from '../scan/inkFeatures'

/** 答案・問題ごとの「何も書かれていない」（aiKey → 白紙か）。計算が済むまでは null */
export function useInkBlanks(project: Project, qnos: number[]): Map<string, boolean> | null {
  const { sheets, croppedWith, template } = project
  const [blanks, setBlanks] = useState<Map<string, boolean> | null>(null)
  const qkey = qnos.join(',')
  useEffect(() => {
    const qs = (template?.questions ?? []).filter(q => qnos.includes(q.no))
    if (!qs.length || !template) { setBlanks(new Map()); return }
    let cancelled = false
    const ids = sheets.map(s => s.id)
    // 解答欄に印刷された記号は除いて調べる
    Promise.all(qs.map(q => loadInkBlanks(ids, q, template).then(bs => bs.map((b, i) => [aiKey(ids[i], q.no), b] as const))))
      .then(list => { if (!cancelled) setBlanks(new Map(list.flat())) })
      .catch(() => { if (!cancelled) setBlanks(new Map()) })
    return () => { cancelled = true }
    // qnos は中身（qkey）で比べる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qkey, sheets, croppedWith, template])
  return blanks
}

/** その問題の、答案ごとの採点の候補。AI の読み取りがない答案は、白紙なら無答、そうでなければ入らない */
export function judgeQuestion(
  readings: Record<string, AiReading> | undefined, q: Question, sheetIds: string[], blanks: Map<string, boolean> | null,
): Map<string, TermJudgement> {
  const out = new Map<string, TermJudgement>()
  for (const id of sheetIds) {
    const key = aiKey(id, q.no)
    const r = readings?.[key]
    if (r && q.kind === 'explain') { if (!r.text.trim()) out.set(id, judgeTerm(q, r, blanks?.get(key))); continue }
    if (r && isMulti(q)) out.set(id, judgeMultiReading(q, r, blanks?.get(key)))
    else if (r) out.set(id, judgeTerm(q, r, blanks?.get(key)))
    else if (blanks?.get(key) === true) out.set(id, { suggest: 'wrong', level: 'high', text: '', note: '何も書かれていない（端末で判定。AIには送っていない）' })
  }
  return out
}

/** その問題に AI の読み取りが1つでもあるか */
export function hasAiReading(readings: Record<string, AiReading> | undefined, qno: number, sheetIds: string[]): boolean {
  return !!readings && sheetIds.some(id => readings[aiKey(id, qno)])
}

/** 記号を順不同で複数答える問題の、Gemini の読み取りからの候補 */
export function judgeMultiReading(q: Question, r: AiReading, inkBlank?: boolean): TermJudgement {
  const labels = symbolsOf(r.text, q.choices)
  // 選択肢の記号と区切り以外の文字が読み取られていたら、自信を下げる
  const other = r.text.normalize('NFKC').replace(/[・、,，\sと]/g, '').length > labels.length
  if (!labels.length && inkBlank === false) return judgeSymbols(q, [], 'low', 'AIは記号を読み取れなかったが、何か書かれている')
  return judgeSymbols(q, labels, other || /[?？]/.test(r.text) ? 'low' : r.conf, other ? '記号以外の文字がある' : undefined)
}

/** 答案・問題ごとの、解答欄に書かれた字の量（aiKey → 黒の画素の数）。計算が済むまでは null */
export function useInkAmounts(project: Project, qnos: number[]): Map<string, number> | null {
  const { sheets, croppedWith, template } = project
  const [amounts, setAmounts] = useState<Map<string, number> | null>(null)
  const qkey = qnos.join(',')
  useEffect(() => {
    const qs = (template?.questions ?? []).filter(q => qnos.includes(q.no))
    if (!qs.length || !template) { setAmounts(new Map()); return }
    let cancelled = false
    const ids = sheets.map(s => s.id)
    Promise.all(qs.map(q => loadInkAmounts(ids, q, template).then(ns => ns.map((n, i) => [aiKey(ids[i], q.no), n] as const))))
      .then(list => { if (!cancelled) setAmounts(new Map(list.flat())) })
      .catch(() => { if (!cancelled) setAmounts(new Map()) })
    return () => { cancelled = true }
    // qnos は中身（qkey）で比べる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qkey, sheets, croppedWith, template])
  return amounts
}

/** その問題で、読み取りがあるのに書かれている量が見合わない答案のキー（aiKey） */
export function suspectKeys(readings: Record<string, AiReading> | undefined, q: Question, questions: Question[], sheetIds: string[], amounts: Map<string, number> | null,
  confirmed?: string[]): Set<string> {
  if (!readings) return new Set()
  const ok = new Set(confirmed ?? [])
  const keys = sheetIds.map(id => aiKey(id, q.no)).filter(k => readings[k] && !ok.has(k))
  const out = amounts
    ? suspectByInk(keys.map(k => ({ key: k, text: readings[k].text, ink: amounts.get(k) })), q.kind === 'explain' || q.kind === 'term')
    : new Set<string>()
  // 読み取りが、この問題の正答ではなく、別の問題の正答とそっくり同じ（Gemini が隣の画像と取り違えたときに起こる）
  const own = normalizeTerm(q.answer)
  const others = new Set(questions.filter(x => x.no !== q.no).map(x => normalizeTerm(x.answer)).filter(a => a.length >= 3 && a !== own))
  for (const k of keys) if (others.has(normalizeTerm(readings[k].text))) out.add(k)
  return out
}

/** 疑わしい読み取りの候補は、自信なしにして理由を出す */
export function markSuspect(j: TermJudgement): TermJudgement {
  return { ...j, level: 'low', note: j.note ? `${SUSPECT_NOTE}　${j.note}` : SUSPECT_NOTE }
}

/**
 * 精度の評価に使う、答案ごとの採点の候補（採点画面と同じ作り方：疑わしい読み取りは自信なし、自信ありを当てにしない問題は自信を下げる）
 */
export function judgesForDiag(project: Project, q: Question, ids: string[], blanks: Map<string, boolean> | null, amounts: Map<string, number> | null): Map<string, TermJudgement> {
  const readings = project.aiReadings
  let out: Map<string, TermJudgement>
  if (q.kind === 'explain') {
    out = new Map()
    for (const id of ids) {
      const key = aiKey(id, q.no)
      const e = project.aiEvals?.[key], r = readings?.[key]
      if (e) out.set(id, judgeExplain(q, e))
      else if (r && !r.text.trim()) out.set(id, judgeTerm(q, r, blanks?.get(key)))
    }
  } else if (isMulti(q)) {
    out = new Map()
    for (const id of ids) { const r = readings?.[aiKey(id, q.no)]; if (r) out.set(id, judgeMultiReading(q, r, blanks?.get(aiKey(id, q.no)))) }
  } else {
    out = new Map([...judgeQuestion(readings, q, ids, blanks)].filter(([id]) => readings?.[aiKey(id, q.no)]))
  }
  const suspect = suspectKeys(readings, q, project.template?.questions ?? [], ids, amounts, project.aiConfirmed)
  for (const [id, j] of out) {
    let v = suspect.has(aiKey(id, q.no)) ? markSuspect(j) : j
    if (q.aiDistrust) v = capLevel(v)
    out.set(id, v)
  }
  return out
}
