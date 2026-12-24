import { describe, expect, it } from 'vitest'
import { returnFileName } from './returnPdf'

describe('返却用PDFのファイル名', () => {
  it('学年・組・2けたの番号・氏名（空白なし）', () => {
    expect(returnFileName({ id: 'x', grade: '2', cls: 'A', num: 3, name: 'ダミー 太郎', email: '', absent: false })).toBe('2年A組03番_ダミー太郎.pdf')
  })
  it('学年がない名簿でも作れる。ファイル名に使えない文字は置き換える', () => {
    expect(returnFileName({ id: 'x', grade: '', cls: '1', num: 12, name: 'A/B', email: '', absent: false })).toBe('1組12番_A_B.pdf')
  })
})
