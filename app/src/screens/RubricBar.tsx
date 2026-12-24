// 説明問題の採点基準（要素ごとの配点）を、正答例の欄の下に並べる（採点中、いつも基準が見えるように）
import type { Question } from '../core/types'

export default function RubricBar({ q, onEdit }: { q: Question; onEdit?: (qno: number) => void }) {
  if (!q.rubric?.length) return null
  return (
    <div className={`rubricbar${onEdit ? ' editable' : ''}`} onClick={onEdit && (() => onEdit(q.no))}
      title={onEdit ? 'クリックすると「AI読み取り」の画面で、この問題の採点基準を直せます' : undefined}>
      <b>採点基準{q.rubricScoring === 'all' && `（部分点なし：すべてそろって${q.points}点）`}{onEdit && <span className="edit">✎ 直す</span>}</b>
      {q.rubric.map((r, i) => r.ng
        ? <span key={i} className="ng">要素{i + 1}（誤り・書いていたら0点）：{r.text}</span>
        : r.deduct ? <span key={i} className="ng">要素{i + 1}（減点 −{r.deduct}点）：{r.text}</span>
        : <span key={i}>要素{i + 1}：{r.text}{q.rubricScoring !== 'all' && `（${r.points}点）`}</span>)}
    </div>
  )
}
