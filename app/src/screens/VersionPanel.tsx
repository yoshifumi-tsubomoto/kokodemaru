// 「前の版で開く」：新しい版で困ったとき、公開ページに残してある前の版（v/<版>/）を開く。
// 採点データは、同じ端末のブラウザの中にあるので、前の版でもそのまま使える。念のため、開く前にバックアップを書き出す
import { useEffect, useState } from 'react'
import { APP_VERSION } from '../appInfo'
import { compareVersion } from '../core/changes'
import { buildBackup } from '../export/backup'
import type { Project } from '../state/project'
import { manualName } from './autoBackup'

interface Archived { version: string; date: string }

export default function VersionPanel({ project }: { project: Project }) {
  const [list, setList] = useState<Archived[] | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}versions.json`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() as Promise<Archived[]> : []))
      .then(l => setList(l.filter(v => compareVersion(v.version, APP_VERSION) < 0)))
      .catch(() => setList([]))
  }, [])

  async function open(v: Archived) {
    if (!confirm(`ココデマル ${v.version} を開きます。\n\n・採点データは、そのまま使えます（同じ端末のブラウザの中にあるため）\n・新しい版で増えた機能は、前の版では使えません\n・念のため、今のデータのバックアップを書き出してから開きます\n・新しい版に戻るときは、いつものアドレスを開き直してください\n\n開きますか？`)) return
    try {
      setMsg('バックアップを書き出しています…')
      const bytes = await buildBackup(setMsg)
      const d = new Date()
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }))
      a.download = manualName(project.title || 'テスト', stamp)
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10000)
      setMsg(`ダウンロードフォルダにバックアップを書き出しました。${v.version} を開きます…`)
      setTimeout(() => { location.href = `${import.meta.env.BASE_URL}v/${v.version}/` }, 800)
    } catch (e) {
      setMsg(`バックアップを書き出せなかったので、開くのをやめました：${(e as Error).message}`)
    }
  }

  return (
    <>
      <h3>前の版で開く</h3>
      <p className="hint-inline">新しい版で困ったとき（画面が動かない、結果がおかしいなど）は、前の版で開けます。今は {APP_VERSION} です。</p>
      {list === null ? <p className="hint-inline">前の版を調べています…</p>
        : list.length ? (
          <div className="row">
            {list.map(v => <button key={v.version} onClick={() => open(v)}>{v.version} で開く{v.date ? `（${v.date}）` : ''}</button>)}
          </div>
        ) : <p className="hint-inline">開ける前の版はありません。</p>}
      <p className="settings-note">困ったことは、ホームページの連絡のフォームか GitHub の Issues で知らせてください（生徒の名前・答案の画像は書かないでください）。</p>
      {msg && <p className="packmsg">{msg}</p>}
    </>
  )
}
