import { describe, expect, it } from 'vitest'
import { buildKanaPrompt, kanaTargets, parseKanaList } from './kana'
import type { Question } from './types'

const q = (no: number, answer: string, kind: Question['kind'] = 'term', kana = ''): Question => ({
  no, answer, kind, choices: [], viewpoint: 'knowledge', points: 2,
  answerRect: { x: 0, y: 0, w: 1, h: 1 }, numberRect: { x: 0, y: 0, w: 1, h: 1 },
  term: { alts: [], kana },
})

describe('読みをまとめて入れる', () => {
  it('漢字のある用語の問題で、まだ読みのないものだけを頼む', () => {
    const qs = [q(1, '消化酵素'), q(2, 'ウ', 'symbol'), q(3, 'アンモニア'), q(4, '気孔', 'term', 'きこう'), q(5, '8N')]
    expect(kanaTargets(qs).map(x => x.no)).toEqual([1])
    expect(buildKanaPrompt(kanaTargets(qs))).toContain('1 消化酵素')
  })

  it('返事から、頼んだ番号のひらがなの読みだけを受け取る（カタカナはひらがなに）', () => {
    const text = '1 しょうかこうそ\n問6：きこう\n7 ジョウサン\n9 柔毛\n99 たいしゃ\n\n12. もの ぐりせりど'
    const m = parseKanaList(text, [1, 6, 7, 9, 12])
    expect([...m]).toEqual([[1, 'しょうかこうそ'], [6, 'きこう'], [7, 'じょうさん'], [12, 'ものぐりせりど']])
  })
})
