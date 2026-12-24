// AI読み取りの画面の「4. 精度と改善」：先生の採点を正解として、AI の候補との食い違いを原因ごとに分け、
// 直す手だて（別解に追加・自信ありを当てにしない・食い違いを見る）を出す。直したら、精度を記録して前と比べる
import type { Dispatch } from 'react'
import type { Agreement } from '../core/term'
import type { Question } from '../core/types'
import type { Action, Project } from '../state/project'
import { BUCKET_LABEL, bucketOf, wilson } from '../core/learn'
import { useLearning } from './useLearning'
import { altSuggestions, calibration, CAUSE_HINT, CAUSE_LABEL, diagnose, distrusted, mixInGraded, TRUST, type Cause, type DiagCell } from '../core/diagnose'

const KIND: Record<string, string> = { term: '用語', explain: '説明', symbol: '記号', manual: '手で採点' }
const LEVEL: Record<string, string> = { high: '自信あり', mid: '少し迷う', low: '自信なし' }
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '―')

export default function ImprovePanel({ project, dispatch, perQ, total, onShowIds, readCount, suspectCount, api }: {
  project: Project
  dispatch: Dispatch<Action>
  perQ: { q: Question; cells: DiagCell[]; agree: Agreement }[]
  total: Agreement
  onShowIds?: (qno: number, ids: string[]) => void
  /** 読み取った欄（字のあるもの）と、そのうち疑わしい読み取りの数 */
  readCount: number
  suspectCount: number
  /** Claude API で読み取っているとき（確認用の欄は使わないので、その行を出さない） */
  api?: boolean
}) {
  // 自信の学習（採点の画面と同じもの）。早く返すより前に呼ぶ
  const learning = useLearning(project)
  const cells = perQ.flatMap(x => x.cells)
  if (!cells.length) return <p className="hint-inline">AIで読み取った問題を採点すると、ここに一致した割合と、食い違いの原因・直し方が出ます。</p>

  const misses = diagnose(cells)
  const byCause = new Map<Cause, number>()
  for (const m of misses) byCause.set(m.cause, (byCause.get(m.cause) ?? 0) + 1)
  const answerOf = new Map(perQ.map(x => [x.q.no, x.q.answer]))
  const allAlts = altSuggestions(cells, answerOf)
  // 正答と似ている読み取りだけを別解の候補にする。似ていないものは、Gemini の読み違い・取り違えらしいので送り直す
  const alts = allAlts.filter(a => a.likely)
  const wrongReads = allAlts.filter(a => !a.likely)
  /** 食い違った用語・記号の読み取り（送り直して、新しい形のPDFで読み直す） */
  const missKeys = misses.filter(m => m.kind !== 'explain' && (m.cause === 'alt' || m.cause === 'falseOk' || m.cause === 'blankMiss')).map(m => m.key)
  const resend = (keys: string[], what: string) => {
    if (!keys.length || !confirm(`${what}${keys.length}欄の読み取りを消して、送り直しますか？（採点結果は消えません。2. の ① を押すと、画像の横に記号のある新しい形のPDFで送ります）`)) return
    dispatch({ type: 'removeAiReadings', keys })
  }
  const calib = calibration(cells)
  const shaky = new Map(distrusted(cells).map(d => [d.qno, d]))
  const log = project.aiAccuracyLog ?? []
  const last = log.at(-1)

  const addAlt = (q: Question, reading: string) => {
    const alts = [...new Set([...(q.term?.alts ?? []), reading])]
    dispatch({ type: 'updateQuestion', no: q.no, patch: { term: { kana: '', ...q.term, alts } } })
  }

  // 取り違えの割合（3つの見方）
  const checks = project.aiCheckLog ?? []
  const received = checks.reduce((n, c) => n + c.received, 0), rejected = checks.reduce((n, c) => n + c.rejected, 0), realigned = checks.reduce((n, c) => n + c.realigned, 0)
  const mix = mixInGraded(cells, project.template?.questions ?? [])
  const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : undefined)
  const record = () => dispatch({ type: 'logAccuracy', record: {
    at: Date.now(), ...total, rejectPct: rate(rejected, received), suspectPct: rate(suspectCount, readCount), mixPct: rate(mix, cells.length),
  } })
  const diff = (now: number, before: number) => {
    const d = Math.round((now - before) * 1000) / 10
    return d === 0 ? '±0' : d > 0 ? `+${d}` : `${d}`
  }

  return (
    <div className="improve">
      <p className="accuracy">
        全体：<b>{pct(total.agree, total.total)}</b>（{total.agree}/{total.total}）
        自信ありの答案だけ：<b className={total.highTotal && total.highAgree / total.highTotal < TRUST ? 'low' : ''}>{pct(total.highAgree, total.highTotal)}</b>（{total.highAgree}/{total.highTotal}）
        {/* 自信ありの欄が全体のどれだけか（まとめて採点できる欄の割合。多いほど、先生が1枚ずつ見る欄が減る） */}
        自信ありの欄の割合：<b>{pct(total.highTotal, total.total)}</b>（{total.highTotal}/{total.total}）
        {last && last.total > 0 && (
          <small>　前の記録（{new Date(last.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}）から
            全体 {diff(total.agree / (total.total || 1), last.agree / last.total)}ポイント・
            自信あり {last.highTotal ? diff(total.highAgree / (total.highTotal || 1), last.highAgree / last.highTotal) : '―'}ポイント</small>
        )}
      </p>
      <p className="hint-inline">
        「自信ありの答案だけ」が {Math.round(TRUST * 100)}% 以上なら、自信ありのグループはまとめて採点しても安心です。「自信ありの欄の割合」が多いほど、1枚ずつ確かめる欄が減ります。下の手だてで直したら「今の精度を記録する」を押して、前と比べてください。
        <button onClick={record}>今の精度を記録する</button>
      </p>

      {/* Claude API は欄を1つずつ送るので、番号と画像の取り違えは起きない。取り違えの見張りは Gemini のときだけ出す */}
      {!api && <>
      <h4>取り違え（Gemini が番号と画像の組を取り違えたもの）の割合</h4>
      <table className="imptable">
        <tbody>
          {!api && <tr><th>確認用の欄で見つけて捨てた</th><td>{pct(rejected, received)}<small>（{rejected}/{received}欄）</small>{realigned > 0 && <small>　ほかに1つずれを付け直した {realigned}欄</small>}</td>
            <td className="hint">Gemini の答えを読み込むたびに数えています。捨てた欄は送り直すので、採点には混ざりません</td></tr>}
          <tr><th>残っている疑わしい読み取り</th><td>{pct(suspectCount, readCount)}<small>（{suspectCount}/{readCount}欄）</small></td>
            <td className="hint">別の問題の正答と同じ・量と字数が見合わないなど。生徒が本当にそう書いたものも入ります</td></tr>
          <tr><th>採点で分かった取り違えらしいもの</th><td>{pct(mix, cells.length)}<small>（{mix}/{cells.length}件）</small></td>
            <td className="hint">AIは〇で先生は〇以外、または読み取りが別の問題の正答と同じで先生は〇以外</td></tr>
        </tbody>
      </table>
      </>}

      <h4>自信の段ごとの一致</h4>
      <table className="imptable">
        <thead><tr>{calib.map(c => <th key={c.level}>{LEVEL[c.level]}</th>)}</tr></thead>
        <tbody><tr>{calib.map(c => <td key={c.level}>{pct(c.agree, c.total)}<small>（{c.agree}/{c.total}）</small></td>)}</tr></tbody>
      </table>

      {/* 自信の学習：用語の問題で、正答とぴったり同じに読めた答案が、自信の段ごとにどれだけ先生の採点と合ったか */}
      <h4>自信の学習（用語の問題・正答とぴったり同じに読めた答案）</h4>
      <p className="hint-inline">
        <label><input type="checkbox" checked={learning.enabled} onChange={e => learning.setEnabled(e.target.checked)} /> 先生の採点から学んで、自信を上げ下げする</label>
        　低めに見積もっても {Math.round(TRUST * 100)}% 以上合っている組は自信ありに上げ、自信ありでも当てにならない組は下げます。上げた答案はまとめて選ばれますが、自動では採点しません。
        数えるのは組ごとの件数だけで（ほかのテストの分も合わせる）、バックアップのファイルで別の端末に移せます。
      </p>
      <table className="imptable">
        <thead><tr><th>組</th><th>このテスト</th><th>これまでの合計</th><th>今の扱い</th></tr></thead>
        <tbody>
          {(['high', 'mid', 'low'] as const).map(level => {
            const b = bucketOf(level), all = learning.stats[b], cur = learning.current[b]
            const d = learning.decisions.get(b)
            const lo = all ? wilson(all.agree, all.n).lo : 0
            return (
              <tr key={b}>
                <td>{BUCKET_LABEL[b]}</td>
                <td>{cur ? <>{pct(cur.agree, cur.n)}<small>（{cur.agree}/{cur.n}）</small></> : '―'}</td>
                <td>{all ? <>{pct(all.agree, all.n)}<small>（{all.agree}/{all.n}。低めに見積もって {pct(Math.round(lo * 1000), 1000)}）</small></> : '―'}</td>
                <td>{d === 'up' ? <b className="okmark">自信ありに上げている</b> : d === 'down' ? <b className="low">少し迷うに下げている</b>
                  : level === 'high' ? 'そのまま' : '件数がたまるまで、そのまま'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>

      {misses.length > 0 && (
        <>
          <h4>食い違いの原因（{misses.length}件）
            {missKeys.length > 0 && <button onClick={() => resend(missKeys, '食い違った用語・記号の')} title="先生の採点と食い違った読み取りを、新しい形のPDF（画像の横に記号）で読み直します。読み直したあと、もう一度精度を記録して比べてください">食い違った読み取りを送り直す（{missKeys.length}欄）</button>}</h4>
          <table className="imptable causes">
            <tbody>
              {[...byCause.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => (
                <tr key={c}><th>{CAUSE_LABEL[c]}</th><td className="n">{n}件</td><td className="hint">{CAUSE_HINT[c]}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {alts.length > 0 && (
        <>
          <h4>別解の候補（先生が〇にした読み取りで、正答と字が似ているもの：{alts.length}件）
</h4>
          <p className="hint-inline">Gemini の読み違い（「吸熱反応」を「収熱反応」と読んだなど）も入るので、まとめては追加できません。「答案を見る」で、生徒が本当にそう書いていて、〇にしてよい答えだけを1つずつ追加してください。</p>
          <table className="imptable">
            <thead><tr><th>問</th><th>正答</th><th>読み取り</th><th>先生が〇</th><th /></tr></thead>
            <tbody>
              {alts.map(a => {
                const q = perQ.find(x => x.q.no === a.qno)!.q
                return (
                  <tr key={`${a.qno}|${a.reading}`}>
                    <td>{a.qno}</td><td>{q.answer}</td><td><b>{a.reading}</b></td><td>{a.ok}人</td>
                    <td>
                      <button onClick={() => addAlt(q, a.reading)} title="この読み取りを〇とする別解にします（読み違いのときは追加しないでください）">別解に追加</button>
                      {onShowIds && <button onClick={() => onShowIds(a.qno, a.ids)}>答案を見る</button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}

      {wrongReads.length > 0 && (
        <>
          <h4>{api ? '読み違いらしいもの' : '読み違い・取り違えらしいもの'}（先生は〇だが、読み取りが正答と似ていない：{wrongReads.reduce((n, a) => n + a.ok, 0)}欄）
            <button onClick={() => resend(perQ.flatMap(x => wrongReads.filter(a => a.qno === x.q.no).flatMap(a => a.ids.map(id => `${id}:${a.qno}`))), '読み違い・取り違えらしい')}>送り直す</button></h4>
          <p className="hint-inline">別解にはしません。例：{wrongReads.slice(0, 3).map(a => `問${a.qno}「${a.reading}」（正答「${answerOf.get(a.qno)}」）`).join('、')}</p>
        </>
      )}

      <h4>問題ごと</h4>
      <table className="imptable">
        <thead><tr><th>問</th><th>種類</th><th>一致</th><th>自信ありの一致</th><th>自信ありの割合</th><th>食い違い</th><th>自信ありを当てにしない</th></tr></thead>
        <tbody>
          {perQ.filter(x => x.cells.length).map(({ q, agree }) => {
            const ms = misses.filter(m => m.qno === q.no)
            const sh = shaky.get(q.no)
            return (
              <tr key={q.no} className={sh ? 'shaky' : ''}>
                <td>{q.no}</td>
                <td>{KIND[q.kind] ?? q.kind}</td>
                <td>{pct(agree.agree, agree.total)}<small>（{agree.agree}/{agree.total}）</small></td>
                <td>{pct(agree.highAgree, agree.highTotal)}<small>（{agree.highAgree}/{agree.highTotal}）</small>{sh && <b className="low">　当てにならない</b>}</td>
                <td>{pct(agree.highTotal, agree.total)}</td>
                <td>
                  {ms.length ? <>{ms.length}件 {onShowIds && <button onClick={() => onShowIds(q.no, ms.map(m => m.sheetId))}>食い違いを見る</button>}</> : '―'}
                </td>
                <td>
                  <label title="自信ありの候補を「少し迷う」に下げて、まとめて選ぶ・自動採点の対象から外します">
                    <input type="checkbox" checked={!!q.aiDistrust} onChange={e => dispatch({ type: 'updateQuestion', no: q.no, patch: { aiDistrust: e.target.checked } })} />
                    {sh && !q.aiDistrust ? 'おすすめ' : ''}
                  </label>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      {log.length > 0 && (
        <>
          <h4>精度の記録</h4>
          <table className="imptable">
            <thead><tr><th>日時</th><th>全体</th><th>自信ありの答案だけ</th><th>自信ありの割合</th>{!api && <th>取り違え（捨てた／疑わしい／採点で分かった）</th>}</tr></thead>
            <tbody>
              {log.slice(-8).reverse().map(r => (
                <tr key={r.at}>
                  <td>{new Date(r.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{pct(r.agree, r.total)}<small>（{r.agree}/{r.total}）</small></td>
                  <td>{pct(r.highAgree, r.highTotal)}<small>（{r.highAgree}/{r.highTotal}）</small></td>
                  <td>{pct(r.highTotal, r.total)}</td>
                  {!api && <td>{[r.rejectPct, r.suspectPct, r.mixPct].map(v => (v === undefined ? '―' : `${v}%`)).join(' ／ ')}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
