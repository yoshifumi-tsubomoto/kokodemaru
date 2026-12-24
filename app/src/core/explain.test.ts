import { describe, expect, it } from 'vitest'
import { evalSig, COMMON_DEDUCTS, setDeduct, suggestDeduct, hasDeduct, buildEvalPrompt, commentNote, wrapText, buildRubricPrompt, hitsSummary, judgeExplain, looksLikeExplain, makeEvalItems, markOf, parseEval, parseRubric, scoreOf } from './explain'

const rubric = [{ text: '空気があたためられる', points: 1 }, { text: '体積が大きくなる', points: 1 }, { text: '密度が小さくなる', points: 1 }]
const Q = { no: 44, answer: '空気があたためられて膨張し、密度が小さくなるから。', points: 3, rubric }

describe('採点基準と点数', () => {
  it('書けている要素から点数を出す（配点を超えない）', () => {
    expect(scoreOf(rubric, [1, 3], 3)).toBe(2)
    expect(scoreOf(rubric, [1, 2, 3], 2)).toBe(2)
    expect(markOf(2, 3)).toEqual({ result: 'partial', score: 2 })
    expect(markOf(0, 3)).toEqual({ result: 'wrong' })
    expect(markOf(3, 3)).toEqual({ result: 'correct' })
  })
  it('誤り（書いていたら0点）が書かれていれば、ほかの要素があっても0点', () => {
    const r2 = [...rubric, { text: '水が逆流する', points: 0, ng: true }]
    expect(scoreOf(r2, [1, 2, 3], 3)).toBe(3)
    expect(scoreOf(r2, [1, 2, 3, 4], 3)).toBe(0)
    expect(scoreOf(r2, [1, 2, 3], 3, 'all')).toBe(3)
    expect(scoreOf(r2, [1, 2, 3, 4], 3, 'all')).toBe(0)
    expect(hitsSummary(r2, [1, 4])).toContain('誤りがある')
    expect(hitsSummary(r2, [1, 2, 3])).toBe('すべての要素が書けている')
    expect(buildEvalPrompt([{ ...Q, rubric: r2 }], [{ id: '#001', sheetId: 's', qno: 44 }], () => 'あ')).toContain('要素4（誤り：書かれていれば0点）：水が逆流する')
  })
  it('減点：当てはまれば点を引く（0点より下にはしない）', () => {
    const r3 = [...rubric, { text: '漢字の間違い', points: 0, deduct: 1 }]
    expect(scoreOf(r3, [1, 2, 3, 4], 3)).toBe(2)
    expect(scoreOf(r3, [1, 2, 3], 3)).toBe(3)
    expect(scoreOf(r3, [4], 3)).toBe(0)
    expect(scoreOf(r3, [1, 2, 3, 4], 3, 'all')).toBe(2)
    expect(scoreOf(r3, [1, 4], 3, 'all')).toBe(0)
    expect(hitsSummary(r3, [1, 2, 3, 4])).toBe('すべての要素が書けている（減点：要素4「漢字の間違い」）')
    expect(buildEvalPrompt([{ ...Q, rubric: r3 }], [{ id: '#001', sheetId: 's', qno: 44 }], () => 'あ')).toContain('要素4（減点：当てはまれば1点引く）：漢字の間違い')
  })
  it('部分点なし：すべての要素が書けているときだけ配点、1つでも欠ければ0点', () => {
    expect(scoreOf(rubric, [1, 2], 3, 'all')).toBe(0)
    expect(scoreOf(rubric, [3, 1, 2], 3, 'all')).toBe(3)
    expect(scoreOf([], [], 3, 'all')).toBe(0)
    expect(judgeExplain({ ...Q, rubricScoring: 'all' }, { hits: [1, 2], evidence: '', comment: '', conf: 'high' })).toMatchObject({ suggest: 'wrong', partial: undefined })
    expect(buildEvalPrompt([{ ...Q, rubricScoring: 'all' }], [{ id: '#001', sheetId: 's', qno: 44 }], () => 'あ')).toContain('部分点なし')
  })
  it('評価から採点の候補を作る。Gemini の点数と食い違うときは自信を下げる', () => {
    expect(judgeExplain(Q, { hits: [1, 2], evidence: '', comment: '密度にもふれよう', conf: 'high' }))
      .toMatchObject({ suggest: 'wrong', partial: 2, level: 'high', text: '要素1・2', note: '密度にもふれよう' })
    expect(judgeExplain(Q, { hits: [3, 1, 2], evidence: '', comment: '', conf: 'high' })).toMatchObject({ suggest: 'correct', text: '要素1・2・3' })
    expect(judgeExplain(Q, { hits: [], evidence: '', comment: '', conf: 'high', mismatch: true })).toMatchObject({ suggest: 'wrong', level: 'mid', text: '要素なし' })
  })
  it('文で答える問題らしいか', () => {
    expect(looksLikeExplain('空気があたためられて膨張するから。')).toBe(true)
    expect(looksLikeExplain('光合成')).toBe(false)
  })
})

