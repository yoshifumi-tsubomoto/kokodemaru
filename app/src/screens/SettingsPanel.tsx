// 初期設定のパネル（右上の「⚙ 初期設定」から開く）
import { useState } from 'react'
import type { ConfidentMode, Settings } from '../state/settings'
import { CLAUDE_MODELS, type ClaudeModel } from '../core/claudeRead'
import { errorText, loadClaudeKey, saveClaudeKey, spentYenThisMonth, testConnection } from './claudeClient'

const CONFIDENT_MODES: [ConfidentMode, string, string][] = [
  ['select', 'まとめて選んだ状態で表示する（先生が F／D で確定）',
    '自信ありの〇候補を全員選んだ状態で表示します。違うものをクリックで外して F。外した答案は✕候補に回り、次に自信ありの✕候補が全員選ばれるので、違うものを外して D。✕候補から外した答案は、未採点のまま残ります。'],
  ['auto', '問題を開いたときに自動で採点する',
    '自信ありの答案に〇✕を自動でつけます。先生がつけた採点は変えません。Ctrl+Z で取り消せます。'],
  ['skip', '自動で採点し、確認しない（自信のない答案だけを表示する）',
    '自動で採点した答案は画面に出さず、自信のない答案だけを並べます。全員が自信ありの問題は、そのまま次の問題へ飛ばします。隠した答案は「表示する」で見られます。'],
  ['off', '何もしない',
    '「自動採点」のボタンを押したときだけ採点します。'],
]

