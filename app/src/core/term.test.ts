import { describe, expect, it } from 'vitest'
import {
  agreement, answerItems, applyResponse, buildPrompt, packHeader, stripPrinted, groupByReading, guessUnit, trustExactMid, hasEndMark, judgeTerm, looksLikeTerm, makePacks, missingItems, checkSources, makeCodes, spreadQuestions,
  normalizeTerm, packLetter, parseAiResponse, suspectByInk, type TermJudgement,
} from './term'

describe('normalizeTerm', () => {
  it('全角半角・空白・かっこ・句点をそろえる', () => {
    expect(normalizeTerm(' 光 合成。')).toBe('光合成')
    expect(normalizeTerm('「ＣＯ２」')).toBe('CO2')
  })
})

describe('judgeTerm', () => {
  const q = { answer: '光合成', term: { alts: ['光合成作用'], kana: 'こうごうせい' } }
  it('正答・別解・読みと同じなら〇候補', () => {
    expect(judgeTerm(q, { text: '光合成', conf: 'high' })).toMatchObject({ suggest: 'correct', level: 'high' })
    expect(judgeTerm(q, { text: '光合成作用', conf: 'high' }).suggest).toBe('correct')
    expect(judgeTerm(q, { text: 'コウゴウセイ', conf: 'mid' })).toMatchObject({ suggest: 'correct', level: 'mid' })
  })
  it('読みを入れていなければ、ひらがなは✕候補（漢字指定）', () => {
    expect(judgeTerm({ answer: '光合成' }, { text: 'こうごうせい', conf: 'high' }).suggest).toBe('wrong')
  })
  it('違う語は✕候補。読めない字があれば自信なし', () => {
    expect(judgeTerm(q, { text: '呼吸', conf: 'high' })).toMatchObject({ suggest: 'wrong', level: 'high' })
    expect(judgeTerm(q, { text: '光合？', conf: 'high' })).toMatchObject({ suggest: 'wrong', level: 'low' })
  })
  it('無答：字が書いてあるのに AI が空欄と読んだら自信なし', () => {
    expect(judgeTerm(q, { text: '', conf: 'high' }, true)).toMatchObject({ suggest: 'wrong', level: 'high' })
    expect(judgeTerm(q, { text: '', conf: 'high' }, false).level).toBe('low')
    expect(judgeTerm(q, { text: '呼吸', conf: 'high' }, true).level).toBe('low')
  })
})

describe('groupByReading', () => {
  it('自信ありの〇候補 → ✕候補 → 無答 → 自信なし → 未読み取り の順', () => {
    const j: Record<string, TermJudgement | undefined> = {
      a: { suggest: 'wrong', level: 'high', text: '呼吸' },
      b: { suggest: 'correct', level: 'high', text: '光合成' },
      c: { suggest: 'correct', level: 'mid', text: '光合成' },
      d: { suggest: 'correct', level: 'high', text: '光合成' },
      e: { suggest: 'wrong', level: 'high', text: '' },
      f: undefined,
    }
    const g = groupByReading(Object.keys(j), id => j[id])
    expect(g.map(x => x.tone)).toEqual(['ok', 'ng', 'blank', 'unsure', 'none'])
    expect(g[0].ids).toEqual(['b', 'd'])
    expect(g[3].name).toBe('自信なし「光合成」')
  })
})

