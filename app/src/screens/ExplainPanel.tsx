// AI読み取りの画面の「説明問題の評価」：採点基準（要素ごとの配点）を作り、書き起こした答案を Gemini に評価させる。
// Gemini へ渡すのは、模範解答と、書き起こした答案の文（番号だけ）。誰の答案かは、この端末の対応表でしか分からない
import { useEffect, useRef, useState, type Dispatch } from 'react'
import { useKept } from './keptState'
import { errorText } from './claudeClient'
import {
  buildEvalPrompt, buildRubricPrompt, isExplain, makeEvalItems, parseEval, parseRubric, scoreOf,
  type EvalItem, type Evaluation, type RubricItem, COMMON_DEDUCTS, hasDeduct, setDeduct, suggestDeduct, type CommonDeduct, evalSig,
} from '../core/explain'
import { aiKey, hasEndMark } from '../core/term'
import { applyQuestionTexts } from '../core/template'
import { yen, type ClaudeModel } from '../core/claudeRead'
import { paperCost, paperImages, readPaperWithClaude, sheetImage } from './paperReader'
import { DraftInput, DraftTextarea } from './DraftText'
import { isGoodItem, type Question } from '../core/types'
import BusyStatus from './BusyStatus'
import type { Action, Project } from '../state/project'

const GEMINI_URL = 'https://gemini.google.com/app'
/** 1回の評価で送る答案の数（Gemini の答えが長くなりすぎて、ページが固まらないように） */
const EVAL_CHUNK = 60

/** まとめて入れる表に出すよくある減点（単位は、数値で答える用語の問題では正答と字で比べて✕になり、説明問題ではまれなので、1問ずつのチェックだけにする） */
const BULK_DEDUCTS = COMMON_DEDUCTS.filter(d => d.id !== 'unit')

/** スキャンした問題用紙の問題文を、Gemini に書き起こしてもらう指示文（問題用紙と、解答用紙または正答例の PDF と一緒に渡す） */
const QUESTION_TEXT_PROMPT = `添付はテストの問題用紙と、解答用紙（または正答例）です。解答用紙の通し番号（解答欄の右の番号）ごとに、その小問の問題文を問題用紙から書き出してください。
・問題用紙に通し番号（例：【知識・技能】⑲ の 19）が書いてあれば、それを使う
・問題用紙に通し番号がなければ、解答用紙の大問・小問の番号（例：〔1〕の（2））と見比べて、通し番号を決める
・はじめに、大問ごとに「大問 番号 前置き」の行を書く。前置きは、大問の初めにある実験・観察の説明や表の中身（例：大問4 ダミーの実験Aで、2つの物質を混ぜて質量を調べた。…）
・そのあとに、小問ごとに「番号 〔大問〕(小問) 問題文」の行を書く（番号は通し番号。例：30 〔4〕(2) 下線部のようになったのはなぜか。簡単に説明しなさい。）
・大問の前置きは、小問の問題文にはくり返さない。小問の中だけにある実験の説明・表の中身は、その問題文の前に短く入れる
・図は「（図：〜）」のように、言葉で短く説明する
・ページの順番がばらばらでも、通し番号の順に並べる
・説明や前置きは書かず、一覧だけを出す
・マークダウンの飾り（**、#、- など）は使わず、ふつうの文で書く
・大問の前置きの行は、必ず新しい行の先頭を「大問」で始める（小問の問題文の続きに書かない）`

