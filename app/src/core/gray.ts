// グレースケール画像と2値化の基本処理（ブラウザ・Node共通）

export interface GrayImage {
  width: number
  height: number
  data: Uint8Array // 0=黒, 255=白
}

export function rgbaToGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height)
  for (let i = 0, j = 0; j < data.length; i += 4, j++) {
    data[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8
  }
  return { width, height, data }
}

/** 大津の方法でしきい値を決める。紙の白と罫線・文字の黒を分ける */
export function otsuThreshold(img: GrayImage): number {
  const hist = new Array<number>(256).fill(0)
  const d = img.data
  for (let i = 0; i < d.length; i++) hist[d[i]]++
  const total = img.data.length
  let sumAll = 0
  for (let t = 0; t < 256; t++) sumAll += t * hist[t]
  let sumB = 0, wB = 0, best = 0, bestT = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += t * hist[t]
    const mB = sumB / wB, mF = (sumAll - sumB) / wF
    const between = wB * wF * (mB - mF) ** 2
    if (between > best) { best = between; bestT = t }
  }
  return bestT
}

/** 黒=1 のビットマップ */
export interface BinImage {
  width: number
  height: number
  data: Uint8Array
}

export function binarize(img: GrayImage, threshold = otsuThreshold(img)): BinImage {
  const data = new Uint8Array(img.width * img.height)
  for (let i = 0; i < data.length; i++) data[i] = img.data[i] < threshold ? 1 : 0
  return { width: img.width, height: img.height, data }
}