describe('読み取り用PDFと答えの受け渡し', () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ sheetId: `s${i}`, qno: 1 }))
  it('シャッフルして分け、番号を振る。先頭・25欄ごと・最後に確認用の欄を入れる', () => {
    const packs = makePacks(items, 2, 1, () => 0.3, 0)
    expect(packs.map(p => p.id)).toEqual(['B', 'C', 'D'])
    // 確認・答案・答案・確認
    expect(packs[0].items.map(x => x.id)).toEqual(['B001', 'B002', 'B003', 'B004'])
    expect(packs[0].items.map(x => !!x.check)).toEqual([true, false, false, true])
    expect(packs.flatMap(p => answerItems(p)).map(x => x.sheetId).sort()).toEqual(items.map(x => x.sheetId))
    expect(packHeader(packs[0])).toBe('B001 - B004  (4)')
    expect(buildPrompt()).toContain('--- おわり 300/300 ---')
    const big = makePacks(Array.from({ length: 60 }, (_, i) => ({ sheetId: `s${i}`, qno: 1 })), 100, 0, () => 0.5, 0, 25)[0]
    // 確認(1) + 25 + 確認 + 25 + 確認 + 10 + 確認
    expect(big.items.length).toBe(64)
    expect(big.items.flatMap((x, i) => (x.check ? [i] : []))).toEqual([0, 26, 52, 63])
  })
  it('名前の続き', () => {
    expect([0, 7, 8, 22, 23, 24].map(packLetter)).toEqual(['A', 'H', 'J', 'Z', 'AA', 'AB'])
  })
  it('JSON（コードブロック付き）を読み、対応表で戻す', () => {
    const packs = makePacks(items, 10, 0, () => 0, 0)
    const its = packs[0].items
    const line = (i: number, text: string, conf: string) => `{"id":"${its[i].id}","text":"${text}","conf":"${conf}"}`
    const raw = '```json\n[' + [line(0, its[0].check!, 'high'), line(1, '光合成', 'high'), line(2, '', '中'), line(6, its[6].check!, 'h'), '{"id":"Z999","text":"x","conf":"low"}'].join(',') + ']\n```'
    const parsed = parseAiResponse(raw)
    expect(parsed).toHaveLength(5)
    const r = applyResponse(packs, parsed)
    expect(r.unknown).toEqual(['Z999'])
    expect(r.rejected).toBe(0)
    expect(r.readings[`${its[1].sheetId}:1`]).toEqual({ text: '光合成', conf: 'high' })
    expect(missingItems(packs[0], r.readings)).toHaveLength(3)
  })
  it('確認用の欄が合わない区間は使わない（番号のずれ・古い答え）', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ sheetId: `s${i}`, qno: 2 }))
    const pack = makePacks(many, 100, 0, () => 0.1, 0, 25)[0]
    // 確認の欄は 0, 26, 52 番目。26 番目の確認の欄を読み違えた（ここで番号がずれた）
    const lines = pack.items.map((it, i) => `${it.id}|${it.check ? (i === 26 ? 'APPEL' : it.check) : '酸素'}|h`)
    lines[26] = `${pack.items[26].id}|酸素|h`
    const r = applyResponse([pack], parseAiResponse(lines.join('\n')))
    // 前後の区間（1〜25、27〜51）のどちらも、確認の欄 26 が合わないので使わない
    expect(Object.keys(r.readings)).toHaveLength(0)
    expect(r.rejected).toBe(50)
    expect(r.firstBad).toEqual({ id: pack.items[26].id, expected: pack.items[26].check, got: '酸素' })
    // 確認の欄が全部合えば、全部使う
    const ok = pack.items.map(it => `${it.id}|${it.check ? `CHECK ${it.check.toLowerCase()}` : '酸素'}|h`).join('\n')
    expect(Object.keys(applyResponse([pack], parseAiResponse(ok)).readings)).toHaveLength(50)
    // 途中で切れた（最後の確認の欄がない）ときは、最後の区間だけ使わない
    const cut = pack.items.slice(0, 40).map(it => `${it.id}|${it.check ?? '酸素'}|h`).join('\n')
    const rc = applyResponse([pack], parseAiResponse(cut))
    expect(Object.keys(rc.readings)).toHaveLength(25)
    expect(rc.rejected).toBe(13)
  })
  it('「番号|文字|確信度」の形を読む（空欄・コードブロック・途中で切れた行も）', () => {
    expect(parseAiResponse('```\nA001|光合成|h\nA002||l\nA003|呼\n```')).toEqual([
      { id: 'A001', text: '光合成', conf: 'high' },
      { id: 'A002', text: '', conf: 'low' },
      { id: 'A003', text: '呼', conf: 'mid' },
    ])
  })
  it('進み具合の行は読み飛ばし、終わりの印で最後まで書かれたか分かる', () => {
    const raw = 'A001|光合成|h\n--- 50/100 ---\nA002|呼吸|m\n--- おわり 100/100 ---'
    expect(parseAiResponse(raw).map(r => r.id)).toEqual(['A001', 'A002'])
    expect(hasEndMark(raw)).toBe(true)
    expect(hasEndMark('A001|光合成|h')).toBe(false)
  })
  it('長い答えが途中で改行されていても、前の行の続きとしてつなげる', () => {
    const raw = 'はい、読み取りました。\nS203|発生した気体が容器の外に\n出ていったから。|m\nS204|H2CO3|m\n--- 50/209 ---\nS205|近づけながら\n合わせる|h\n--- おわり 209/209 ---\nほかに手伝えることは？'
    expect(parseAiResponse(raw)).toEqual([
      { id: 'S203', text: '発生した気体が容器の外に出ていったから。', conf: 'mid' },
      { id: 'S204', text: 'H2CO3', conf: 'mid' },
      { id: 'S205', text: '近づけながら合わせる', conf: 'high' },
    ])
  })
  it('1行ずつの形（タブ・カンマ区切り）も読む', () => {
    expect(parseAiResponse('A001\t光合成\thigh\nA002, 呼吸, 低\nA003: 蒸散')).toEqual([
      { id: 'A001', text: '光合成', conf: 'high' },
      { id: 'A002', text: '呼吸', conf: 'low' },
      { id: 'A003', text: '蒸散', conf: 'mid' },
    ])
  })
})