export default function ExplainPanel({ project, dispatch, openQNo, onBack, ask, claude }: {
  project: Project
  dispatch: Dispatch<Action>
  /** 最初から開いておく問題（採点画面の採点基準から来たとき） */
  openQNo?: number | null
  /** 採点画面に戻る（採点画面から来たときだけ） */
  onBack?: () => void
  /** Claude API で問い合わせる（初期設定で Claude API を選んだとき）。あれば、コピー・貼り付けの代わりに自動で頼む */
  ask?: (prompt: string) => Promise<string>
  /** Claude API の設定（スキャンした問題用紙を Claude で読むのに使う） */
  claude?: { model: ClaudeModel; limitYen: number }
}) {
  const { template, sheets } = project
  const qs = (template?.questions ?? []).filter(isExplain)
  const [open, setOpen] = useState<number | null>(openQNo ?? null)
  // 採点画面から来たときは、開いた採点基準まで画面を動かす
  const rubricRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (openQNo != null) rubricRef.current?.scrollIntoView({ block: 'center' }) }, [openQNo])
  const [msg, setMsg] = useKept('explain.msg', '')
  // よくある減点をまとめて入れる表で、先生が変えたチェック（変えていないところは、入っているか・自動のチェックで決める）
  const [deductPicks, setDeductPicks] = useKept<Record<string, boolean>>('explain.deductPicks', {})
  const [deductMsg, setDeductMsg] = useKept('explain.deductMsg', '')
  /** クリップボードを読めなかったときの貼り付けの欄（どちらの答えか） */
  const [paste, setPaste] = useState<{ kind: 'rubric' | 'eval'; text: string } | null>(null)
  /** Claude API で問い合わせ中 */
  const [asking, setAsking] = useKept('explain.asking', '')
  /** いま何を頼んでいるか（待ちの知らせを、その操作の所にだけ出すため） */
  const [askingFor, setAskingFor] = useKept<'paper' | 'eval'>('explain.askingFor', 'eval')
  /** 問題用紙を読んだ結果（ファイルを選ぶ欄のすぐ下に出す。ほかの画面に移っている間に読み終わっても、戻ると分かるように） */
  const [paperMsg, setPaperMsg] = useKept('explain.paperMsg', '')
  /** 問題文をまとめて入れる欄 */
  const [qtext, setQtext] = useState('')
  /** スキャンした問題用紙を Claude で読み、問題文をそのまま入れる */
  async function readPaper(file: File) {
    if (!claude || !template) return
    try {
      setPaperMsg('')
      setAskingFor('paper')
      setAsking('問題用紙を画像にしています…')
      const images = await paperImages(file)
      const sheet = await sheetImage()
      if (!confirm(`問題用紙の${images.length}枚の画像（横長のページは左右に分けたもの）と、解答用紙（正答例）の画像を Claude に送って、小問ごとの問題文を読み、表に入れます（${yen(paperCost(sheet ? [...images, sheet] : images, claude.model))}ほど）。\n送るのは問題用紙の画像だけで、生徒の答案や名前は送りません。テストの問題を外に送ることになるので、学校や発行元のきまりも確かめてください。よろしいですか？`)) return
      setAsking('Claude で問題用紙を読んでいます…')
      const text = await readPaperWithClaude(images, sheet, claude.model, claude.limitYen, QUESTION_TEXT_PROMPT)
      const r = applyQuestionTexts(template, text)
      if (r.filled.length) dispatch({ type: 'setTemplate', template: r.template })
      const done = r.filled.length
        ? `✓ ${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}に読み終わりました。${r.filled.length}問の問題文${r.intros.length ? `と、大問${r.intros.length}つの前置き` : ""}を入れました。説明問題の「問題文・採点基準を編集」で確かめてください${r.skipped.length ? `（入れなかった番号：${r.skipped.slice(0, 3).join('、')}${r.skipped.length > 3 ? '…' : ''}）` : ''}`
        : '問題文を読めませんでした'
      setPaperMsg(done)
    } catch (e) {
      setPaperMsg(`問題用紙を読めませんでした：${errorText(e)}`)
    } finally {
      setAsking('')
    }
  }
  if (!template || !qs.length) return null

  const ids = sheets.map(s => s.id)
  const textOf = (sheetId: string, qno: number) => project.aiReadings?.[aiKey(sheetId, qno)]?.text ?? ''
  const hasRubric = (q: Question) => !!q.rubric?.length
  /** その答案の評価の今の印（採点基準・問題文・書き起こしが変わると変わる） */
  const sigOf = (q: Question, sheetId: string) => evalSig(q, q.section ? template?.intros?.[q.section.daimon] : undefined, textOf(sheetId, q.no))
  /** 評価したあとに、採点基準・問題文・書き起こしが変わった（印のない前の評価は、変わっていないものとする） */
  const isStale = (q: Question, sheetId: string) => { const e = project.aiEvals?.[aiKey(sheetId, q.no)]; return !!e?.sig && e.sig !== sigOf(q, sheetId) }
  /** 評価を頼む答案：採点基準があり、書き起こしがあって空でなく、まだ評価していないもの、または評価のあとで採点基準などが変わったもの */
  const todo = qs.filter(hasRubric).flatMap(q => ids
    .filter(id => textOf(id, q.no).trim() && (!project.aiEvals?.[aiKey(id, q.no)] || isStale(q, id)))
    .map(id => ({ sheetId: id, qno: q.no })))
  const staleCount = todo.filter(t => project.aiEvals?.[aiKey(t.sheetId, t.qno)]).length

  const update = (no: number, rubric: RubricItem[]) => dispatch({ type: 'updateQuestion', no, patch: { rubric } })

  async function copy(text: string, done: string) {
    try { await navigator.clipboard.writeText(text); setMsg(done) } catch { setMsg('コピーできませんでした') }
  }

  async function readClipboard(kind: 'rubric' | 'eval') {
    try {
      const text = await navigator.clipboard.readText()
      if (kind === 'rubric') loadRubric(text)
      else loadEval(text)
    } catch {
      setPaste({ kind, text: '' })
      setMsg('クリップボードを読めませんでした。Gemini の答えを、下の欄に貼り付けて「読み込む」を押してください')
    }
  }

  /** ① 採点基準の下書きを頼む（模範解答だけを渡す） */
  function askRubric() {
    const targets = qs.some(q => !hasRubric(q)) ? qs.filter(q => !hasRubric(q)) : qs
    copy(buildRubricPrompt(targets, template?.intros), `問${targets.map(q => q.no).join('・')}の採点基準の下書きを頼む指示文をコピーしました。Gemini の新しい会話に貼り付けて送信し、答えをコピーしてから ② を押してください`)
    window.open(GEMINI_URL, 'saiten-gemini-rubric')
  }

  function loadRubric(text: string) {
    const parsed = parseRubric(text)
    const found = qs.filter(q => parsed.has(q.no))
    if (!found.length) { setMsg('採点基準の下書きが見つかりませんでした。Gemini の答えをコピーしてから、もう一度 ② を押してください'); return }
    const overwrite = found.filter(hasRubric)
    if (overwrite.length && !confirm(`問${overwrite.map(q => q.no).join('・')}は、もう採点基準があります。下書きで置きかえますか？`)) return
    for (const q of found) update(q.no, parsed.get(q.no)!)
    setPaste(null)
    const bad = found.filter(q => parsed.get(q.no)!.reduce((a, r) => a + r.points, 0) !== q.points)
    setMsg(`問${found.map(q => q.no).join('・')}の採点基準を読み込みました。内容を確かめて、必要なら直してください。${bad.length ? `問${bad.map(q => q.no).join('・')}は、要素の配点の合計が問題の配点と違います。` : ''}`)
  }

  /** ③ 評価を頼む（採点基準と、書き起こした答案の文。番号だけで、誰の答案かは分からない） */
  function askEval() {
    const chunk = todo.slice(0, EVAL_CHUNK)
    if (!chunk.length) return
    const issued = project.evalItems ?? []
    const items = makeEvalItems(chunk).map((it, i) => ({ ...it, id: `#${String(issued.length + i + 1).padStart(4, '0')}` }))
    dispatch({ type: 'setEvalItems', items: [...issued, ...items] })
    const prompt = buildEvalPrompt(qs.filter(hasRubric), items, it => textOf(it.sheetId, it.qno), template?.intros)
    copy(prompt, `${items.length}件の評価を頼む指示文をコピーしました。Gemini の新しい会話に貼り付けて送信し、「--- おわり ---」が出たら答えをコピーして ④ を押してください`)
    window.open(GEMINI_URL, 'saiten-gemini-eval')
  }

  /** left：Claude で続けて評価しているときの、まだ頼んでいない件数（あれば「③を押して」ではなく「続けて評価しています」と出す） */
  function loadEval(text: string, issued: EvalItem[] = project.evalItems ?? [], left?: number): string[] {
    const parsed = parseEval(text)
    if (!parsed.size) { setMsg(left !== undefined ? '評価の答えが見つかりませんでした。' : '評価の答えが見つかりませんでした。Gemini の答えをコピーしてから、もう一度 ④ を押してください'); return [] }
    const byId = new Map(issued.map(it => [it.id, it] as const))
    const qOf = new Map(qs.map(q => [q.no, q]))
    const evals: Record<string, Evaluation> = {}
    let unknown = 0
    for (const [id, e] of parsed) {
      const it: EvalItem | undefined = byId.get(id)
      const q = it && qOf.get(it.qno)
      if (!it || !q) { unknown++; continue }
      const mine = scoreOf(q.rubric ?? [], e.hits, q.points, q.rubricScoring)
      evals[aiKey(it.sheetId, it.qno)] = { hits: e.hits, evidence: e.evidence, comment: e.comment, conf: e.conf, mismatch: mine !== e.score || undefined, sig: sigOf(q, it.sheetId) }
    }
    dispatch({ type: 'mergeAiEvals', evals })
    setPaste(null)
    const rest = todo.filter(t => !evals[aiKey(t.sheetId, t.qno)]).length
    setMsg([
      `${Object.keys(evals).length}件の評価を読み込みました。`,
      !hasEndMark(text) ? '最後の「おわり」の行がないので、答えが途中で切れているかもしれません。' : '',
      unknown ? `対応表にない番号が${unknown}件ありました（古い答えを貼っていないか確かめてください）。` : '',
      left !== undefined
        ? (left ? `残りの${left}件も、続けて評価しています（押す必要はありません）。` : '')
        : rest ? `まだ評価していない答案が${rest}件あります。続けて ③ を押してください。` : '説明問題の評価がすべて済みました。「採点」の画面で確かめてください。',
    ].join(''))
    return Object.keys(evals)
  }

  /** Claude API：採点基準の下書きを作ってもらう */
  async function apiRubric() {
    if (!ask) return
    const targets = qs.some(q => !hasRubric(q)) ? qs.filter(q => !hasRubric(q)) : qs
    setAskingFor('eval')
    setAsking(`問${targets.map(q => q.no).join('・')}の採点基準の下書きを作っています…`)
    try { loadRubric(await ask(buildRubricPrompt(targets, template?.intros))) } catch (e) { setMsg(`下書きを作れませんでした：${errorText(e)}`) }
    setAsking('')
  }

  /** Claude API：まだ評価していない答案を、${EVAL_CHUNK}件ずつ続けて評価してもらう */
  async function apiEval() {
    if (!ask) return
    setAskingFor('eval')
    let issued = project.evalItems ?? []
    let left = [...todo], done = 0
    // 答えの抜けた答案は、1回だけ頼み直す（AI がときどき何件か飛ばすため）
    const retried = new Set<string>()
    while (left.length) {
      const chunk = left.slice(0, EVAL_CHUNK)
      left = left.slice(EVAL_CHUNK)
      const items = makeEvalItems(chunk).map((it, i) => ({ ...it, id: `#${String(issued.length + i + 1).padStart(4, '0')}` }))
      issued = [...issued, ...items]
      dispatch({ type: 'setEvalItems', items: issued })
      setAsking(`評価しています…（${done}/${todo.length}件）`)
      try {
        const text = await ask(buildEvalPrompt(qs.filter(hasRubric), items, it => textOf(it.sheetId, it.qno), template?.intros))
        const got = new Set(loadEval(text, issued, left.length))
        done += got.size
        const missing = chunk.filter(c => !got.has(aiKey(c.sheetId, c.qno)) && !retried.has(aiKey(c.sheetId, c.qno)))
        missing.forEach(c => retried.add(aiKey(c.sheetId, c.qno)))
        left = [...left, ...missing]
      } catch (e) {
        setMsg(`評価の途中で止まりました（${done}件まで済み）：${errorText(e)}。もう一度押すと、残りを評価します`)
        setAsking('')
        return
      }
    }
    setAsking('')
    const skipped = todo.length - done
    setMsg(`${done}件の評価が済みました。「採点」の画面で確かめてください。${skipped > 0 ? `${skipped}件は、頼み直しても答えがありませんでした。もう一度「評価を Claude に頼む」を押すと、その分だけ頼みます。` : ''}`)
  }

  return (
    <section>
      <h3>3. 説明問題の評価（種類が「説明」の問題）</h3>
      <p className="hint-inline">
        採点基準（要素ごとの配点）を作り、2. で書き起こした答案を {ask ? 'Claude' : 'Gemini'} に評価させます。渡すのは、模範解答と書き起こした文だけです。
        点数は、AI が「書けている」とした要素の配点を足してアプリが計算します（「部分点なし」にした問題は、すべての要素が書けているときだけ配点どおり）。
      </p>
      <table className="aitable">
        <thead><tr><th>問</th><th>模範解答</th><th>問題文</th><th>採点基準</th><th>書き起こし</th><th>評価</th><th></th></tr></thead>
        <tbody>
          {qs.map(q => {
            const goods = (q.rubric ?? []).filter(isGoodItem), ngs = (q.rubric ?? []).filter(r => r.ng).length, deducts = (q.rubric ?? []).filter(r => !r.ng && r.deduct).length
            const sum = goods.reduce((a, r) => a + r.points, 0)
            const read = ids.filter(id => project.aiReadings?.[aiKey(id, q.no)]).length
            const done = ids.filter(id => project.aiEvals?.[aiKey(id, q.no)]).length
            const stale = ids.filter(id => isStale(q, id)).length
            return (
              <tr key={q.no}>
                <td className="no">{q.no}</td>
                <td className="model">{q.answer}</td>
                <td>{q.questionText ? 'あり' : <span className="hint-inline">なし</span>}</td>
                <td>{hasRubric(q) ? <>{q.rubricScoring === 'all' ? <>要素{goods.length}つ・すべてそろって{q.points}点</> : <>要素{goods.length}つ・{sum}点{sum !== q.points && <b className="warn">（配点{q.points}点と違う）</b>}</>}{ngs > 0 && <>・0点にする誤り{ngs}つ</>}{deducts > 0 && <>・減点{deducts}つ</>}</> : <span className="warn">未設定</span>}</td>
                <td>{read}/{ids.length}</td>
                <td>{done}/{ids.length}{stale > 0 && <small className="warn" title="評価のあとで採点基準・問題文・書き起こしを直した答案です。評価を頼むと、この分だけやり直します">（直した後 {stale}）</small>}</td>
                <td><button onClick={() => setOpen(open === q.no ? null : q.no)}>{open === q.no ? '閉じる' : '問題文・採点基準を編集'}</button></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {qs.length > 0 && (
        <details className="answerlist">
          <summary>よくある減点をまとめて入れる</summary>
          <p className="hint">チェックは、問題文と模範解答から当てはまりそうな問題に、はじめから入れてあります（漢字はすべての問題、理由は「なぜ」「理由」を問う問題）。要らないチェックを外して「チェックのとおりに採点基準へ入れる」を押してください。1点ずつ引きます。「単位がない」は、説明の中で数値を書く問題だけに、「問題文・採点基準を編集」で1問ずつ入れてください。チェックを変えると、ボタンが押せるようになります。入れたあとは「評価を Claude に頼む」（Gemini のときは ③）を押すと、減点を入れた問題の答案だけを評価し直します。</p>
          {(() => {
            const key = (no: number, id: string) => `${no}:${id}`
            // 先生が確かめた問題は、入っているとおり。まだの問題は、自動のはじめのチェック
            const picked = (q: Question, d: CommonDeduct) => deductPicks[key(q.no, d.id)] ?? (hasDeduct(q.rubric ?? [], d) || (!q.deductsReviewed && suggestDeduct(d, q)))
            const pending = qs.reduce((n, q) => n + BULK_DEDUCTS.filter(d => picked(q, d) !== hasDeduct(q.rubric ?? [], d)).length, 0)
            return (
              <>
                <table className="aitable deducttable">
                  <thead><tr><th>問</th><th>模範解答</th>{BULK_DEDUCTS.map(d => <th key={d.id} title={d.text}>{d.label}</th>)}</tr></thead>
                  <tbody>
                    {qs.map(q => (
                      <tr key={q.no}>
                        <td className="no">{q.no}</td>
                        <td className="model">{q.answer}</td>
                        {BULK_DEDUCTS.map(d => {
                          const on = picked(q, d), has = hasDeduct(q.rubric ?? [], d)
                          return (
                            <td key={d.id} className="check" title={on !== has ? (on ? 'まだ採点基準に入っていません' : 'まだ採点基準から外れていません') : undefined}>
                              <input type="checkbox" checked={on}
                                onChange={e => { setDeductPicks(p => ({ ...p, [key(q.no, d.id)]: e.target.checked })); setDeductMsg('') }} />
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="row"><button className="primary" disabled={!pending} onClick={() => {
                  let added = 0, removed = 0
                  const changed: number[] = []
                  for (const q of qs) {
                    let r = q.rubric ?? []
                    for (const d of BULK_DEDUCTS) {
                      const on = picked(q, d), had = hasDeduct(r, d)
                      if (on !== had) { r = setDeduct(r, d, on); if (on) added++; else removed++ }
                    }
                    if (r !== (q.rubric ?? [])) changed.push(q.no)
                    // 表に出ている問題は、先生が確かめたものとして覚える（外したチェックが、自動のチェックで戻らないように）
                    if (r !== (q.rubric ?? []) || !q.deductsReviewed) dispatch({ type: 'updateQuestion', no: q.no, patch: { rubric: r, deductsReviewed: true } })
                  }
                  setDeductPicks({})
                  setDeductMsg(`✓ 採点基準に、よくある減点を${added}つ入れ${removed ? `、${removed}つ外し` : ''}ました（問${changed.join('、')}）。評価が済んでいる問題は、評価を頼むと、その問題の答案だけを評価し直します`)
                }}>{pending ? `チェックのとおりに採点基準へ入れる（${pending}か所）` : 'チェックのとおりに採点基準に入っています'}</button>
                {deductMsg && <span className="done-msg">{deductMsg}</span>}</div>
              </>
            )
          })()}
        </details>
      )}
      <details className="answerlist">
        <summary>{claude ? '問題用紙から問題文を読む（スキャンした問題用紙など）' : '問題文をまとめて入れる（スキャンした問題用紙など）'}</summary>
        {/* Claude で読むときは、読んだ問題文がそのまま入るので、貼り付けの欄は出さない（直すときは、各問題の「問題文・採点基準を編集」で） */}
        {claude && <p className="hint">問題用紙のPDFを選ぶと、Claude が小問ごとの問題文と大問の前置き（実験の説明など）を読んで、そのまま入れます。読んだ問題文は、各問題の「問題文・採点基準を編集」で確かめて直せます。</p>}
        {!claude && <p className="hint">
          「番号 〔大問〕(小問) 問題文」の行で入れてください（番号は解答用紙の通し番号。〔大問〕(小問) はなくても構いません）。「大問4 （実験の説明）」の行は、大問の前置きとして入ります。番号で始まらない行は、前の行の続きになります。
          {!ask && 'スキャンした問題用紙は、下の指示文と一緒に、問題用紙と解答用紙（または正答例）のPDFを学校のアカウントの Gemini に渡すと、この形で書き起こしてもらえます（問題用紙に通し番号がなくても、解答用紙と見比べて番号を決めてもらいます）。'}
        </p>}
        {!ask && <div className="row"><button onClick={() => copy(QUESTION_TEXT_PROMPT, '問題文を書き起こしてもらう指示文をコピーしました。問題用紙と解答用紙（または正答例）のPDFと一緒に Gemini に渡し、答えを下の欄に貼ってください')}>Gemini 用の指示文をコピー</button></div>}
        {claude && (
          <div className="row">
            <label className="filepick" title="スキャンした問題用紙のPDFを Claude に送って、小問ごとの問題文を読み、そのまま入れます（生徒の答案や名前は送りません）">
              問題用紙PDFを Claude で読む <input type="file" accept="application/pdf" disabled={!!asking} onChange={e => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) readPaper(f)
              }} />
            </label>
            <BusyStatus text={askingFor === 'paper' ? asking : ''} />
          </div>
        )}
        {claude && paperMsg && !asking && <p className={paperMsg.startsWith('✓') ? 'paperdone' : 'paperdone fail'}>{paperMsg}</p>}
        {!claude && <>
        <textarea rows={5} value={qtext} onChange={e => setQtext(e.target.value)} placeholder={'大問4 （実験の説明）……\n30 〔4〕(2) 下線部のようになったのはなぜか。簡単に説明しなさい。'} />
        <div className="row"><button className="primary" disabled={!qtext.trim()} onClick={() => {
          const r = applyQuestionTexts(template, qtext)
          dispatch({ type: 'setTemplate', template: r.template })
          setMsg(`${r.filled.length}問の問題文${r.intros.length ? `と、大問${r.intros.length}つの前置き` : ""}を入れました。${r.skipped.length ? `入れなかった番号：${r.skipped.join('、')}` : ''}`)
          if (r.filled.length && !r.skipped.length) setQtext('')
        }}>問題文を入れる</button></div>
        </>}
      </details>
      {open !== null && (() => {
        const q = qs.find(x => x.no === open)
        if (!q) return null
        const rubric = q.rubric ?? []
        const set = (i: number, patch: Partial<RubricItem>) => update(q.no, rubric.map((r, k) => (k === i ? { ...r, ...patch } : r)))
        return (
          <div className="rubric" ref={rubricRef}>
            {onBack && <button className="primary backgrade" onClick={onBack}>← 採点に戻る（問{q.no}）</button>}
            <p><b>問{q.no}</b>（配点{q.points}点）模範解答：{q.answer}</p>
            {/* 大問が分からないテスト（スキャンした正答例など）では、前置きの欄は使えないので出さない（実験の説明は問題文に入れる）。文の欄は、欄を離れたときに書き込む（打つたびに書き込むと入力が遅れる） */}
            {q.section && (
              <label className="ptext">
                <span>大問{q.section.daimon}の前置き（実験の説明など）</span>
                <DraftTextarea rows={2} value={template.intros?.[q.section.daimon] ?? ''} placeholder="「① 正答例」で問題用紙PDFを読み込むと入ります"
                  onCommit={v => q.section && dispatch({ type: 'setTemplate', template: { ...template, intros: { ...(template.intros ?? {}), [q.section.daimon]: v } } })} />
              </label>
            )}
            <label className="ptext">
              <span>問題文{q.section ? `（大問${q.section.daimon}の(${q.section.shomon})）` : '（実験の説明など、解くのに必要なことも入れてください）'}</span>
              <DraftTextarea rows={2} value={q.questionText ?? ''}
                placeholder={template.scanned ? '上の「問題文をまとめて入れる」で入れるか、ここに貼り付けてください' : '「① 正答例」で問題用紙PDFを読み込むと入ります。ここに貼り付けても構いません'}
                onCommit={v => dispatch({ type: 'updateQuestion', no: q.no, patch: { questionText: v } })} />
            </label>
            <table className="aitable">
              <thead><tr><th>要素</th><th>書けていれば〇にする内容</th>{q.rubricScoring !== 'all' && <th>配点</th>}<th></th></tr></thead>
              <tbody>
                {rubric.map((r, i) => (
                  <tr key={i} className={r.ng || r.deduct ? 'ng' : undefined}>
                    <td className="no">{i + 1}</td>
                    <td>
                      {r.ng ? <span className="ngtag">誤り</span> : r.deduct ? <span className="ngtag">減点</span> : null}
                      <DraftInput className="rtext" value={r.text} placeholder={r.ng ? '書いていたら0点にする内容（例：水が逆流するのを防ぐ）' : r.deduct ? '当てはまれば減点する内容（例：漢字の間違い）' : undefined} onCommit={v => set(i, { text: v })} />
                      {/* 部分点なしで配点の列を出さないときも、減点の点はここで直せるようにする */}
                      {!r.ng && !!r.deduct && <span className="ngnote"> −<input className="points deductpts" type="number" min={1} value={r.deduct} onChange={e => set(i, { deduct: Math.max(1, Number(e.target.value) || 1) })} />点</span>}
                    </td>
                    {q.rubricScoring !== 'all' && <td>{r.ng ? <span className="ngnote">書いていたら0点</span> : r.deduct ? <span className="ngnote">当てはまれば引く</span> : <input className="points" type="number" min={0} value={r.points} onChange={e => set(i, { points: Number(e.target.value) || 0 })} />}</td>}
                    <td><button onClick={() => update(q.no, rubric.filter((_, k) => k !== i))}>消す</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* よくある減点：チェックで減点の項目を足す・外す（点は表の中で直せる） */}
            <div className="rscoring">
              よくある減点（1点ずつ引く）：
              {COMMON_DEDUCTS.map(d => {
                const on = hasDeduct(rubric, d)
                return (
                  <label key={d.label} className="deductpick">
                    <input type="checkbox" checked={on}
                      onChange={() => update(q.no, setDeduct(rubric, d, !on))} />
                    {d.label}
                  </label>
                )
              })}
            </div>
            {/* 部分点なし：要素ごとの配点は使わず、すべてそろったときだけ配点どおり。評価（どの要素が書けているか）はそのままで、点数だけ計算し直す */}
            <label className="rscoring" title="すべての要素が書けているときだけ配点どおりの点にし、1つでも欠けていれば0点にします。もう済んだ評価も、やり直さずにこの付け方で点数を出し直します">
              <input type="checkbox" checked={q.rubricScoring === 'all'}
                onChange={e => dispatch({ type: 'updateQuestion', no: q.no, patch: { rubricScoring: e.target.checked ? 'all' : 'partial' } })} />
              部分点なし（すべての要素が書けているときだけ{q.points}点、1つでも欠けていれば0点）
            </label>
            <div className="row">
              <button onClick={() => update(q.no, [...rubric, { text: '', points: 1 }])}>＋ 要素を足す</button>
              <button title="「水が逆流するのを防ぐ」など、理由を取り違えた答えを0点にします。ほかの要素が書けていても0点です" onClick={() => update(q.no, [...rubric, { text: '', points: 0, ng: true }])}>＋ 書いていたら0点にする誤りを足す</button>
              <button title="「よくある減点」にないもの（「文末が「〜から」になっていない」など）を足します。当てはまる答えから点を引きます（0点より下にはしません）。1つの答えにつき1回引きます" onClick={() => update(q.no, [...rubric, { text: '', points: 0, deduct: 1 }])}>＋ ほかの減点を足す</button>
              <button disabled={!ids.some(id => project.aiEvals?.[aiKey(id, q.no)])} title="採点基準を直したときなどに、この問題の評価だけを消して、③④でやり直します（採点結果と書き起こしは消えません）"
                onClick={() => { if (confirm(`問${q.no}の評価を消して、やり直しますか？（採点結果と書き起こしは消えません）`)) { dispatch({ type: 'clearAiEvals', qnos: [q.no] }); setMsg(`問${q.no}の評価を消しました。③ を押すと、この問題をもう一度評価します`) } }}>
                この問題の評価をやり直す
              </button>
            </div>
          </div>
        )
      })()}
      {ask ? (
        <div className="row explainsteps">
          <button disabled={!!asking} onClick={apiRubric}>採点基準の下書きを Claude に作ってもらう</button>
          <span className="sep" />
          <button className="primary" disabled={!todo.length || !!asking} onClick={apiEval}
            title="まだ評価していない答案と、評価のあとで採点基準・問題文・書き起こしを直した問題の答案だけを頼みます">評価を Claude に頼む{todo.length ? `（${todo.length}件${staleCount ? `。うち直した後 ${staleCount}件` : ''}）` : ''}</button>
          <button disabled={!!asking} title="ふつうは要りません。採点基準を直した問題は、「評価を Claude に頼む」でその問題だけやり直します" onClick={() => { if (confirm('説明問題の評価をすべて消して、全部やり直しますか？\n（採点基準を直した問題だけなら、消さずに「評価を Claude に頼む」を押すと、その問題だけやり直します。採点結果と書き起こしは消えません）')) { dispatch({ type: 'clearAiEvals', qnos: qs.map(q => q.no) }); setMsg('') } }}>すべての評価をやり直す</button>
          <BusyStatus text={askingFor === 'paper' ? '' : asking} />
        </div>
      ) : (
      <div className="row explainsteps">
        <button onClick={askRubric}>① 採点基準の下書きを頼む（指示文をコピー）</button>
        <button onClick={() => readClipboard('rubric')}>② 下書きを読み込む</button>
        <span className="sep" />
        <button className="primary" disabled={!todo.length} onClick={askEval}>③ 評価を頼む{todo.length ? `（${Math.min(EVAL_CHUNK, todo.length)}件${todo.length > EVAL_CHUNK ? ` ／ 残り${todo.length}件` : ''}）` : ''}</button>
        <button className="primary" disabled={!(project.evalItems ?? []).length} onClick={() => readClipboard('eval')}>④ 評価を読み込む</button>
        <button onClick={() => { if (confirm('説明問題の評価をすべて消しますか？（採点結果と書き起こしは消えません）')) { dispatch({ type: 'clearAiEvals', qnos: qs.map(q => q.no) }); setMsg('') } }}>すべての評価をやり直す</button>
      </div>
      )}
      {!todo.length && qs.some(q => !hasRubric(q)) && <p className="hint-inline">{ask ? '「評価を Claude に頼む」' : '③'} は、採点基準を作り、2. で書き起こしが済むと押せるようになります。</p>}
      {msg && <p className="packmsg">{msg}</p>}
      {paste && !ask && (
        <div className="pastebox">
          <textarea rows={4} value={paste.text} onChange={e => setPaste({ ...paste, text: e.target.value })} placeholder="Gemini の答えをここに貼り付ける" />
          <button className="primary" disabled={!paste.text.trim()} onClick={() => (paste.kind === 'rubric' ? loadRubric(paste.text) : loadEval(paste.text))}>読み込む</button>
        </div>
      )}
    </section>
  )
}
