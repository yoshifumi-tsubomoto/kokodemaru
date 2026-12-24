// スキャン画像を、正答例と同じ位置・大きさにそろえた画像へ変換する（射影変換＋双一次補間）

export interface RgbaImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** H: 出力画像（テンプレート座標の画素）→ 元画像（スキャンの画素）への変換 */
export function warpImage(src: RgbaImage, H: number[], outW: number, outH: number): RgbaImage {
  const out = new Uint8ClampedArray(outW * outH * 4)
  const { width: W, height: Hh, data } = src
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H
  for (let y = 0; y < outH; y++) {
    // 1行の中では x だけが変わるので、分子・分母を足し算で更新する（高速化）
    let nx = h1 * y + h2, ny = h4 * y + h5, nw = h7 * y + h8
    for (let x = 0; x < outW; x++, nx += h0, ny += h3, nw += h6) {
      const px = nx / nw, py = ny / nw
      const o = (y * outW + x) * 4
      const x0 = Math.floor(px), y0 = Math.floor(py)
      if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= Hh) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255
        continue
      }
      const fx = px - x0, fy = py - y0
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy
      const i00 = (y0 * W + x0) * 4, i10 = i00 + 4, i01 = i00 + W * 4, i11 = i01 + 4
      out[o] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11
      out[o + 1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11
      out[o + 2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11
      out[o + 3] = 255
    }
  }
  return { width: outW, height: outH, data: out }
}
