// ETL文字データベース（産総研）の M-Type（ETL1・ETL6）を読む（開発用）。
// データは再配布禁止なので、リポジトリには入れない（teggakifonts/ は .gitignore で除外）。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const ETL_W = 64, ETL_H = 63
const REC = 2052

export interface EtlSample {
  /** 字の濃さ（0〜1、1が黒）。64×63 */
  ink: Float32Array
  /** 用紙の番号（書いた人の見分けに使う） */
  sheet: number
}

/** JIS X 0201 の1バイトを文字に（半角カタカナは全角に） */
function jisChar(b: number): string {
  if (b >= 0xa6 && b <= 0xdd) return String.fromCharCode(b + 0xfec0).normalize('NFKC')
  if (b >= 0x20 && b < 0x7f) return String.fromCharCode(b)
  return ''
}

/** フォルダの中の ETL1C_xx／ETL6C_xx をすべて読み、文字ごとにまとめる（wanted の文字だけ） */
export function readEtl(dir: string, wanted: Set<string>, prefix: string): Map<string, EtlSample[]> {
  const out = new Map<string, EtlSample[]>()
  for (const f of readdirSync(dir).filter(n => /C_\d+$/.test(n)).sort()) {
    const buf = readFileSync(join(dir, f))
    for (let off = 0; off + REC <= buf.length; off += REC) {
      const ch = jisChar(buf[off + 6])
      if (!wanted.has(ch)) continue
      if (buf[off + 8] >= 2) continue // 字の写りが悪いもの（評価 2・3）は使わない
      const ink = new Float32Array(ETL_W * ETL_H)
      let mx = 0
      for (let i = 0; i < ETL_W * ETL_H; i++) {
        const byte = buf[off + 32 + (i >> 1)]
        const v = i & 1 ? byte & 15 : byte >> 4
        ink[i] = v
        if (v > mx) mx = v
      }
      // 地の濃さ（いちばん多い値）を0に、いちばん濃いところを1にそろえる
      const hist = new Array<number>(16).fill(0)
      for (const v of ink) hist[v]++
      const bg = hist.indexOf(Math.max(...hist))
      const span = Math.max(1, mx - bg)
      for (let i = 0; i < ink.length; i++) ink[i] = Math.max(0, Math.min(1, (ink[i] - bg) / span))
      const sheet = buf.readUInt16BE(off + 4)
      const list = out.get(ch) ?? []
      list.push({ ink, sheet: sheet + (prefix === 'ETL6' ? 100000 : 0) })
      out.set(ch, list)
    }
  }
  return out
}
