// スキャンした正答例・解答用紙の傾きを直す：外枠を見つけ、外枠が水平・垂直な長方形になるように画像をそろえる
// （罫線を探す処理は、傾きのない画像を前提にしているため）
import { detectFrame } from './frame'
import { binarize, rgbaToGray, type GrayImage } from './gray'
import { homography, type Quad } from './homography'
import { warpImage, type RgbaImage } from './warp'

export function straighten(img: RgbaImage): { rgba: RgbaImage; gray: GrayImage; confidence: number } {
  const gray = rgbaToGray(img.data, img.width, img.height)
  const frame = detectFrame(binarize(gray))
  if (!frame) return { rgba: img, gray, confidence: 0 }
  const [tl, tr, br, bl] = frame.corners
  // 外枠の四隅の平均の位置に、傾きのない長方形を置く
  const x1 = (tl.x + bl.x) / 2, x2 = (tr.x + br.x) / 2, y1 = (tl.y + tr.y) / 2, y2 = (bl.y + br.y) / 2
  const rect: Quad = [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }]
  const rgba = warpImage(img, homography(rect, frame.corners), img.width, img.height)
  return { rgba, gray: rgbaToGray(rgba.data, rgba.width, rgba.height), confidence: frame.confidence }
}
