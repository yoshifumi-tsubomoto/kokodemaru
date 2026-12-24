// 答案への書き込み（コメント・波線）の道具。生徒別・問題別の採点画面で共通に使う
import { useCallback, useState, type Dispatch } from 'react'
import { addToLibrary, LINE_LABELS, MAX_TEXT, MIN_TEXT, TEXT_SIZES, usableComments, type Annotation, type LibraryComment } from '../core/annotations'
import type { Action, Project } from '../state/project'
import type { Tool } from './AnnotationLayer'
import { defaultStampName, type Stamp } from '../core/stamps'
import { setStamps, stampId, useStamps } from './stampStore'

const libId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

interface Options {
  project: Project
  dispatch: Dispatch<Action>
  library: LibraryComment[]
  onLibraryChange: (lib: LibraryComment[]) => void
  testKey: string
  /** 取り消しの説明に入れる生徒の名前 */
  labelOf: (sheetId: string) => string
}

export function useNoteTools({ project, dispatch, library, onLibraryChange, testKey, labelOf }: Options) {
  const [tool, setTool] = useState<Tool>('select')
  const [newSize, setNewSize] = useState<number>(TEXT_SIZES.medium)
  /** 選んでいる書き込み（どの答案の、どれか） */
  const [selected, setSelected] = useState<{ sheetId: string; id: string } | null>(null)
  const [pendingText, setPendingText] = useState<string | null>(null)
  /** Shift を押しながらクリックして足した書き込み（同じ答案の中だけ。selected と合わせて「選んでいる書き込み」） */
  const [multi, setMulti] = useState<{ sheetId: string; ids: string[] } | null>(null)
  /** 次にクリックした答案に置くスタンプ */
  const [pendingStamp, setPendingStamp] = useState<Stamp | null>(null)
  const stamps = useStamps()

  const notesOf = useCallback((sheetId: string): Annotation[] => project.annotations?.[sheetId] ?? [], [project.annotations])

  /** 書き込みを変える（取り消しできるように記録する） */
  const commit = useCallback((sheetId: string, after: Annotation[], description: string) => {
    dispatch({ type: 'grade', entry: { description: `${labelOf(sheetId)}：${description}`, changes: [], notes: { sheetId, before: notesOf(sheetId), after } } })
  }, [dispatch, labelOf, notesOf])

  const selectedNote = selected ? notesOf(selected.sheetId).find(n => n.id === selected.id) : undefined

  /** コメントを置いたとき：新しく書いた文はコメント集へ（同じテスト・同じ問題）、選んで置いた文は使った回数を数える */
  const recordText = useCallback((text: string, qno: number | null, fromLibrary: boolean) => {
    if (fromLibrary) {
      const used = usableComments(library, testKey, qno).find(c => c.text === text)
      if (used) onLibraryChange(library.map(c => (c.id === used.id ? { ...c, uses: c.uses + 1 } : c)))
    } else {
      onLibraryChange(addToLibrary(library, text, 'question', testKey, qno, libId))
    }
  }, [library, testKey, onLibraryChange])

  /** 文字の大きさ：選んでいるコメントがあればそれを、なければこれから書くコメントの大きさを変える */
  const applySize = useCallback((size: number) => {
    const sz = Math.max(MIN_TEXT, Math.min(MAX_TEXT, size))
    setNewSize(sz)
    if (selected && selectedNote?.kind === 'text' && selectedNote.size !== sz) {
      commit(selected.sheetId, notesOf(selected.sheetId).map(n => (n.id === selected.id ? { ...n, size: sz } : n)), '文字の大きさを変える')
    }
  }, [selected, selectedNote, commit, notesOf])

  /** 1つだけ選ぶ（Shift で足した分は外す） */
  const selectOne = useCallback((v: { sheetId: string; id: string } | null) => { setSelected(v); setMulti(null) }, [])

  /** その答案で選んでいる書き込みの id（1つ目と、Shift で足した分） */
  const selectedIdsOf = useCallback((sheetId: string): string[] => {
    const ids = multi?.sheetId === sheetId ? [...multi.ids] : []
    if (selected?.sheetId === sheetId && !ids.includes(selected.id)) ids.unshift(selected.id)
    return ids
  }, [multi, selected])

  /** Shift を押しながらクリック：選んでいる書き込みに足す・外す（ほかの答案の書き込みを選んでいたら、選び直す） */
  const toggleSelect = useCallback((sheetId: string, id: string) => {
    const now = selectedIdsOf(sheetId)
    const next = now.includes(id) ? now.filter(x => x !== id) : [...now, id]
    setMulti({ sheetId, ids: next })
    setSelected(next.length ? { sheetId, id: next[next.length - 1] } : null)
  }, [selectedIdsOf])

  /** 選んでいる書き込み */
  function selectedNotes(): Annotation[] {
    if (!selected) return []
    const ids = new Set(selectedIdsOf(selected.sheetId))
    return notesOf(selected.sheetId).filter(n => ids.has(n.id))
  }

  const deleteSelected = useCallback(() => {
    if (!selected || !selectedNote) return false
    const ids = new Set(selectedIdsOf(selected.sheetId))
    const what = ids.size > 1 ? `書き込みを${ids.size}つ消す` : selectedNote.kind === 'text' ? 'コメントを消す' : `${LINE_LABELS[selectedNote.kind]}を消す`
    commit(selected.sheetId, notesOf(selected.sheetId).filter(n => !ids.has(n.id)), what)
    selectOne(null)
    return true
  }, [selected, selectedNote, commit, notesOf, selectedIdsOf, selectOne])

  /** 選んでいる書き込みをスタンプにする（名前を聞く。はじめは「同じテスト・同じ問題」で使える） */
  const makeStamp = useCallback((qno: number | null) => {
    const notes = selectedNotes()
    if (!notes.length) return null
    const name = window.prompt(`選んでいる書き込み（${notes.length}つ）をスタンプにします。名前を付けてください`, defaultStampName(notes))
    if (name === null) return null
    const stamp: Stamp = {
      id: stampId(), name: name.trim() || defaultStampName(notes), uses: 0,
      notes: notes.map(n => ({ ...n })),
      ...(qno !== null ? { scope: 'question' as const, testKey, qno } : { scope: 'test' as const, testKey }),
    }
    setStamps([...stamps, stamp])
    return stamp
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, multi, stamps, testKey, project.annotations])

  /** スタンプを選ぶ（次にクリックした答案に置く。続けていくつもの答案に置ける） */
  const pickStamp = useCallback((stamp: Stamp | null) => {
    setPendingStamp(stamp)
    if (stamp) { setTool('stamp'); setSelected(null); setMulti(null); setPendingText(null) }
    else setTool('select')
  }, [])

  /** スタンプを置いた（使った回数を数える） */
  const stampUsed = useCallback(() => {
    if (pendingStamp) setStamps(stamps.map(x => (x.id === pendingStamp.id ? { ...x, uses: x.uses + 1 } : x)))
  }, [pendingStamp, stamps])

  const chooseTool = useCallback((t: Tool) => {
    setTool(t)
    if (t !== 'text') setPendingText(null)
    if (t !== 'stamp') setPendingStamp(null)
    if (t !== 'select') { setSelected(null); setMulti(null) }
  }, [])

  /** コメント集から文を選ぶ（次にクリックした位置に置く） */
  const pick = useCallback((text: string | null) => {
    setPendingText(text)
    if (text) { setTool('text'); setSelected(null) }
  }, [])

  return {
    tool, chooseTool, newSize, applySize, selected, setSelected: selectOne, selectedNote, pendingText, pick, notesOf, commit, recordText, deleteSelected,
    selectedIdsOf, toggleSelect, selectedCount: selectedNotes().length, makeStamp, pendingStamp, pickStamp, stampUsed, stamps, testKey,
  }
}

export type NoteTools = ReturnType<typeof useNoteTools>