describe('agreement', () => {
  it('〇／〇以外で比べ、自信ありだけも数える', () => {
    const a = agreement([
      { judge: { suggest: 'correct', level: 'high', text: 'x' }, mark: { result: 'correct' } },
      { judge: { suggest: 'wrong', level: 'high', text: 'y' }, mark: { result: 'partial', score: 1 } },
      { judge: { suggest: 'correct', level: 'low', text: 'z' }, mark: { result: 'wrong' } },
    ])
    expect(a).toEqual({ total: 3, agree: 2, highTotal: 2, highAgree: 2 })
  })
})

describe('looksLikeTerm', () => {
  it('短い語句は用語、文は用語でない', () => {
    expect(looksLikeTerm('光合成')).toBe(true)
    expect(looksLikeTerm('空気があたためられて膨張するから')).toBe(false)
  })
})

describe('stripPrinted（印刷の記号を除く）', () => {
  const B = [{ x: 0, y: 0, w: 1, h: 1, text: 'B' }]
  it('印刷の記号が分かっているとき：その記号で始まれば除く。CO2 のような英数字の続きは除かない', () => {
    expect(stripPrinted('B器官', B)).toEqual({ text: '器官', label: 'B' })
    expect(stripPrinted('B', B)).toEqual({ text: '', label: 'B' })
    expect(stripPrinted('BTB液', B)).toEqual({ text: 'BTB液' })
    expect(stripPrinted('器官', [])).toEqual({ text: '器官' })
  })
  it('分からないとき：英字1字や①〜⑳のすぐ後に日本語が続くものだけ除く', () => {
    expect(stripPrinted('C二酸化炭素', undefined)).toEqual({ text: '二酸化炭素', label: 'C' })
    expect(stripPrinted('②', undefined)).toEqual({ text: '', label: '②' })
    expect(stripPrinted('CO2', undefined)).toEqual({ text: 'CO2' })
    expect(stripPrinted('C', undefined)).toEqual({ text: 'C' })
    expect(stripPrinted('二酸化炭素C', undefined)).toEqual({ text: '二酸化炭素', label: 'C' })
    expect(stripPrinted('H2O', undefined)).toEqual({ text: 'H2O' })
    expect(stripPrinted('二酸化炭素C', [{ x: 0, y: 0, w: 1, h: 1, text: 'C' }])).toEqual({ text: '二酸化炭素', label: 'C' })
  })
  it('除いたあとで正答と比べる', () => {
    expect(judgeTerm({ answer: '器官', printed: B }, { text: 'B 器官', conf: 'high' })).toMatchObject({ suggest: 'correct', text: '器官', note: '印刷の記号「B」を除いて判定' })
  })
})

