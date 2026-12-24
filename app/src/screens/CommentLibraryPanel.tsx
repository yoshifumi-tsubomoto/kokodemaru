// コメント集：今の問題で使えるコメントを並べ、クリックで答案に置く。再利用の範囲はあとから変えられる
import { useState } from 'react'
import { addToLibrary, changeScope, SCOPE_LABELS, usableComments, type CommentScope, type LibraryComment } from '../core/annotations'

interface Props {
  library: LibraryComment[]
  onChange: (lib: LibraryComment[]) => void
  testKey: string
  qno: number | null
  /** 置こうとしている文（選んでいる項目） */
  pendingText: string | null
  onPick: (text: string | null) => void
}

const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export default function CommentLibraryPanel({ library, onChange, testKey, qno, pendingText, onPick }: Props) {
  const [text, setText] = useState('')
  const [scope, setScope] = useState<CommentScope>('question')
  const items = usableComments(library, testKey, qno)

  function add() {
    if (!text.trim()) return
    onChange(addToLibrary(library, text, scope, testKey, qno, newId))
    setText('')
  }

  return (
    <div className="comment-lib">
      <div className="lib-head">
        <b>コメント集</b><span>（問{qno ?? '—'}で使えるもの {items.length}件）</span>
      </div>
      {items.length === 0 && <p className="lib-empty">まだありません。答案に書いたコメントは、ここに自動で入ります。</p>}
      <ul>
        {items.map(c => (
          <li key={c.id} className={pendingText === c.text ? 'picked' : ''}>
            <button className="lib-text" title="クリックしてから、答案の置きたい位置をクリック"
              onClick={e => { onPick(pendingText === c.text ? null : c.text); e.currentTarget.blur() }}>
              {c.text}
            </button>
            <select value={c.scope} title="再利用の範囲"
              onChange={e => {
                onChange(library.map(x => (x.id === c.id ? changeScope(x, e.target.value as CommentScope, testKey, qno) : x)))
                e.target.blur()
              }}>
              {(Object.keys(SCOPE_LABELS) as CommentScope[]).map(s => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}
            </select>
            <button className="lib-del" title="コメント集から消す（答案に書いたものは消えません）"
              onClick={() => { if (confirm(`「${c.text}」をコメント集から消しますか？`)) onChange(library.filter(x => x.id !== c.id)) }}>×</button>
          </li>
        ))}
      </ul>
      <div className="lib-add">
        <textarea rows={2} value={text} placeholder="よく使うコメントを先に登録しておく" onChange={e => setText(e.target.value)} />
        <div className="row">
          <select value={scope} onChange={e => setScope(e.target.value as CommentScope)}>
            {(Object.keys(SCOPE_LABELS) as CommentScope[]).map(s => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}
          </select>
          <button onClick={add} disabled={!text.trim()}>コメント集に追加</button>
        </div>
      </div>
    </div>
  )
}
