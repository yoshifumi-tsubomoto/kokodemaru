import { describe, expect, it } from 'vitest'
import { fieldMasks } from './privacy'
import type { Template } from './types'

const t = (fields: Template['fields']) => ({ pageWidth: 1000, pageHeight: 700, frame: [] as unknown as Template['frame'], questions: [], fields }) as Template

describe('組・番・氏名・点数の欄と重なる所', () => {
  it('解答欄の切り抜きと重なる所だけを、切り抜きの左上からの位置で返す', () => {
    // 解答欄 (100,100)-(300,140)、切り抜きは余白6を足して (94,94)-(306,146)
    const r = { x: 100, y: 100, w: 200, h: 40 }
    expect(fieldMasks(t({ name: { x: 250, y: 130, w: 200, h: 40 } }), r, 0)).toEqual([{ x: 156, y: 36, w: 56, h: 16 }])
    expect(fieldMasks(t({ name: { x: 500, y: 500, w: 100, h: 30 } }), r)).toEqual([])
    expect(fieldMasks(t(undefined), r)).toEqual([])
  })
})
