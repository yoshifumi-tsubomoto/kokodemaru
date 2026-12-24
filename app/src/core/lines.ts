// 傾きのない画像（Wordから作ったPDFや、位置補正済みの答案）から罫線を検出する
import type { BinImage } from './gray'

export interface HLine { y: number; x1: number; x2: number; thickness: number }
export interface VLine { x: number; y1: number; y2: number; thickness: number }

interface Run { pos: number; a: number; b: number }

/** 1行（または1列）ごとに、短い切れ目を許して黒の連続区間を集める */
function collectRuns(
  len: number, count: number, at: (line: number, i: number) => number,
  minLen: number, maxGap: number,
): Run[] {
  const runs: Run[] = []
  for (let line = 0; line < count; line++) {
    let start = -1, lastDark = -1
    for (let i = 0; i <= len; i++) {
      const dark = i < len && at(line, i) === 1
      if (dark) {
        if (start < 0) start = i
        lastDark = i
      } else if (start >= 0 && i - lastDark > maxGap) {
        if (lastDark - start + 1 >= minLen) runs.push({ pos: line, a: start, b: lastDark })
        start = -1
      }
    }
  }
  return runs
}

/** 隣り合う行の区間を1本の線（太さあり）にまとめる */
function mergeRuns(runs: Run[]): { pos: number; a: number; b: number; thickness: number }[] {
  runs.sort((p, q) => p.pos - q.pos || p.a - q.a)
  const groups: { first: number; last: number; a: number; b: number }[] = []
  let active: typeof groups = []
  let activePos = -1
  for (const r of runs) {
    if (r.pos !== activePos) {
      active = active.filter(g => r.pos - g.last <= 1)
      activePos = r.pos
    }
    const g = active.find(g => r.a <= g.b && r.b >= g.a)
    if (g) {
      g.last = r.pos
      g.a = Math.min(g.a, r.a)
      g.b = Math.max(g.b, r.b)
    } else {
      const ng = { first: r.pos, last: r.pos, a: r.a, b: r.b }
      groups.push(ng)
      active.push(ng)
    }
  }
  return groups.map(g => ({ pos: (g.first + g.last) / 2, a: g.a, b: g.b, thickness: g.last - g.first + 1 }))
}

export function detectHLines(bin: BinImage, minLen: number, maxGap = 1): HLine[] {
  const { width, height, data } = bin
  const runs = collectRuns(width, height, (y, x) => data[y * width + x], minLen, maxGap)
  return mergeRuns(runs).map(l => ({ y: l.pos, x1: l.a, x2: l.b, thickness: l.thickness }))
}

export function detectVLines(bin: BinImage, minLen: number, maxGap = 1): VLine[] {
  const { width, height, data } = bin
  const runs = collectRuns(height, width, (x, y) => data[y * width + x], minLen, maxGap)
  return mergeRuns(runs).map(l => ({ x: l.pos, y1: l.a, y2: l.b, thickness: l.thickness }))
}
