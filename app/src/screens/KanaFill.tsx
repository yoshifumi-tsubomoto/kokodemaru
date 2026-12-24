// 「読みをまとめて入れる」：用語の問題の正答の読み（ひらがな）を AI に書いてもらい、表の「読み」の欄にまとめて入れる。
// AI に渡すのは正答の言葉だけ（生徒の答案は渡さない）。Claude API なら自動で、Gemini ならコピーして貼る
import { useState, type Dispatch } from 'react'
import { buildKanaPrompt, kanaTargets, parseKanaList } from '../core/kana'
import type { ClaudeModel } from '../core/claudeRead'
import type { Question } from '../core/types'
import type { Action } from '../state/project'
import { askText, checkBudget, errorText, loadClaudeKey, makeClient } from './claudeClient'

export default function KanaFill({ questions, dispatch, method, claudeModel, claudeLimitYen }: {
  questions: Question[]
  dispatch: Dispatch<Action>
  method: 'gemini' | 'claude'
  claudeModel: ClaudeModel
  claudeLimitYen: number
}) {
  const targets = kanaTargets(questions)
  const [open, setOpen] = useState(false)
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const claude = method === 'claude' && !!loadClaudeKey()

  /** 返事を表に入れる（すでに読みのある問題は上書きしない） */
  function apply(text: string) {
    const list = parseKanaList(text, targets.map(q => q.no))
    for (const [no, kana] of list) {
      const q = targets.find(x => x.no === no)
      if (q) dispatch({ type: 'updateQuestion', no, patch: { term: { alts: [], ...q.term, kana } } })
    }
    const missed = targets.length - list.size
    setMsg(list.size
      ? `${list.size}問に読みを入れました。下の表の「読み」の欄で確かめてください。漢字で書けることを問う問題は、読みを消すと漢字だけが〇になります。${missed ? `（${missed}問は読めなかったので入れていません）` : ''}`
      : '読みを見つけられませんでした。返事が「番号 読み」の形になっているか確かめてください')
    if (list.size) { setPaste(''); setOpen(false) }
  }

  async function askClaude() {
    setBusy(true)
    setMsg('Claude に読みを頼んでいます…')
    try {
      checkBudget(claudeLimitYen)
      const { text } = await askText(makeClient(loadClaudeKey()), claudeModel, buildKanaPrompt(targets))
      apply(text)
    } catch (e) {
      setMsg(`読みを入れられませんでした：${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  async function copyPrompt() {
    try { await navigator.clipboard.writeText(buildKanaPrompt(targets)); setMsg('頼む文をコピーしました。Gemini に貼って送り、返ってきた一覧を下に貼ってください') }
    catch { setMsg('コピーできませんでした。下の頼む文を選んでコピーしてください') }
  }

  if (!targets.length) return null
  return (
    <div className="kanafill">
      <div className="row">
        <b>読みをまとめて入れる</b>
        <span className="hint-inline">用語の問題のうち、読みがまだ空の{targets.length}問に、正答の読み（ひらがな）を AI に書いてもらって入れます。ひらがな・カタカナで書いた答えも〇候補になります。AI に送るのは正答の言葉だけです（答案は送りません）。</span>
        {claude
          ? <button disabled={busy} onClick={askClaude}>{busy ? '頼んでいます…' : `Claude で${targets.length}問の読みを入れる`}</button>
          : <button onClick={() => setOpen(o => !o)}>{open ? '閉じる' : 'Gemini で入れる'}</button>}
      </div>
      {!claude && open && (
        <div className="kanafill-steps">
          <ol>
            <li><button onClick={copyPrompt}>頼む文をコピー</button> して、学校のアカウントの Gemini に貼って送ります</li>
            <li>返ってきた「番号 読み」の一覧をコピーして、下に貼り、「読みを入れる」を押します</li>
          </ol>
          <details><summary>頼む文を見る</summary><pre className="kanafill-prompt">{buildKanaPrompt(targets)}</pre></details>
          <textarea rows={5} value={paste} onChange={e => setPaste(e.target.value)} placeholder={'例：\n12 しょうかこうそ\n21 はいほう'} />
          <div className="row"><button className="primary" disabled={!paste.trim()} onClick={() => apply(paste)}>読みを入れる</button></div>
        </div>
      )}
      {msg && <p className="packmsg">{msg}</p>}
    </div>
  )
}
