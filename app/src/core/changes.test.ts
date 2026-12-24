import { describe, expect, it } from 'vitest'
import { changesBetween, compareVersion } from './changes'
import log from '../changelog.json'
import pkg from '../../package.json'

describe('版ごとの変わったこと', () => {
  it('版の番号を数としてくらべる', () => {
    expect(compareVersion('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareVersion('1.6.2', '1.6.2')).toBe(0)
    expect(compareVersion('1.6.1', '1.7.0')).toBeLessThan(0)
  })

  it('前に使っていた版より新しく、今の版までの分を、新しい順に出す', () => {
    const l = [
      { version: '1.5.0', date: '', notes: ['a'] },
      { version: '1.7.0', date: '', notes: ['c'] },
      { version: '1.6.0', date: '', notes: ['b'] },
    ]
    expect(changesBetween(l, '1.5.0', '1.7.0').map(e => e.version)).toEqual(['1.7.0', '1.6.0'])
    expect(changesBetween(l, '1.7.0', '1.7.0')).toEqual([])
  })

  it('今の版の変わったことが、一覧に書いてある（版を上げたら書き忘れないように）', () => {
    expect(log.some(e => e.version === pkg.version && e.notes.length > 0)).toBe(true)
  })
})
