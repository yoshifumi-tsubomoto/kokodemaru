// 採点結果を Excel ファイル（.xlsx）にする。ExcelJS は大きいので、使うときだけ読み込む
import type { Results } from '../core/results'
import { DEFAULT_REACTION, reactionCode, reactionLegend, type ReactionCodes } from '../core/reaction'
import { buildSp } from '../core/sp'
import { formatDuration, KIND_LABELS, summarizeWork, sumKinds, workRows } from '../core/worktime'
import type { Project } from '../state/project'

const GRAY = 'FFEFEFEF', HEAD = 'FFDDEBF7', THINK = 'FFFCE4D6'

/** work：作業時間のシートを入れるときの、テスト全体の採点データ（記録・答案・採点） */
export async function buildWorkbook(results: Results, title: string, reaction: ReactionCodes = DEFAULT_REACTION,
  work?: Pick<Project, 'workLog' | 'sheets' | 'marks'>): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.created = new Date()
  const { questions, rows, stats } = results
  const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } })
  const thin = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
  const border = { top: thin, left: thin, bottom: thin, right: thin }

  /** 採点結果・正誤のシート（同じ形で、中身だけ違う） */
  const studentSheet = (name: string, cell: (r: Results['rows'][number], i: number) => string | number | null, withTotals: boolean) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 4, ySplit: 3 }] })
    const qCols = questions.map(q => `問${q.no}`)
    const tail = withTotals ? ['合計', '知識・技能', '思考・判断・表現', '備考'] : ['備考']
    ws.addRow(['学年', '組', '番', '氏名', ...qCols, ...tail])
    ws.addRow([null, null, null, '観点', ...questions.map(q => (q.viewpoint === 'thinking' ? '思' : '知')), ...tail.map(() => null)])
    ws.addRow([null, null, null, '配点', ...questions.map(q => q.points),
      ...(withTotals ? [results.maxTotal, results.maxKnowledge, results.maxThinking, null] : [null])])
    for (const r of rows) {
      const note = r.absent ? '欠席' : r.unassigned ? '名簿と未対応' : r.ungraded ? `未採点 ${r.ungraded}問` : null
      ws.addRow([
        r.grade || null, r.cls || null, r.num, r.name,
        ...questions.map((_, i) => cell(r, i)),
        ...(withTotals ? [r.total, r.knowledge, r.thinking, note] : [note]),
      ])
    }
    // 見た目：見出し3行に色、思考・判断・表現の列に色、欠席の行は灰色
    for (let rIdx = 1; rIdx <= ws.rowCount; rIdx++) {
      const row = ws.getRow(rIdx)
      row.eachCell({ includeEmpty: true }, (c, col) => {
        c.border = border
        c.alignment = { vertical: 'middle', horizontal: col === 4 ? 'left' : 'center' }
        const q = questions[col - 5]
        if (rIdx <= 3) { c.fill = fill(q?.viewpoint === 'thinking' ? THINK : HEAD); c.font = { bold: rIdx === 1 } }
        else if (rows[rIdx - 4]?.absent) c.fill = fill(GRAY)
      })
    }
    ws.getColumn(4).width = 18
    for (let c = 5; c < 5 + questions.length; c++) ws.getColumn(c).width = 6
    if (withTotals) for (let c = 5 + questions.length; c < 8 + questions.length; c++) ws.getColumn(c).width = 10
    ws.getColumn(ws.columnCount).width = 14
    return ws
  }

  studentSheet('採点結果', (r, i) => r.scores[i], true)
  studentSheet('正誤', (r, i) => {
    const m = r.marks[i]
    if (!m) return null
    return m.result === 'correct' ? '〇' : m.result === 'wrong' ? '✕' : `△${m.score}`
  }, false)
  // 反応表：正答・誤答・無答・部分点を、先生が決めた記号で（無答は、採点で S を押した答案）
  const rs = studentSheet('反応表', (r, i) => reactionCode(r.marks[i], reaction), false)
  rs.addRow([])
  rs.addRow([reactionLegend(reaction)])

  // 設問ごとの集計
  const qs = wb.addWorksheet('設問', { views: [{ state: 'frozen', ySplit: 1 }] })
  qs.addRow(['番号', '観点', '種類', '正答', '配点', '採点済み', '平均点', '正答率'])
  questions.forEach((q, i) => {
    const s = stats[i]
    qs.addRow([q.no, q.viewpoint === 'thinking' ? '思考・判断・表現' : '知識・技能', q.kind === 'symbol' ? '記号' : '手採点',
      q.answer, q.points, s.graded, s.average === null ? null : Math.round(s.average * 100) / 100, s.correctRate])
  })
  qs.getColumn(8).numFmt = '0.0%'
  qs.getRow(1).eachCell(c => { c.font = { bold: true }; c.fill = fill(HEAD) })
  ;[6, 16, 8, 40, 6, 9, 8, 8].forEach((w, i) => { qs.getColumn(i + 1).width = w })

  // クラス別の集計（名簿に複数のクラスがあるときだけ）
  const classKeys = [...new Set(rows.filter(r => r.student).map(r => `${r.grade}-${r.cls}`))]
  if (classKeys.length > 1) {
    const cs = wb.addWorksheet('クラス別', { views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }] })
    cs.addRow(['クラス', '受験者', '平均点', '知識・技能', '思考・判断・表現', ...questions.map(q => `問${q.no}`)])
    cs.addRow(['満点・観点', null, results.maxTotal, results.maxKnowledge, results.maxThinking, ...questions.map(q => (q.viewpoint === 'thinking' ? '思' : '知'))])
    const avg = (xs: (number | null)[]) => {
      const v = xs.filter((x): x is number => x !== null)
      return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null
    }
    const line = (label: string, rs: Results['rows']) => {
      const took = rs.filter(r => !r.absent)
      cs.addRow([label, took.length, avg(took.map(r => r.total)), avg(took.map(r => r.knowledge)), avg(took.map(r => r.thinking)),
        ...questions.map((_, i) => {
          const got = took.filter(r => r.scores[i] !== null)
          return got.length ? got.filter(r => r.marks[i]?.result === 'correct').length / got.length : null
        })])
    }
    for (const k of classKeys) {
      const rs = rows.filter(r => r.student && `${r.grade}-${r.cls}` === k)
      line(`${rs[0].grade ? `${rs[0].grade}年` : ''}${rs[0].cls}組`, rs)
    }
    line('全体', rows)
    for (let c = 6; c < 6 + questions.length; c++) { cs.getColumn(c).numFmt = '0%'; cs.getColumn(c).width = 6 }
    ;[12, 7, 8, 10, 14].forEach((w, i) => { cs.getColumn(i + 1).width = w })
    for (let rIdx = 1; rIdx <= cs.rowCount; rIdx++) {
      cs.getRow(rIdx).eachCell({ includeEmpty: true }, (c, col) => {
        c.border = border
        c.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : 'center' }
        const q = questions[col - 6]
        if (rIdx <= 2) { c.fill = fill(q?.viewpoint === 'thinking' ? THINK : HEAD); c.font = { bold: rIdx === 1 } }
        else if (rIdx === cs.rowCount) c.font = { bold: true }
      })
    }
    cs.addRow([])
    cs.addRow(['問題ごとの数字は正答率（〇の人の割合。部分点は入れない）'])
  }

  // S-P表：クラスごと（クラスが2つ以上なら、全体も）。正答は満点だけ（部分点・誤答・無答・未採点は0）
  const RED = 'FFD71E1E', BLUE = 'FF1F6FEB', WARN = 'FFFFF2CC', WARN2 = 'FFFCE4D6'
  const spSheet = (name: string, rs: Results['rows']) => {
    const took = rs.filter(r => !r.absent && !r.unassigned)
    if (!took.length || !questions.length) return
    const sp = buildSp(took.map(r => r.marks), questions.length)
    const P = sp.problems
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 4, ySplit: 1 }] })
    ws.addRow(['順', '組', '番', '氏名', ...P.map(p => `問${questions[p.index].no}`), '得点', '正答率', '注意係数', '生徒の類型'])
    sp.students.forEach((st, k) => {
      const r = took[st.index]
      ws.addRow([k + 1, r.cls || null, r.num, r.name, ...st.row, st.score, st.rate, st.caution, st.type])
    })
    const nS = sp.students.length, firstQ = 5, lastQ = 4 + P.length
    ws.addRow([null, null, null, '正答者数', ...P.map(p => p.correct)])
    ws.addRow([null, null, null, '正答率', ...P.map(p => p.rate)])
    ws.addRow([null, null, null, '注意係数', ...P.map(p => p.caution)])
    ws.addRow([null, null, null, '問題の類型', ...P.map(p => p.type.split(' ')[0])])
    // 見た目：罫線・見出しの色・数の形
    for (let rIdx = 1; rIdx <= ws.rowCount; rIdx++) {
      ws.getRow(rIdx).eachCell({ includeEmpty: true }, (c, col) => {
        if (col > lastQ + 4) return
        c.border = { ...border }
        c.alignment = { vertical: 'middle', horizontal: col === 4 || col === lastQ + 4 ? 'left' : 'center' }
        if (rIdx === 1 || rIdx > nS + 1) { c.fill = fill(HEAD); c.font = { bold: rIdx === 1 } }
      })
    }
    ws.getColumn(lastQ + 2).numFmt = '0%'
    ws.getColumn(lastQ + 3).numFmt = '0.00'
    ws.getRow(nS + 3).numFmt = '0%'
    ws.getRow(nS + 4).numFmt = '0.00'
    // 注意係数 0.5 以上は黄、0.75 以上は橙
    const mark = (c: { value: unknown; fill: unknown }) => {
      const v = c.value
      if (typeof v === 'number' && v >= 0.5) c.fill = fill(v >= 0.75 ? WARN2 : WARN)
    }
    for (let k = 0; k < nS; k++) mark(ws.getRow(k + 2).getCell(lastQ + 3))
    for (let j = 0; j < P.length; j++) mark(ws.getRow(nS + 4).getCell(firstQ + j))
    // S 曲線（赤）：生徒ごとに、得点の数だけ左から数えた所の右に縦線
    sp.students.forEach((st, k) => {
      const c = ws.getRow(k + 2).getCell(4 + st.score)
      c.border = { ...(c.border ?? {}), right: { style: 'thick', color: { argb: RED } } }
    })
    // P 曲線（青）：問題ごとに、正答者の数だけ上から数えた所の下に横線
    P.forEach((p, j) => {
      const c = ws.getRow(1 + p.correct).getCell(firstQ + j)
      c.border = { ...(c.border ?? {}), bottom: { style: 'thick', color: { argb: BLUE } } }
    })
    ws.getColumn(1).width = 5; ws.getColumn(2).width = 5; ws.getColumn(3).width = 5; ws.getColumn(4).width = 16
    for (let c = firstQ; c <= lastQ; c++) ws.getColumn(c).width = 5
    ;[6, 7, 9, 22].forEach((w, i) => { ws.getColumn(lastQ + 1 + i).width = w })
    // 見方
    const notes = [
      '見方（S-P表）',
      '・生徒は得点の高い順、問題は正答者の多い順に並べています。1＝正答（満点）、0＝それ以外（部分点・誤答・無答・未採点）。欠席者は入れていません',
      '・赤の縦線（S 曲線）：生徒ごとの得点の位置。左に 0 が多い・右に 1 が多い生徒は、易しい問題を落として難しい問題に正答している（全体の傾向と違う）',
      '・青の横線（P 曲線）：問題ごとの正答者数の位置。上に 0 が多い・下に 1 が多い問題は、得点の高い生徒が間違え、低い生徒が正答している',
      '・注意係数：0 に近いほど全体の傾向どおり。0.5 以上（黄）は要注意、0.75 以上（橙）は特に注意。全問正答・全問誤答の生徒、全員正答・全員誤答の問題は計算しません',
      '・生徒の類型（得点率 75%・50% と注意係数 0.5 で分ける）：A 学習安定型／A\' うっかりミス型／B 努力不足型／B\' 学習不安定型／C 学力不足型／C\' 学習不足・不安定型（名前は資料によって少し違います）',
      '・問題の類型（正答率 50% と注意係数 0.5 で分ける）：A 易しい・安定／A\' 易しい・異質／B 難しい・安定／B\' 難しい・異質。異質（\'）の問題は、問題文・選択肢・採点のしかたを見直す手がかりになります',
      '・S 曲線と P 曲線が大きく離れているほど、学級の中で答え方のばらつきが大きいことを表します',
    ]
    ws.addRow([])
    for (const t of notes) ws.addRow([t])
  }
  if (classKeys.length > 1) {
    for (const k of classKeys) {
      const rs = rows.filter(r => r.student && `${r.grade}-${r.cls}` === k)
      spSheet(`S-P表（${rs[0].grade ? `${rs[0].grade}年` : ''}${rs[0].cls}組）`, rs)
    }
    spSheet('S-P表（全体）', rows)
  } else {
    spSheet('S-P表', rows)
  }

  // 作業時間（テスト全体。段階ごと・答案1枚あたり・版ごと）
  if (work) {
    const sum = summarizeWork(work.workLog)
    const wrows = workRows(sum)
    const ws = wb.addWorksheet('作業時間')
    const min = (ms: number) => Math.round(ms / 600) / 100 // 分（小数2けた）
    ws.addRow(['段階', `${KIND_LABELS.work}（分）`, `${KIND_LABELS.wait}（分）`, `${KIND_LABELS.away}（分）`, '計（分）', '計'])
    for (const r of wrows) ws.addRow([r.label, min(r.t.work), min(r.t.wait), min(r.t.away), min(r.total), formatDuration(r.total)])
    ws.getRow(1).eachCell(c => { c.fill = fill(HEAD); c.font = { bold: true }; c.border = border })
    if (wrows.length) ws.getRow(wrows.length + 1).font = { bold: true }
    const total = sumKinds(sum.total)
    const sheets = work.sheets.length
    const graded = Object.values(work.marks).reduce((n, m) => n + Object.keys(m).length, 0)
    const gradingMs = sumKinds(sum.byPhase.grading)
    ws.addRow([])
    ws.addRow(['答案', sheets, '枚'])
    ws.addRow(['採点した欄', graded, '欄'])
    if (sheets && total) ws.addRow(['答案1枚あたり（全体）', min(total / sheets), '分', formatDuration(total / sheets)])
    if (sheets && gradingMs) ws.addRow(['答案1枚あたり（採点）', min(gradingMs / sheets), '分', formatDuration(gradingMs / sheets)])
    if (graded && gradingMs) ws.addRow(['採点1欄あたり', Math.round(gradingMs / graded / 100) / 10, '秒'])
    if (sum.first !== null && sum.last !== null) ws.addRow(['記録した期間', `${new Date(sum.first).toLocaleString('ja-JP')} 〜 ${new Date(sum.last).toLocaleString('ja-JP')}`])
    ws.addRow([])
    ws.addRow(['版', `${KIND_LABELS.work}（分）`, `${KIND_LABELS.wait}（分）`, `${KIND_LABELS.away}（分）`, '計（分）'])
    for (const v of sum.byVersion) ws.addRow([v.version, min(v.total.work), min(v.total.wait), min(v.total.away), min(sumKinds(v.total))])
    ws.addRow([])
    for (const t of [
      '見方（作業時間）',
      '・段階は画面の上のタブです。クラスを選んで出力しても、テスト全体の時間です',
      '・操作：キー・クリック・ホイールで操作していた時間。2分操作がなければ、最後に操作したところで止まります（待った2分は数えません）。アプリのタブを隠すと止まります',
      '・処理待ち：答案の読み込みや AI の返事など、アプリが処理していた時間',
      '・ほかの画面：「AI読み取り」の段階で、ほかのタブ（Gemini など）にいた時間（1回につき10分まで）',
    ]) ws.addRow([t])
    ws.getColumn(1).width = 24
    for (let c = 2; c <= 6; c++) ws.getColumn(c).width = 14
  }

  wb.title = title
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
