// 採点データのバックアップ（自動バックアップ・書き出す・読み込む）の欄。「データと情報管理」のはじめと、「出力」の画面のいちばん下に出す
import { useEffect, useState } from 'react'
import { buildBackup, LAST_BACKUP_KEY, readBackup, restoreBackup } from '../export/backup'
import type { Project } from '../state/project'
import { kvGet, kvSet } from '../store/db'
import { AUTO_INTERVAL_MS, chooseBackupFolder, manualName, saveManualToFolder, grantBackupFolder, latestName, previousName, runBackup, stopAutoBackup, useAutoBackupState } from './autoBackup'

export default function BackupPanel({ project }: { project: Project }) {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<string | null>(null)
  useEffect(() => { kvGet<string>(LAST_BACKUP_KEY).then(v => setLast(v ?? null)).catch(() => {}) }, [])
  const auto = useAutoBackupState()
  const title = project.title ?? ''
  const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

  async function save() {
    setBusy(true)
    try {
      const bytes = await buildBackup(setMsg)
      const d = new Date()
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
      // 自動バックアップのフォルダが使えれば、そこに保存する（名前に「手で書き出し」と日時を入れて、自動バックアップと見分ける）。
      // 使えなければ、ダウンロードフォルダに
      const inFolder = auto.status === 'ok' ? await saveManualToFolder(title, stamp, bytes) : null
      if (!inFolder) {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }))
        a.download = manualName(title, stamp)
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10000)
      }
      const at = d.toISOString()
      await kvSet(LAST_BACKUP_KEY, at)
      setLast(at)
      window.dispatchEvent(new Event('saiten-backup'))
      const mb = (bytes.length / 1024 / 1024).toFixed(1)
      setMsg(inFolder
        ? `自動バックアップのフォルダ（${auto.folder}）に「${inFolder}」を保存しました（${mb} MB）。手で書き出したものは、上書きせずに残ります`
        : `ダウンロードフォルダに「${manualName(title, stamp)}」を書き出しました（${mb} MB）。生徒の答案と名前が入っています。保存してよい場所に置いてください`)
    } catch (e) {
      setMsg(`書き出せませんでした：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function load(file: File) {
    setBusy(true)
    try {
      const c = await readBackup(new Uint8Array(await file.arrayBuffer()))
      const when = new Date(c.savedAt).toLocaleString('ja-JP')
      const now = project.sheets.length ? `今この端末にある「${project.title || 'テスト'}」（答案${project.sheets.length}枚）は、読み込むデータに置きかわります。\n` : ''
      if (!confirm(`「${c.project.title || 'テスト'}」（答案${c.project.sheets.length}枚、${when}に書き出したもの）を読み込みます。\n${now}よろしいですか？（今のデータを残したいときは、先に「書き出す」で保存してください）`)) {
        setMsg('')
        return
      }
      setMsg('読み込んでいます…')
      await restoreBackup(c)
      setMsg('読み込みました。画面を読み込み直します…')
      // アプリが持っている今のデータで上書き保存されないよう、すぐに読み込み直す
      location.reload()
    } catch (e) {
      setMsg(`読み込めませんでした：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="backup">
      <h2>採点データのバックアップ</h2>
      <ul className="hintlist">
        <li>採点データは、<b>この端末のブラウザの中だけ</b>に保存されています。ブラウザのデータが消えると、失われます</li>
        <li>バックアップのファイルには<b>生徒の答案と名前が入っています</b>。学校が認めた場所に置いてください（クラウドと同期しているフォルダなら、そのクラウドにも入ります。USB メモリはなくすおそれがあります）</li>
      </ul>
      <h3 className="subhead">自動バックアップ（おすすめ）</h3>
      {auto.status === 'unsupported' ? (
        <p className="hint">このブラウザでは使えません（Chrome・Edge・Chromebook で使えます）。下の「書き出す」で、こまめに保存してください。</p>
      ) : auto.status === 'none' ? (
        <>
          <ul className="hintlist">
            <li>選んだフォルダに、採点データが変わったら{AUTO_INTERVAL_MS / 60000}分おきに、自動でバックアップを保存します</li>
            <li>テストごとに「最新」と「1つ前」の2つだけを残します</li>
          </ul>
          <div className="row"><button className="primary" onClick={() => chooseBackupFolder(title)}>バックアップのフォルダを選ぶ</button></div>
        </>
      ) : (
        <>
          <ul className="hintlist">
            <li>フォルダ：<b>{auto.folder}</b></li>
            <li>最後の自動バックアップ：{auto.lastAt ? time(auto.lastAt) : 'まだありません'}{auto.status === 'saving' ? '（保存しています…）' : ''}</li>
            <li>ファイル：{latestName(title)}・{previousName(title)}</li>
            <li>採点データが変わったら、{AUTO_INTERVAL_MS / 60000}分おきに保存します</li>
          </ul>
          {auto.status === 'needPermission' && <p className="warn">ブラウザを開き直したり、新しい版に切りかえたりしたので、フォルダを使う許可がもう一度要ります。許可するまで、自動では保存できません。許可の画面に「毎回許可する」にあたる項目（英語の画面では Allow on every visit）が出たら、それを選ぶと、次からは聞かれなくなります。</p>}
          {auto.message && <p className="warn">{auto.message}</p>}
          <div className="row">
            {auto.status === 'needPermission'
              ? <button className="primary" onClick={() => grantBackupFolder(title)}>フォルダの使用を許可する</button>
              : <button disabled={auto.status === 'saving' || !project.template} onClick={() => runBackup(title)}>今すぐ保存</button>}
            <button onClick={() => chooseBackupFolder(title)}>フォルダを変える</button>
            <button onClick={() => { if (confirm('自動バックアップをやめますか？（フォルダに保存したファイルは消えません）')) stopAutoBackup() }}>自動バックアップをやめる</button>
          </div>
        </>
      )}
      <h3 className="subhead">手で書き出す・読み込む</h3>
      <ul className="hintlist">
        <li>「書き出す」で、バックアップを保存します。自動バックアップのフォルダを選んでいればそのフォルダに、選んでいなければダウンロードフォルダに保存します。別の端末で続けるときにも使います</li>
        <li>名前は「ココデマル_手で書き出し_（テスト名）_日時.zip」です。自動バックアップと違い、上書きせずに残ります（要らなくなったら消してください）</li>
        <li>データが消えたときは、「読み込む」で、自動バックアップの「最新」のファイル（または書き出したファイル）を選びます</li>
      </ul>
      <div className="row">
        <button className="primary" disabled={busy || !project.template} onClick={save}>書き出す</button>
        <label className="filepick-inline">
          読み込む <input type="file" accept=".zip,application/zip" disabled={busy}
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) load(f) }} />
        </label>
        <span className="hint-inline">{last ? `前回の書き出し：${new Date(last).toLocaleString('ja-JP')}` : 'まだ書き出していません'}</span>
      </div>
      {msg && <p className="packmsg">{msg}</p>}
    </section>
  )
}