describe('suspectByInk（書かれている量に見合わない読み取り）', () => {
  const cell = (key: string, text: string, ink: number) => ({ key, text, ink })
  it('白紙なのに読み取りがある欄と、字の量が読み取りの字数の割にとても少ない欄', () => {
    const cells = [
      cell('a', 'Aは植物が入っていてBは入っていない', 3400),
      cell('b', '植物のはたらきで二酸化炭素が減った', 3200),
      cell('c', 'AとBの違いは植物があるかないか', 3000),
      cell('d', '光合成で二酸化炭素が使われた', 2600),
      cell('e', 'Aだけ色が変わった', 1700),
      cell('f', 'AとBの違いは、植物があるなかで、Aは、酸素の量が', 300),
      cell('g', 'Aは酸素がふえた', 0),
      cell('h', '', 0),
    ]
    expect([...suspectByInk(cells)].sort()).toEqual(['f', 'g'])
  })
  it('比べる答案が少ないときは、白紙の欄だけ', () => {
    expect([...suspectByInk([cell('a', '光合成をした', 50), cell('b', 'でんぷん', 0)])]).toEqual(['b'])
  })
})

describe('suspectByInk（説明問題：長い答えを短く読んだ）', () => {
  it('字の量の割に読み取りがとても短い欄も疑う（説明問題のときだけ）', () => {
    const cells = [
      { key: 'a', text: 'Aは植物が入っていてBは入っていない', ink: 3400 },
      { key: 'b', text: '植物のはたらきで二酸化炭素が減った', ink: 3200 },
      { key: 'c', text: 'AとBの違いは植物があるかないか', ink: 3000 },
      { key: 'd', text: '光合成で二酸化炭素が使われた', ink: 2600 },
      { key: 'e', text: 'Aだけ色が変わった', ink: 1700 },
      { key: 'f', text: '気孔', ink: 3600 },
    ]
    expect([...suspectByInk(cells, true)]).toEqual(['f'])
    expect([...suspectByInk(cells)]).toEqual([])
  })
})

describe('確認用の欄を正答例の画像にする', () => {
  const qs = [
    { no: 1, kind: 'term', answer: '接眼レンズ' },
    { no: 2, kind: 'symbol', answer: 'ア' },
    { no: 3, kind: 'term', answer: '細胞質' },
    { no: 4, kind: 'explain', answer: 'AとBの条件のちがいは植物のありなし' },
  ]
  it('正答が2文字以上の用語・記号の問題だけを使う', () => {
    expect(checkSources(qs).map(c => c.qno)).toEqual([1, 3])
  })
  it('画像の確認用の欄は、印刷された正答（記号つきでも）が読めていれば合格。取り違えれば弾く', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ sheetId: `s${i}`, qno: 44 }))
    const pack = makePacks(many, 100, 0, () => 0.2, 0, 10, checkSources(qs))[0]
    const checks = pack.items.filter(it => it.check)
    expect(checks.every(it => it.checkQ === 1 || it.checkQ === 3)).toBe(true)
    const ok = pack.items.map(it => `${it.id}|${it.check ? `a ${it.check}` : '植物がある'}|h`).join('\n')
    expect(Object.keys(applyResponse([pack], parseAiResponse(ok)).readings)).toHaveLength(20)
    // 1つずれて、確認用の欄に隣の答案の読み取りが入った
    const shifted = pack.items.map((it, i) => `${it.id}|${it.check && i > 0 ? '植物がある' : it.check ?? '植物がある'}|h`).join('\n')
    expect(applyResponse([pack], parseAiResponse(shifted)).rejected).toBe(20)
  })
})