export default function SettingsPanel({ settings, onChange, onClose }: {
  settings: Settings
  onChange: (s: Settings) => void
  onClose: () => void
}) {
  const [key, setKey] = useState(loadClaudeKey)
  const [test, setTest] = useState('')
  const chooseMethod = (m: Settings['aiMethod']) => {
    if (m === 'claude' && !confirm('Claude API を使うと、答案の解答欄の切り抜き（名前・組・番のない画像）が Anthropic に送られます。\n学校・教育委員会から、Claude API の利用の許可を得ていますか？')) return
    onChange({ ...settings, aiMethod: m })
  }
  return (
    <div className="settings-backdrop" onClick={onClose}>
      <div className="settings" onClick={e => e.stopPropagation()} role="dialog" aria-label="初期設定">
        <h2>初期設定</h2>
        <label className="setting">
          <input type="checkbox" checked={settings.gemini} onChange={e => onChange({ ...settings, gemini: e.target.checked })} />
          <span>
            <b>AI 読み取り（理科用語・説明問題の自動採点）</b>
            <small>
              学校のアカウントで Gemini が使える人、または Claude API の利用を認められた人向けです。有効にすると「AI読み取り」のタブと、採点画面での読み取りの表示・自動採点が出ます。
              無効にすると、これまでどおりの画面になります（読み取った結果は消えません）。
            </small>
          </span>
        </label>
        {settings.gemini && (
          <fieldset className="setting-group">
            <legend>AI 読み取りの方法</legend>
            <label className="setting">
              <input type="radio" name="aiMethod" checked={settings.aiMethod === 'gemini'} onChange={() => chooseMethod('gemini')} />
              <span><b>Gemini（学校のアカウントのチャットに、手で渡す）</b><small>読み取り用PDFを保存して Gemini に渡し、答えを貼り戻します。学校や自治体が契約している Google のサービスの範囲で使うので、追加の費用はかかりません。
                スキャンした正答例の正答や、スキャンした問題用紙の問題文を、Gemini に書き起こしてもらう指示文もコピーできます。</small></span>
            </label>
            <label className="setting">
              <input type="radio" name="aiMethod" checked={settings.aiMethod === 'claude'} onChange={() => chooseMethod('claude')} />
              <span><b>Claude API（自動で読み取る）</b><small>解答欄を1つずつ（記号問題は自信のない欄だけを1人分まとめて）自動で送って読み取ります。番号と画像の取り違えは起きません。スキャンした正答例の正答も、自動で読めます。APIキーが必要で、使った分の費用がかかります（キーの持ち主に請求されます）。</small></span>
            </label>
            {settings.aiMethod === 'claude' && (
              <div className="claudeset">
                <label>モデル{' '}
                  <select value={settings.claudeModel} onChange={e => onChange({ ...settings, claudeModel: e.target.value as ClaudeModel })}>
                    {CLAUDE_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </label>
                <label>1か月の利用額の上限{' '}
                  <input type="number" className="points" min={0} step={100} value={settings.claudeMonthlyYen}
                    onChange={e => onChange({ ...settings, claudeMonthlyYen: Math.max(0, Number(e.target.value) || 0) })} />
                  円（今月この端末で使った額：約{Math.round(spentYenThisMonth()).toLocaleString('ja-JP')}円。上限に達すると読み取りを止めます。0にすると上限なし）
                </label>
                <label>APIキー{' '}
                  <input type="password" value={key} placeholder="sk-ant-…" autoComplete="off" spellCheck={false}
                    onChange={e => { setKey(e.target.value.trim()); saveClaudeKey(e.target.value.trim()); setTest('') }} />
                </label>
                <div className="row">
                  <button disabled={!key} onClick={async () => {
                    setTest('確かめています…')
                    try { await testConnection(key, settings.claudeModel); setTest('✔ つながりました') } catch (e) { setTest(`✗ ${errorText(e)}`) }
                  }}>接続を確かめる</button>
                  <button disabled={!key} onClick={() => { setKey(''); saveClaudeKey(''); setTest('APIキーを消しました') }}>APIキーを消す</button>
                  {test && <span className="claudetest">{test}</span>}
                </div>
                <small>アプリの上限は、この端末で使った分だけを数えます（1ドル＝150円の目安）。ほかの端末や、同じキーでの別の利用は数えられないので、Anthropic のコンソールでも、キーの組織（ワークスペース）に利用額の上限を設定してください。</small>
                <small>APIキーは、この端末のこのブラウザの中だけに保存されます（採点データのバックアップにも入りません）。共用のパソコンでは使わず、使い終わったら「APIキーを消す」を押してください。</small>
              </div>
            )}
          </fieldset>
        )}
        <fieldset className="setting-group">
          <legend>読み取りの自信が高い答案の扱い（記号問題・AIで読み取った用語の問題）</legend>
          {CONFIDENT_MODES.map(([mode, label, help]) => (
            <label key={mode} className="setting">
              <input type="radio" name="confident" checked={settings.confident === mode} onChange={() => onChange({ ...settings, confident: mode })} />
              <span>
                <b>{label}</b>
                <small>{help}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="setting-group">
          <legend>説明問題の答案の下の表示（問題別の画面）</legend>
          {([
            ['brief', '簡潔', '書けている要素は「✓1 ✗2」の印だけにします。マウスを乗せると、要素の文と根拠の言葉が出ます。'],
            ['full', '詳しく', '要素の文と、根拠の言葉を答案ごとに表示します。'],
          ] as const).map(([v, label, help]) => (
            <label key={v} className="setting">
              <input type="radio" name="explainDetail" checked={settings.explainDetail === v} onChange={() => onChange({ ...settings, explainDetail: v })} />
              <span>
                <b>{label}</b>
                <small>{help}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="setting-group">
          <legend>採点の画面での生徒の名前</legend>
          {([
            [false, '実名を出す', '「2年1組5番 氏名」のように表示します。'],
            [true, '実名を隠す', '「受験者 017」のような仮の名前にし、答案に写った組・番・氏名の欄も白く隠します。だれの答案か分からない状態で採点できます。名簿・答案の読み込み・出力の画面では実名のままです（返却用PDFの見本は隠します）。'],
          ] as const).map(([v, label, help]) => (
            <label key={label} className="setting">
              <input type="radio" name="hideNames" checked={settings.hideNames === v} onChange={() => onChange({ ...settings, hideNames: v })} />
              <span>
                <b>{label}</b>
                <small>{help}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="setting-group">
          <legend>作業時間の時計</legend>
          {([
            [true, '上の段に出す', '「⏱ 採点 12:34／全体 38:10」のように、今の段階と、このテスト全体の作業時間を出します。操作が2分なければ止まり（⏸）、また操作すると動きます。'],
            [false, '隠す', '時計は出しませんが、時間の記録は続けます。「出力」の画面の「作業時間」で見られます。'],
          ] as const).map(([v, label, help]) => (
            <label key={label} className="setting">
              <input type="radio" name="showClock" checked={settings.showClock === v} onChange={() => onChange({ ...settings, showClock: v })} />
              <span>
                <b>{label}</b>
                <small>{help}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="settings-note">この設定は、この端末だけに保存されます。</p>
        <div className="row"><button className="primary" onClick={onClose}>閉じる</button></div>
      </div>
    </div>
  )
}
