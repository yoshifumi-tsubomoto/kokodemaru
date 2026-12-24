// スキャンした用紙の向きを直す（90°単位）。横向きに置いてスキャンした解答用紙・正答例・答案に使う

/** 時計回りに quarter×90° 回す。channels：1画素の値の数（濃淡は1、RGBA は4） */
export function rotateImage<T extends Uint8Array | Uint8ClampedArray>(
  src: { width: number; height: number; data: T }, quarter: number, channels: number,
): { width: number; height: number; data: T } {
  const q = ((quarter % 4) + 4) % 4
  const { width: w, height: h, data } = src
  if (q === 0) return src
  const W = q === 2 ? w : h, H = q === 2 ? h : w
  const out = new (data.constructor as new (n: number) => T)(W * H * channels)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 元の (x, y) が、回したあとのどこに来るか
      const nx = q === 1 ? h - 1 - y : q === 2 ? w - 1 - x : y
      const ny = q === 1 ? x : q === 2 ? h - 1 - y : w - 1 - x
      const s = (y * w + x) * channels, d = (ny * W + nx) * channels
      for (let c = 0; c < channels; c++) out[d + c] = data[s + c]
    }
  }
  return { width: W, height: H, data: out }
}
