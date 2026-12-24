// 生徒別の採点画面。1人の答案全体を見ながら、問題を順に採点する（遅れて受けた生徒など）
// F=〇、D=✕、数字=部分点で次の問題へ。←→（↑↓）で問題を移動、Enter で次の生徒、Shift+Enter で前の生徒
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from 'react'
import { testKeyOf, type LibraryComment } from '../core/annotations'
import { getMark, markFromScore, markLabel, scoreOf, type HistoryEntry, type Mark } from '../core/grading'
import { studentLabel, type Action, type Project } from '../state/project'
import { imageKey, imageUrl } from '../store/images'
import AnnotationLayer from './AnnotationLayer'
import CommentLibraryPanel from './CommentLibraryPanel'
import RecropBanner from './RecropBanner'
import NoteToolbar from './NoteToolbar'
import { useNoteTools } from './useNoteTools'
import NameMasks from './NameMasks'
import { cropRegion, keyCropStyle, sortByStudent } from './shared'
import { isReadable, useSymbolReader } from './useSymbolReader'
import { judgeMultiReading } from './useTermJudge'
import { ExplainNote } from './AiNotes'
import RubricBar from './RubricBar'
import { commentNote, judgeExplain } from '../core/explain'
import { isMulti } from '../core/multi'
import { judgeTerm, trustExactMid, type TermJudgement } from '../core/term'
import { readingKey } from '../state/project'

interface Props {
  project: Project
  undoStack: HistoryEntry[]
  redoStack: HistoryEntry[]
  dispatch: Dispatch<Action>
  /** 表示する答案（null のときは、未採点の残っている答案を自動で選ぶ） */
  sheetId: string | null
  onSheetChange: (sheetId: string) => void
  /** コメント集（テストをまたいで使う） */
  library: LibraryComment[]
  onLibraryChange: (lib: LibraryComment[]) => void
  /** Gemini の AI 読み取りを使う（初期設定で有効にした人だけ） */
  aiEnabled: boolean
  /** この問題から開く（問題別の画面の「答案全体を見る」から開いたとき） */
  startQNo?: number | null
  /** 採点基準を直す画面へ */
  onEditRubric?: (qno: number) => void
  /** 実名を隠す（答案に写った組・番・氏名の欄を白く覆う） */
  hideNames?: boolean
}

const ZOOMS = [1, 1.5, 2]