describe('番号と画像が1つずれた区間を付け直す', () => {
  it('最初の欄を読み飛ばして1つずれた区間は、前後の確認用の欄で確かめてずらして使う', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ sheetId: `s${i}`, qno: 44 }))
    const pack = makePacks(many, 100, 0, () => 0.3, 0, 10)[0]
    // 行の中身：確認用の欄は単語、答案は「答案<sheetId>」
    const content = pack.items.map(it => it.check ?? `答案${it.sheetId}`)
    const checks = pack.items.flatMap((it, i) => (it.check ? [i] : []))
    expect(checks).toEqual([0, 11, 22])
    // Gemini：0行目を読み飛ばし、1〜11行目の画像を 0〜10 の番号に書いた。12行目からは正しい
    const lines = pack.items.map((it, i) => `${it.id}|${i <= 10 ? content[i + 1] : content[i]}|h`)
    const r = applyResponse([pack], parseAiResponse(lines.join('\n')))
    expect(r.realigned).toBe(10)
    expect(r.rejected).toBe(0)
    for (const [i, it] of pack.items.entries()) if (!it.check) expect(r.readings[`${it.sheetId}:44`]?.text).toBe(content[i])
  })
})

describe('正答の一部だけを読んだとき', () => {
  it('「気孔」を「孔」と読んだら、✕候補でも自信なしにする', () => {
    const j = judgeTerm({ answer: '気孔' }, { text: '孔', conf: 'high' })
    expect(j.suggest).toBe('wrong')
    expect(j.level).toBe('low')
    expect(judgeTerm({ answer: '気孔' }, { text: '気泡', conf: 'high' }).level).toBe('high')
  })
})

describe('画像の横の記号で答案に戻す', () => {
  it('記号は、どの2つも2字以上違う', () => {
    const cs = makeCodes(60, () => Math.random())
    expect(cs).toHaveLength(60)
    for (const a of cs) for (const b of cs) if (a !== b) expect([0, 1, 2].filter(i => a[i] !== b[i]).length).toBeGreaterThanOrEqual(2)
  })
  it('同じ問題の答案が隣どうしにならない', () => {
    const items = [1, 1, 1, 2, 2, 3, 3, 3, 4].map((qno, i) => ({ sheetId: `s${i}`, qno }))
    const out = spreadQuestions(items)
    for (let i = 1; i < out.length; i++) expect(out[i].qno).not.toBe(out[i - 1].qno)
    expect(out.map(x => x.sheetId).sort()).toEqual(items.map(x => x.sheetId).sort())
  })
  it('番号を取り違えても、記号が合っていれば正しい答案に戻す。記号を読み違えた答えは使わない', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ sheetId: `s${i}`, qno: 44 + i }))
    const pack = makePacks(many, 100, 0, () => 0.37, 0, 10)[0]
    const rows = pack.items
    expect(rows.every(it => it.code && it.code.length === 3)).toBe(true)
    const text = (i: number) => rows[i].check ?? `答案${rows[i].sheetId}`
    // Gemini は 2 行目と 3 行目の番号を入れ替えて書いたが、記号と字は同じ画像から読んだ。4 行目は記号を読み違えた
    const order = rows.map((_, i) => i)
    ;[order[2], order[3]] = [order[3], order[2]]
    const lines = order.map((img, pos) => `${rows[pos].id}|${pos === 4 ? 'ZZZ' : rows[img].code}|${text(img)}|h`)
    const r = applyResponse([pack], parseAiResponse(lines.join('\n')))
    for (const [i, it] of rows.entries()) {
      if (it.check) continue
      if (i === 4) expect(r.readings[`${it.sheetId}:${it.qno}`]).toBeUndefined()
      else expect(r.readings[`${it.sheetId}:${it.qno}`]?.text).toBe(text(i))
    }
    expect(r.realigned).toBe(2)
  })
})

describe('記号の欄が空の答え', () => {
  it('「A001||光合成|h」は、記号なしとして読む', () => {
    expect(parseAiResponse('A001||光合成|h')).toEqual([{ id: 'A001', text: '光合成', conf: 'high' }])
  })
})

