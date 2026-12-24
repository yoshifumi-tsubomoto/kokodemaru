// 版ごとの「変わったこと」（src/changelog.json）を、版の番号で選び出す

export interface ChangeEntry { version: string; date: string; notes: string[] }

/** 版の番号をくらべる（1.10.0 は 1.9.0 より新しい）。a が新しければ正、同じなら 0 */
export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** from より新しく、to まで（to を含む）の版の変わったこと。新しい版から順に */
export function changesBetween(log: ChangeEntry[], from: string, to: string): ChangeEntry[] {
  return log
    .filter(e => compareVersion(e.version, from) > 0 && compareVersion(e.version, to) <= 0)
    .sort((a, b) => compareVersion(b.version, a.version))
}
