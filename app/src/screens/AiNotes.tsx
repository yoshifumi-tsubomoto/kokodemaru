// 採点画面（問題別・生徒別）で共通に使う、AI の読み取り・評価の表示
import { evidenceOf, type Evaluation } from '../core/explain'
import type { Question } from '../core/types'

/** 説明問題の答案の下に出す、書き起こし・書けている要素・コメント案 */
export function ExplainNote({ q, text, evaluation, written, onComment, brief, suspect, where }: {
  q: Question
  /** 読み取り用PDFのどの番号で読んだか（「読み取り用PDF B の B012番」。取り違えを調べるため） */
  where?: string
  /** 書かれている量と読み取りの字数が見合わない（別の答案の読み取りが入った恐れ） */
  suspect?: boolean
  /** 要素は「✓1 ✗2」の印だけにする（要素の文と根拠はマウスを乗せると出る） */
  brief?: boolean
  text: string
  evaluation: Evaluation | undefined
  written: boolean
  onComment: (comment: string) => void
}) {
  return (
    <div className="explainnote" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      {suspect && <div className="suspect" title="右クリックの「この答案のAI読み取りを消す」で消して、AI読み取りの画面から送り直せます">⚠ 別の答案の読み取りが入った恐れがあります（書かれている量と見合わない、または別の問題の正答と同じ）</div>}
      <div className="transcript" title={`AI が書き起こした文（読み違いがないか、画像と見比べてください）${where ? `\n${where}` : ''}`}>
        {text || '（書き起こしなし）'}
        {where && <span className="where">［{where.replace(/^読み取り用PDF .+ の (.+)番$/, '$1')}］</span>}
      </div>
      {evaluation && brief && (
        <div className="comment brief">
          {(q.rubric ?? []).map((r, i) => {
            const on = evaluation.hits.includes(i + 1)
            const quote = on ? evidenceOf(evaluation.evidence).get(i + 1) : undefined
            // 誤り（書いていたら0点）は、書かれていたときだけ出す
            if (r.ng) return on ? <span key={i} className="chip warn" title={`要素${i + 1}（誤り・書いていたら0点）：${r.text}${quote ? `\n根拠：『${quote}』` : ''}`}>⚠{i + 1}</span> : null
            if (r.deduct) return on ? <span key={i} className="chip warn" title={`要素${i + 1}（減点 −${r.deduct}点）：${r.text}${quote ? `\n根拠：『${quote}』` : ''}`}>−{r.deduct}</span> : null
            return (
              <span key={i} className={`chip ${on ? 'on' : 'off'}`} title={`要素${i + 1}：${r.text}（${r.points}点）${quote ? `\n根拠：『${quote}』` : on ? '' : '\n書けていない'}`}>
                {on ? '✓' : '✗'}{i + 1}
              </span>
            )
          })}
          {evaluation.mismatch && <span className="chip warn" title="AI の点数と、要素から計算した点数が違う">⚠</span>}
          {evaluation.comment && (
            <>
              <span className="text">💬 {evaluation.comment}</span>
              <button disabled={written} onClick={e => { onComment(evaluation.comment); e.currentTarget.blur() }}>{written ? '書き込み済み' : '答案に書き込む'}</button>
            </>
          )}
        </div>
      )}
      {evaluation && !brief && (
        <>
          <div className="chips" title={evaluation.evidence}>
            {(q.rubric ?? []).map((r, i) => {
              const on = evaluation.hits.includes(i + 1)
              const quote = on ? evidenceOf(evaluation.evidence).get(i + 1) : undefined
              if (r.ng) return on ? <span key={i} className="chip warn">⚠ 誤り（0点） 要素{i + 1} {r.text}{quote && <q>{quote}</q>}</span> : null
              if (r.deduct) return on ? <span key={i} className="chip warn">−{r.deduct} 減点 要素{i + 1} {r.text}{quote && <q>{quote}</q>}</span> : null
              return (
                <span key={i} className={`chip ${on ? 'on' : 'off'}`}>
                  {on ? '✓' : '✗'} 要素{i + 1} {r.text}（{r.points}）{quote && <q>{quote}</q>}
                </span>
              )
            })}
            {evaluation.mismatch && <span className="chip warn">AI の点数と、要素から計算した点数が違う</span>}
          </div>
          {evaluation.comment && (
            <div className="comment">
              <span>💬 {evaluation.comment}</span>
              <button disabled={written} onClick={e => { onComment(evaluation.comment); e.currentTarget.blur() }}>{written ? '書き込み済み' : '答案に書き込む'}</button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