describe('正答と少し違う読み取り', () => {
  it('漢字の読み違い・最初の字を落としたものは、✕候補でも自信なし', () => {
    expect(judgeTerm({ answer: '細胞膜' }, { text: '系胞膜', conf: 'high' }).level).toBe('low')
    expect(judgeTerm({ answer: '多細胞生物' }, { text: '細胞生物', conf: 'high' }).level).toBe('low')
    expect(judgeTerm({ answer: '光合成' }, { text: '呼吸', conf: 'high' }).level).toBe('high')
  })
})

describe('記号と名称を1つの欄で答える問題', () => {
  const printed = [{ text: '記号', x: 0, y: 0, w: 20, h: 10 }, { text: '名称', x: 60, y: 0, w: 20, h: 10 }]
  const q = { answer: 'Pリンパ管', printed }
  it('記号と名称が両方合っているときだけ〇（片方だけなら✕）', () => {
    expect(judgeTerm(q, { text: 'P リンパ管', conf: 'high' }).suggest).toBe('correct')
    expect(judgeTerm(q, { text: 'Q リンパ管', conf: 'high' }).suggest).toBe('wrong')
    expect(judgeTerm(q, { text: 'P 静脈', conf: 'high' }).suggest).toBe('wrong')
  })
  it('AI が、あいだの印刷の「名称」まで読んでも、除いて判定する', () => {
    expect(judgeTerm(q, { text: '記号 P 名称 リンパ管', conf: 'high' }).suggest).toBe('correct')
  })
})

describe('単位がないとき−1点', () => {
  const q = { answer: '8N', points: 2, term: { alts: [], kana: '', unit: 'N' } }
  it('数字だけ合っていて単位がなければ、△候補（配点−1点）', () => {
    const j = judgeTerm(q, { text: '8', conf: 'high' })
    expect(j).toMatchObject({ suggest: 'wrong', partial: 1, level: 'high' })
    expect(j.note).toContain('単位')
  })
  it('単位まで合っていれば〇、数字がちがえば✕（△にしない）', () => {
    expect(judgeTerm(q, { text: '8 N', conf: 'high' }).suggest).toBe('correct')
    expect(judgeTerm(q, { text: '6', conf: 'high' }).partial).toBeUndefined()
  })
  it('配点が1点なら、単位がないと✕候補。単位を入れていなければ、今までどおり', () => {
    expect(judgeTerm({ ...q, points: 1 }, { text: '8', conf: 'high' }).partial).toBeUndefined()
    expect(judgeTerm({ ...q, term: { alts: [], kana: '' } }, { text: '8', conf: 'high' }).partial).toBeUndefined()
  })
  it('正答から単位を見つける（見本に使う）', () => {
    expect(guessUnit('8N')).toBe('N')
    expect(guessUnit('1600Pa')).toBe('Pa')
    expect(guessUnit('3:2')).toBeNull()
    expect(guessUnit('光合成')).toBeNull()
  })
})

describe('自信が「中」でも、正答とぴったり同じなら〇候補', () => {
  const q = { answer: '気孔', term: { alts: ['きこう'], kana: '' } }
  it('正答・別解とぴったり同じ読み取りは、自信ありにする', () => {
    expect(trustExactMid(judgeTerm(q, { text: '気孔', conf: 'mid' }), q).level).toBe('high')
    expect(trustExactMid(judgeTerm(q, { text: 'きこう', conf: 'mid' }), q).level).toBe('high')
  })
  it('自信が「低」・正答とちがう・読めない字があるときは、そのまま', () => {
    expect(trustExactMid(judgeTerm(q, { text: '気孔', conf: 'low' }), q).level).toBe('low')
    expect(trustExactMid(judgeTerm(q, { text: '気口', conf: 'mid' }), q).level).not.toBe('high')
    expect(trustExactMid(judgeTerm(q, { text: '気?', conf: 'mid' }), q).level).toBe('low')
  })
})
