// 記号を順不同で複数答える問題の読み取り（採点画面で使う）。すべて端末の中で計算し、画像や結果を外へは送らない。
// 字を縦の切れ目で1文字ずつに分け、記号問題と同じ学習済みネットで1文字ずつ読む
import { useEffect, useState } from 'react'
import { readGlyph, type GlyphModel } from '../core/glyph'
import { isMulti } from '../core/multi'
import type { Conf } from '../core/term'
import type { Question } from '../core/types'
import type { Project } from '../state/project'
import { segmentGlyphsOf } from '../scan/inkFeatures'
import { loadModel } from './useSymbolReader'

export interface MultiReading { labels: string[]; level: Conf; note?: string }

const WORST: Record<Conf, number> = { high: 0, mid: 1, low: 2 }

/** その問題の、答案ごとの読み取り（読み終わるまでは null） */
export function useMultiReader(project: Project, q: Question | null): Map<string, MultiReading> | null {
  const { sheets, template, croppedWith } = project
  const [model, setModel] = useState<GlyphModel | null>(null)
  const [res, setRes] = useState<{ qno: number; map: Map<string, MultiReading> } | null>(null)
  const multi = !!q && isMulti(q)

  useEffect(() => {
    if (!multi || model) return
    loadModel().then(setModel).catch(() => { /* 読めなくても手での採点は続けられる */ })
  }, [multi, model])

  useEffect(() => {
    if (!q || !multi || !model || !template) return
    let cancelled = false
    Promise.all(sheets.map(s => segmentGlyphsOf(s.id, q, template).catch(() => null))).then(list => {
      if (cancelled) return
      const map = new Map<string, MultiReading>()
      list.forEach((glyphs, i) => {
        if (!glyphs) return
        const reads = glyphs.map(g => readGlyph(model, g, q.choices))
        const labels = [...new Set(reads.map(r => r.label).filter(Boolean))]
        let level: Conf = reads.reduce<Conf>((w, r) => (WORST[r.level] > WORST[w] ? r.level : w), 'high')
        let note: string | undefined
        // 同じ記号を2回読んだ（区切り方の誤りかもしれない）
        if (labels.length < reads.filter(r => r.label).length) { level = level === 'high' ? 'mid' : level; note = '同じ記号が2つある' }
        map.set(sheets[i].id, { labels, level, note })
      })
      setRes({ qno: q.no, map })
    })
    return () => { cancelled = true }
  }, [q, multi, model, template, sheets, croppedWith])

  return res && q && res.qno === q.no ? res.map : null
}