export default function StudentGradingScreen({ project, undoStack, redoStack, dispatch, sheetId, onSheetChange, library, onLibraryChange, aiEnabled, startQNo, onEditRubric, hideNames }: Props) {
  const { template, sheets, students, marks } = project
  const questions = useMemo(() => template?.questions ?? [], [template])
  const studentById = useMemo(() => new Map(students.map(s => [s.id, s])), [students])
  const ordered = useMemo(() => sortByStudent(sheets, studentById), [sheets, studentById])
  const [qIndex, setQIndex] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)
  const digitBuf = useRef<{ text: string; timer?: number }>({ text: '' })
  const pageRef = useRef<HTMLDivElement>(null)
  const ungradedCount = useCallback((id: string) => questions.filter(q => !getMark(marks, id, q.no)).length, [questions, marks])
  // 指定がなければ、追加で読み込んだ答案 → 未採点の残っている答案 → 先頭 の順で選ぶ
  const current = useMemo(() => {
    if (sheetId && sheets.some(s => s.id === sheetId)) return sheetId
    return (ordered.find(s => s.late && ungradedCount(s.id) > 0) ?? ordered.find(s => ungradedCount(s.id) > 0) ?? ordered[0])?.id ?? null
  }, [sheetId, sheets, ordered, ungradedCount])
  const sheet = sheets.find(s => s.id === current)
  const q = questions[qIndex]
  const testKey = useMemo(() => (template ? testKeyOf(template) : ''), [template])
  const labelOf = useCallback((id: string) => studentLabel(studentById.get(sheets.find(s => s.id === id)?.studentId ?? '')), [studentById, sheets])
  const nt = useNoteTools({ project, dispatch, library, onLibraryChange, testKey, labelOf })
  const notes = current ? nt.notesOf(current) : []

  // この答案の、問題ごとの読み取り・評価から作った採点の候補（記号は端末の1文字AI、用語・順不同の記号は Gemini の読み取り、説明は評価）
  const reader = useSymbolReader(project, { ai: aiEnabled })
  const { readQuestion } = reader
  const judges = useMemo(() => {
    const out = new Map<number, { judge: TermJudgement; label: string; ai: boolean }>()
    if (!current) return out
    for (const x of questions) {
      const key = readingKey(current, x.no)
      if (isReadable(x)) {
        const r = readQuestion(x).get(current)
        if (r) out.set(x.no, { judge: { suggest: r.label === x.answer ? 'correct' : 'wrong', level: r.level, text: r.label }, label: r.label || '無答', ai: false })
        continue
      }
      if (!aiEnabled) continue
      const e = x.kind === 'explain' ? project.aiEvals?.[key] : undefined
      if (e) { const j = judgeExplain(x, e); out.set(x.no, { judge: j, label: j.text, ai: true }); continue }
      const r = project.aiReadings?.[key]
      if (!r || x.kind === 'manual') continue
      if (isMulti(x)) { const j = judgeMultiReading(x, r); out.set(x.no, { judge: j, label: j.text || '無答', ai: true }) }
      else if (x.kind === 'term') out.set(x.no, { judge: trustExactMid(judgeTerm(x, r), x), label: r.text || '無答', ai: true })
    }
    return out
  }, [current, questions, readQuestion, aiEnabled, project.aiEvals, project.aiReadings])
  /** 候補どおりの採点 */
  const markOfJudge = (j: TermJudgement): Mark => (j.partial !== undefined ? { result: 'partial', score: j.partial } : { result: j.suggest })
  /** 候補と採点が食い違っている */
  const disagree = (j: TermJudgement, m: Mark | undefined) => !!m && (j.partial !== undefined ? m.result !== 'partial' || m.score !== j.partial : (j.suggest === 'correct') !== (m.result === 'correct'))

  const showToast = useCallback((text: string) => setToast({ text, id: Date.now() }), [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2500)
    return () => clearTimeout(t)
  }, [toast])

  // 答案を切り替えたら、最初の未採点の問題へ（問題別の画面から開いたときは、その問題へ。最初の1回だけ）
  // （開発版では画面を作るときの処理が2回動くので、同じ答案のままなら何もしない）
  const prevCurrent = useRef<string | null>(null)
  useEffect(() => {
    if (!current || prevCurrent.current === current) return
    const first = prevCurrent.current === null
    prevCurrent.current = current
    const start = first && startQNo != null ? questions.findIndex(x => x.no === startQNo) : -1
    if (start >= 0) { setQIndex(start); return }
    const i = questions.findIndex(x => !getMark(marks, current, x.no))
    setQIndex(i >= 0 ? i : 0)
    // 答案を切り替えたときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])

  // 今の問題の枠が見えるようにスクロール
  useEffect(() => {
    pageRef.current?.querySelector('.qbox.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [qIndex, current, zoom])

  const goSheet = useCallback((delta: number) => {
    const i = ordered.findIndex(s => s.id === current)
    const next = ordered[i + delta]
    if (next) onSheetChange(next.id)
    else showToast(delta > 0 ? '最後の答案です' : '最初の答案です')
  }, [ordered, current, onSheetChange, showToast])

  const grade = useCallback((mark: Mark) => {
    if (!q || !current) return
    const st = studentById.get(sheet?.studentId ?? '')
    dispatch({
      type: 'grade',
      entry: {
        description: `${studentLabel(st)}：問${q.no} ${markLabel(mark)}`,
        changes: [{ sheetId: current, qno: q.no, before: getMark(marks, current, q.no), after: mark }],
      },
    })
    if (qIndex + 1 < questions.length) setQIndex(qIndex + 1)
    else showToast('最後の問題です。Enter で次の生徒へ')
  }, [q, current, sheet, studentById, marks, dispatch, qIndex, questions.length, showToast])

  /** 置いた位置にいちばん近い解答欄の問題（コメント集の「同じ問題」に使う） */
  const questionAt = useCallback((x: number, y: number) => {
    let best = q?.no ?? null, bestD = Infinity
    for (const x0 of questions) {
      const r = x0.answerRect
      const d = Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h))
      if (d < bestD) { bestD = d; best = x0.no }
    }
    return best
  }, [questions, q])

  const onNewText = useCallback((text: string, x: number, y: number, fromLibrary: boolean) => {
    // 新しく書いたコメントは、置いた位置の問題のものとしてコメント集に入れ、その問題に切り替える
    const qno = fromLibrary ? q?.no ?? null : questionAt(x, y)
    const qi = questions.findIndex(x0 => x0.no === qno)
    if (qi >= 0 && !fromLibrary) setQIndex(qi)
    nt.recordText(text, qno, fromLibrary)
  }, [questionAt, q, questions, nt])

  // 答案を替えたら、選んでいる書き込みは外す
  const { setSelected } = nt
  useEffect(() => { setSelected(null) }, [current, setSelected])

  const commitDigits = useCallback(() => {
    const buf = digitBuf.current
    clearTimeout(buf.timer)
    const text = buf.text
    buf.text = ''
    if (!q || !text) return
    const score = Number(text)
    if (score > q.points) { showToast(`配点（${q.points}点）より大きい点数は入力できません`); return }
    grade(markFromScore(score, q.points))
  }, [q, grade, showToast])

  const undoOrRedo = useCallback((kind: 'undo' | 'redo') => {
    const entry = (kind === 'undo' ? undoStack : redoStack).at(-1)
    if (!entry) { showToast(kind === 'undo' ? '取り消せる操作はありません' : 'やり直せる操作はありません'); return }
    dispatch({ type: kind })
    showToast(`${kind === 'undo' ? '取り消し' : 'やり直し'}：${entry.description}`)
    const ch = entry.changes[0]
    const sheetId = ch?.sheetId ?? entry.notes?.sheetId
    if (sheetId && sheetId !== current) onSheetChange(sheetId)
    if (ch) setTimeout(() => setQIndex(Math.max(0, questions.findIndex(x => x.no === ch.qno))), 0)
  }, [undoStack, redoStack, dispatch, showToast, current, onSheetChange, questions])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('input, select, textarea')) return
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && e.code === 'KeyZ' && !e.shiftKey) { e.preventDefault(); undoOrRedo('undo'); return }
      if (ctrl && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) { e.preventDefault(); undoOrRedo('redo'); return }
      if (ctrl || e.altKey) return
      const digit = /^(Digit|Numpad)(\d)$/.exec(e.code)?.[2]
      if (digit !== undefined && q) {
        e.preventDefault()
        const buf = digitBuf.current
        buf.text += digit
        clearTimeout(buf.timer)
        if (q.points < 10 || Number(buf.text) * 10 > q.points) commitDigits()
        else buf.timer = window.setTimeout(commitDigits, 800)
        return
      }
      switch (e.code) {
        case 'KeyF': e.preventDefault(); grade({ result: 'correct' }); break
        case 'KeyD': e.preventDefault(); grade({ result: 'wrong' }); break
        case 'KeyS': e.preventDefault(); grade({ result: 'wrong', blank: true }); break
        case 'KeyA': {
          // AI の候補どおりに採点して次の問題へ
          e.preventDefault()
          const j = q && judges.get(q.no)?.judge
          if (j) grade(markOfJudge(j))
          else showToast('この問題には、読み取りの候補がありません')
          break
        }
        case 'ArrowRight': case 'ArrowDown': e.preventDefault(); setQIndex(i => Math.min(questions.length - 1, i + 1)); break
        case 'ArrowLeft': case 'ArrowUp': e.preventDefault(); setQIndex(i => Math.max(0, i - 1)); break
        case 'Enter': case 'NumpadEnter': e.preventDefault(); goSheet(e.shiftKey ? -1 : 1); break
        case 'KeyV': nt.chooseTool('select'); break
        case 'KeyC': nt.chooseTool('text'); break
        case 'KeyW': nt.chooseTool('wave'); break
        case 'KeyT': nt.chooseTool('strike'); break
        case 'KeyR': nt.chooseTool('arrow'); break
        case 'KeyP': nt.chooseTool('pen'); break
        case 'KeyB': nt.chooseTool('cross'); break
        case 'Delete': case 'Backspace': if (nt.selected) { e.preventDefault(); nt.deleteSelected() } break
        case 'Escape': nt.chooseTool('select'); nt.setSelected(null); break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // markOfJudge は毎回作り直すが、中身は変わらない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, grade, commitDigits, undoOrRedo, goSheet, questions.length, nt, judges, showToast])

  if (!template || !q) return <p className="hint">先に「正答例」を読み込んでください。</p>
  if (!sheet || !current) return <p className="hint">先に「答案読み込み」でスキャンPDFを読み込んでください。</p>

  const scores = questions.map(x => scoreOf(getMark(marks, current, x.no), x.points))
  const total = scores.reduce<number>((s, v) => s + (v ?? 0), 0)
  const max = questions.reduce((s, x) => s + x.points, 0)
  const left = scores.filter(v => v === null).length
  const mark = getMark(marks, current, q.no)
  const resText = (m?: Mark) => (!m ? '' : m.result === 'correct' ? '〇' : m.result === 'wrong' ? '✕' : `△${m.score}`)

  return (
    <div className="grading">
      <RecropBanner project={project} dispatch={dispatch} />
      <div className="qbar">
        <button onClick={e => { goSheet(-1); e.currentTarget.blur() }} title="Shift+Enter">◀ 前の生徒</button>
        <select value={current} onChange={e => { onSheetChange(e.target.value); e.target.blur() }}>
          {ordered.map(s => (
            <option key={s.id} value={s.id}>
              {studentLabel(studentById.get(s.studentId ?? ''))}{s.late ? '（追加）' : ''}{ungradedCount(s.id) ? `　未採点 ${ungradedCount(s.id)}` : '　✓'}
            </option>
          ))}
        </select>
        <button onClick={e => { goSheet(1); e.currentTarget.blur() }} title="Enter">次の生徒 ▶</button>
        <span className="qinfo"><b>問{q.no}</b>　<b>正答：</b>{q.answer || '（図・記述）'}　<b>配点：</b>{q.points}点</span>
        <label className="sortmode">表示
          <select value={zoom} onChange={e => { setZoom(Number(e.target.value)); e.target.blur() }}>
            {ZOOMS.map(z => <option key={z} value={z}>{z === 1 ? '幅に合わせる' : `${z}倍`}</option>)}
          </select>
        </label>
        <span className="progress">得点 {total} / {max}{left ? `（未採点 ${left}）` : ''}</span>
      </div>
      <div className="keys">
        {toast && <div className="toast" key={toast.id}>{toast.text}</div>}
        <kbd>F</kbd>〇　<kbd>D</kbd>✕　<kbd>S</kbd>無答　<kbd>数字</kbd>部分点（入力すると次の問題へ）　<kbd>←</kbd><kbd>→</kbd>問題を移動
        枠や右の一覧をクリックで問題を選ぶ　<kbd>A</kbd>読み取りの候補どおりに採点　<kbd>Enter</kbd>次の生徒　<kbd>Shift</kbd>+<kbd>Enter</kbd>前の生徒　<kbd>Ctrl</kbd>+<kbd>Z</kbd>/<kbd>Y</kbd>取り消し/やり直し
      </div>

      <NoteToolbar t={nt} hintText="置きたい位置をクリックして入力（Enterで確定）" hintWave="波線を引きたい区間をドラッグ" />

      <div className="student-view">
        <div className="pagewrap" ref={pageRef}>
          <div className="pageinner" style={{ width: `${zoom * 100}%` }}>
            <img src={imageUrl(imageKey.page(current))} alt="" draggable={false} />
            {hideNames && <NameMasks t={template} region={{ x: 0, y: 0, w: template.pageWidth, h: template.pageHeight }} />}
            <svg viewBox={`0 0 ${template.pageWidth} ${template.pageHeight}`}>
              {questions.map((x, i) => {
                const m = getMark(marks, current, x.no)
                const r = x.answerRect
                return (
                  <g key={x.no} className={`qbox ${m?.result ?? 'none'} ${i === qIndex ? 'current' : ''}`} onClick={() => setQIndex(i)}>
                    <rect x={r.x} y={r.y} width={r.w} height={r.h} />
                    <text x={r.x + r.w - 2} y={r.y + 9} textAnchor="end">{resText(m)}</text>
                  </g>
                )
              })}
            </svg>
            <AnnotationLayer region={{ x: 0, y: 0, w: template.pageWidth, h: template.pageHeight }} notes={notes} tool={nt.tool}
              newSize={nt.newSize} selectedId={nt.selected?.sheetId === current ? nt.selected.id : null}
              onSelect={id => nt.setSelected(id ? { sheetId: current, id } : null)} pendingText={nt.pendingText}
              onCommit={(after, d) => nt.commit(current, after, d)} extraSelected={nt.selectedIdsOf(current)} onToggleSelect={nid => nt.toggleSelect(current, nid)} stamp={nt.pendingStamp} onStamped={nt.stampUsed} onNewText={onNewText} />
          </div>
        </div>

        <aside className="qside">
          <div className="answer key">
            <div className="who">正答例　問{q.no}　{q.answer && <b>{q.answer}</b>}</div>
            <div className="img" style={keyCropStyle(template, q)} />
            {aiEnabled && q.kind === 'explain' && <RubricBar q={q} onEdit={onEditRubric} />}
          </div>
          <div className={`answer ${mark?.result ?? 'none'}`}>
            <div className="who">{mark && <span className="res">{resText(mark).replace('△', '△ ')}{mark.result === 'partial' ? '点' : ''}</span>}この生徒の答え</div>
            <div className="img"><img src={imageUrl(imageKey.answer(current, q.no))} alt="" draggable={false} />{hideNames && <NameMasks t={template} region={cropRegion(template, q.answerRect)} />}</div>
            {(() => {
              const jj = judges.get(q.no)
              if (!jj) return null
              const j = jj.judge
              const lv = { high: '高', mid: '中', low: '低' }[j.level]
              const cand = j.suggest === 'correct' ? '〇' : j.partial !== undefined ? `△${j.partial}点` : '✕'
              return (
                <div className={`ailine lv-${j.level}${disagree(j, mark) ? ' warn' : ''}`}>
                  {jj.ai ? 'AI' : '読'}：<b>{jj.label}</b>（自信 {lv}・候補 {cand}）{disagree(j, mark) && ' ⚠ 採点と違います'}
                  {j.note && q.kind !== 'explain' && <small>　{j.note}</small>}
                  {!mark && <span className="hint-inline">　<kbd>A</kbd> でこの候補どおりに採点</span>}
                </div>
              )
            })()}
            {aiEnabled && q.kind === 'explain' && (project.aiReadings?.[readingKey(current, q.no)] || project.aiEvals?.[readingKey(current, q.no)]) && (
              <ExplainNote q={q} text={project.aiReadings?.[readingKey(current, q.no)]?.text ?? ''} evaluation={project.aiEvals?.[readingKey(current, q.no)]}
                written={notes.some(n => n.kind === 'text' && n.text === project.aiEvals?.[readingKey(current, q.no)]?.comment)}
                onComment={comment => { nt.commit(current, [...notes, commentNote(q, comment)], 'コメント案を書き込む'); showToast('コメント案を答案に書き込みました（Ctrl+Z で取り消し）') }} />
            )}
          </div>
          <CommentLibraryPanel library={library} onChange={onLibraryChange} testKey={testKey} qno={q.no}
            pendingText={nt.pendingText}
            onPick={t => { nt.pick(t); if (t) showToast('答案の、コメントを置きたい位置をクリックしてください') }} />
          <table className="qtable">
            <tbody>
              {questions.map((x, i) => {
                const m = getMark(marks, current, x.no)
                return (
                  <tr key={x.no} className={`${m?.result ?? 'none'} ${i === qIndex ? 'current' : ''}`} onClick={() => setQIndex(i)}>
                    <td className="no">問{x.no}</td>
                    <td className="ans">{x.answer}</td>
                    <td className={`ai${judges.get(x.no) ? ` lv-${judges.get(x.no)!.judge.level}` : ''}${judges.get(x.no) && disagree(judges.get(x.no)!.judge, m) ? ' warn' : ''}`}
                      title={judges.get(x.no) ? `読み取り：${judges.get(x.no)!.label}` : ''}>
                      {judges.get(x.no) ? <>{disagree(judges.get(x.no)!.judge, m) ? '⚠' : ''}{judges.get(x.no)!.label}</> : ''}
                    </td>
                    <td className="res">{resText(m) || '—'}</td>
                    <td className="pts">{scores[i] ?? ''}/{x.points}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </aside>
      </div>
    </div>
  )
}
