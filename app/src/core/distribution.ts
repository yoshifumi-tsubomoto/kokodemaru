// 得点の分布（度数分布）。個人が特定されないよう、下の方の階級は合計が minCount 人以上になるまでまとめる

export interface Bin {
  /** この階級の得点の範囲（from 以上 to 以下） */
  from: number
  to: number
  count: number
}

/**
 * 得点を満点の1/binCount ずつの階級に分け、いちばん下の階級が minCount 人未満なら、
 * minCount 人以上になるまで上の階級とまとめる（全員分がまとまってしまうこともある）
 */
export function distribution(totals: number[], max: number, binCount = 10, minCount = 3): Bin[] {
  if (max <= 0) return []
  const width = Math.max(1, Math.ceil(max / binCount))
  const bins: Bin[] = []
  for (let from = 0; from < max; from += width) bins.push({ from, to: from + width - 1, count: 0 })
  bins[bins.length - 1].to = max // いちばん上の階級は満点まで
  // 満点ちょうどは最後の階級に入れる
  for (const t of totals) {
    const i = Math.min(bins.length - 1, Math.max(0, Math.floor(t / width)))
    bins[i].count++
  }
  while (bins.length > 1 && bins[0].count < minCount) {
    const [a, b] = bins.splice(0, 2)
    bins.unshift({ from: a.from, to: b.to, count: a.count + b.count })
  }
  return bins
}

/** その得点が入る階級の番号 */
export function binIndex(bins: Bin[], total: number): number {
  const i = bins.findIndex(b => total >= b.from && total <= b.to)
  return i >= 0 ? i : bins.length - 1
}