describe('採点基準の下書き', () => {
  it('指示文に模範解答と配点を入れ、答えを問題ごとの要素に戻す', () => {
    expect(buildRubricPrompt([Q])).toContain('問44（配点3点）模範解答：「空気があたためられて膨張し、密度が小さくなるから。」')
    const r = parseRubric('```\n問44|空気があたためられる|1\n問44｜体積が大きくなる｜1点\n44|密度が小さくなる|1\nほかの文\n```')
    expect(r.get(44)).toEqual(rubric)
  })
})

describe('評価の受け渡し', () => {
  it('番号を振り、指示文に採点基準と書き起こしを入れる（改行や | は空白に）', () => {
    const items = makeEvalItems([{ sheetId: 'a', qno: 44 }, { sheetId: 'b', qno: 44 }], () => 0)
    expect(items.map(x => x.id)).toEqual(['#001', '#002'])
    const prompt = buildEvalPrompt([Q], items, it => (it.sheetId === 'a' ? 'あたためられて\nふくらむ|から' : ''))
    expect(prompt).toContain('要素3：密度が小さくなる（1点）')
    expect(prompt).toMatch(/#00\d\|あたためられて ふくらむ から/)
  })
  it('評価の答えを読む', () => {
    const r = parseEval('#001|1,2|2|要素1：あたためられて／要素3：なし|密度にもふれよう|h\n#002|0|0|なし|書けていない|m\n--- おわり ---')
    // 表の形・太字・全角の記号で書いてきても読む
    const t = parseEval('| #0061 | 1 | 1 | 要素1：あり | よい | h |\n**#0062**｜0｜0｜なし｜ダミー｜l\n＃0063|2|1|要素2：あり|ダミー|m')
    expect([...t.keys()]).toEqual(['#0061', '#0062', '#0063'])
    expect(t.get('#0061')).toMatchObject({ hits: [1], conf: 'high', comment: 'よい' })
    expect(r.get('#001')).toEqual({ hits: [1, 2], score: 2, evidence: '要素1：あたためられて／要素3：なし', comment: '密度にもふれよう', conf: 'high' })
    expect(r.get('#002')).toMatchObject({ hits: [], score: 0, conf: 'mid' })
  })
})

describe('根拠と満たし方', () => {
  it('根拠を要素ごとの言葉に分ける（「なし」は入れない）', async () => {
    const { evidenceOf } = await import('./explain')
    expect([...evidenceOf('要素1：あたためられて／要素2：なし／要素3:「密度が小さく」')]).toEqual([[1, 'あたためられて'], [3, '密度が小さく']])
  })
  it('足りない要素を書く', async () => {
    const { hitsSummary } = await import('./explain')
    expect(hitsSummary(rubric, [2])).toBe('足りない：要素1「空気があたためられる」、要素3「密度が小さくなる」')
    expect(hitsSummary(rubric, [1, 2, 3])).toBe('すべての要素が書けている')
  })
})

describe('commentNote（コメント案を答案に置く）', () => {
  it('解答欄の幅に収まるように折り返し、右下に寄せる', () => {
    const answerRect = { x: 100, y: 200, w: 120, h: 80 }
    const n = commentNote({ answerRect }, '二酸化炭素が減った（光合成した）結論も書きましょう')
    if (n.kind !== 'text') throw new Error()
    const lines = n.text.split('\n')
    expect(lines.length).toBe(2)
    for (const l of lines) expect(n.x + [...l].length * n.size).toBeLessThanOrEqual(answerRect.x + answerRect.w)
    expect(n.y + lines.length * n.size * 1.25).toBeLessThanOrEqual(answerRect.y + answerRect.h)
  })
  it('短いコメントは1行で、右端にそろえる', () => {
    const n = commentNote({ answerRect: { x: 0, y: 0, w: 300, h: 60 } }, 'よく書けています')
    if (n.kind !== 'text') throw new Error()
    expect(n.text).toBe('よく書けています')
    expect(n.x + 8 * n.size).toBeCloseTo(298)
  })
  it('行頭に句読点が来ないように折り返す', () => {
    expect(wrapText('あいうえお、かきく', 5)).toEqual(['あいうえ', 'お、かきく'])
  })
})

describe('よくある減点', () => {
  const [kanji, unit, reason] = COMMON_DEDUCTS
  it('はじめのチェック：漢字はすべて、単位は数値と単位がある答え、理由は「なぜ」「理由」を問う問題', () => {
    expect(suggestDeduct(kanji, { answer: 'ダミーの答え' })).toBe(true)
    expect(suggestDeduct(unit, { answer: '質量は2.5gふえる' })).toBe(true)
    expect(suggestDeduct(unit, { answer: '20℃より高い' })).toBe(true)
    expect(suggestDeduct(unit, { answer: '気体が出ていったから' })).toBe(false)
    expect(suggestDeduct(reason, { answer: 'ダミー', questionText: 'このようになるのはなぜか。' })).toBe(true)
    expect(suggestDeduct(reason, { answer: 'ダミー', questionText: '理由を説明しなさい。' })).toBe(true)
    expect(suggestDeduct(reason, { answer: 'ダミー', questionText: 'どのようなことが分かるか。' })).toBe(false)
    expect(suggestDeduct(reason, { answer: '気体が出ていったから。' })).toBe(true)
  })
  it('入れる・外す（ほかの要素はそのまま、二重に入れない）', () => {
    const r1 = setDeduct(rubric, kanji, true)
    expect(r1).toHaveLength(4)
    expect(hasDeduct(r1, kanji)).toBe(true)
    expect(setDeduct(r1, kanji, true)).toBe(r1)
    expect(setDeduct(r1, kanji, false)).toEqual(rubric)
  })
})

describe('評価のやり直しの対象', () => {
  const q = { answer: 'ダミーの答え', rubric: [{ text: '要素A', points: 1 }], questionText: 'ダミーの問題' }
  it('要素の文・問題文・前置き・書き起こしが変わると印が変わり、配点だけなら変わらない', () => {
    const base = evalSig(q, '前置き', 'ダミーの答案')
    expect(evalSig({ ...q, rubric: [{ text: '要素A', points: 2 }] }, '前置き', 'ダミーの答案')).toBe(base)
    expect(evalSig({ ...q, rubric: [{ text: '要素B', points: 1 }] }, '前置き', 'ダミーの答案')).not.toBe(base)
    expect(evalSig({ ...q, rubric: [...q.rubric, { text: '漢字', points: 0, deduct: 1 }] }, '前置き', 'ダミーの答案')).not.toBe(base)
    expect(evalSig(q, '別の前置き', 'ダミーの答案')).not.toBe(base)
    expect(evalSig(q, '前置き', '別の答案')).not.toBe(base)
  })
})
