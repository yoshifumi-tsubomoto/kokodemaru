// 答案への書き込みの道具の欄（生徒別・問題別の採点画面で共通）
import { TEXT_SIZES } from '../core/annotations'
import type { Tool } from './AnnotationLayer'
import type { NoteTools } from './useNoteTools'
import { usableStamps } from '../core/stamps'
import { changeScope, SCOPE_LABELS, type CommentScope } from '../core/annotations'
import { setStamps } from './stampStore'

const SIZE_LABELS: [keyof typeof TEXT_SIZES, string][] = [['small', '小'], ['medium', '中'], ['large', '大']]

/** 道具の欄 */
export default function NoteToolbar({ t, hintText, hintWave, qno = null }: { t: NoteTools; hintText: string; hintWave: string; qno?: number | null }) {
  const size = t.selectedNote?.kind === 'text' ? t.selectedNote.size : t.newSize
  const list = usableStamps(t.stamps, t.testKey, qno)
  const cur = t.pendingStamp ? t.stamps.find(x => x.id === t.pendingStamp!.id) ?? null : null
  return (
    <div className="notebar">
      <span className="nb-label">答案への書き込み</span>
      {([['select', '選択', 'V'], ['text', 'コメント', 'C'], ['wave', '波線', 'W'], ['strike', '二重線', 'T'], ['arrow', '矢印', 'R'], ['pen', '手書き', 'P'], ['cross', '✕', 'B']] as [Tool, string, string][]).map(([tool, label, key]) => (
        <button key={tool} className={t.tool === tool ? 'active' : ''} title={`キー：${key}`}
          onClick={e => { t.chooseTool(tool); e.currentTarget.blur() }}>{label}</button>
      ))}
      <span className="nb-label">文字</span>
      {SIZE_LABELS.map(([k, label]) => (
        <button key={k} className={size === TEXT_SIZES[k] ? 'active' : ''} onClick={e => { t.applySize(TEXT_SIZES[k]); e.currentTarget.blur() }}>{label}</button>
      ))}
      <button title="小さく" onClick={e => { t.applySize(size - 1); e.currentTarget.blur() }}>A−</button>
      <button title="大きく" onClick={e => { t.applySize(size + 1); e.currentTarget.blur() }}>A＋</button>
      <span className="nb-size">{size}pt</span>
      <button disabled={!t.selectedNote} onClick={e => { t.deleteSelected(); e.currentTarget.blur() }}>消す（Delete）</button>
      {/* スタンプ：選んだ書き込みをまとめて登録し、ほかの答案に置く */}
      <span className="nb-label">スタンプ</span>
      <button disabled={!t.selectedCount} title="選んでいる書き込み（Shift を押しながらクリックで、いくつも選べます）を、まとめてスタンプとして登録します"
        onClick={e => { t.makeStamp(qno); e.currentTarget.blur() }}>スタンプにする{t.selectedCount > 1 ? `（${t.selectedCount}つ）` : ''}</button>
      <select className={t.tool === 'stamp' ? 'active' : ''} value={cur?.id ?? ''} title="選ぶと、答案をクリックした所に置けます"
        onChange={e => { t.pickStamp(list.find(x => x.id === e.target.value) ?? null); e.target.blur() }}>
        <option value="">{list.length ? `スタンプを選ぶ（${list.length}）` : 'スタンプはまだありません'}</option>
        {list.map(x => <option key={x.id} value={x.id}>{x.name}（{x.notes.length}つ）</option>)}
      </select>
      {cur && (
        <>
          <select value={cur.scope} title="このスタンプを使える範囲" onChange={e => {
            const c = changeScope({ id: cur.id, text: '', uses: cur.uses, scope: cur.scope, testKey: cur.testKey, qno: cur.qno }, e.target.value as CommentScope, t.testKey, qno)
            setStamps(t.stamps.map(x => (x.id === cur.id ? { ...x, scope: c.scope, testKey: c.testKey, qno: c.qno } : x)))
            e.target.blur()
          }}>
            {(Object.keys(SCOPE_LABELS) as CommentScope[]).map(k => <option key={k} value={k}>{SCOPE_LABELS[k]}</option>)}
          </select>
          <button title="このスタンプを一覧から消します（置いた書き込みは消えません）" onClick={e => {
            e.currentTarget.blur()
            if (!confirm(`スタンプ「${cur.name}」を一覧から消しますか？（答案に置いた書き込みは消えません）`)) return
            setStamps(t.stamps.filter(x => x.id !== cur.id))
            t.pickStamp(null)
          }}>スタンプを消す</button>
        </>
      )}
      <span className="nb-hint">
        {t.tool === 'text' ? (t.pendingText ? `「${t.pendingText.slice(0, 12)}」を置く位置をクリック（Escでやめる）` : hintText)
          : t.tool === 'wave' ? hintWave
            : t.tool === 'strike' ? hintWave.replace('波線', '二重線')
            : t.tool === 'arrow' ? '矢印の根元から先までドラッグ（離した所が矢印の先になります）'
            : t.tool === 'pen' ? 'ドラッグしたとおりに線を描きます（間違えたら Ctrl+Z）'
            : t.tool === 'stamp' ? 'スタンプを置く答案をクリック（登録したときと同じ位置に置きます。Shift を押すと、クリックした所に置きます）。終わったら「選択」に戻す'
            : t.tool === 'cross' ? '✕を付けたい所をクリック（文字の大きさは「小・中・大」で変えられます）'
            : 'クリックで選ぶ（Shift を押すと、いくつも選べる）・ドラッグで動かす・ダブルクリックで文を直す'}
      </span>
    </div>
  )
}
