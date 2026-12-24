// 新しい版のお知らせと、ネットがなくても開けるようになったお知らせ（PWA）。
// 新しい版は裏で読み込んでおき、先生が「切り替える」を押したときだけ切り替える（採点の途中で勝手に変わらないように）。
// 切り替える前は、公開ページの changes.json から「何が変わるか」を、切り替えたあとは、この版が持っている一覧から「何が変わったか」を出す
import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { APP_VERSION } from '../appInfo'
import { changesBetween, compareVersion, type ChangeEntry } from '../core/changes'
import changelog from '../changelog.json'

/** この端末で前に開いた版（更新したあとに、変わったことを1回だけ出すため） */
const SEEN_KEY = 'kokodemaru.seenVersion'
const MAX_VERSIONS = 3

function Changes({ entries }: { entries: ChangeEntry[] }) {
  const shown = entries.slice(0, MAX_VERSIONS)
  return (
    <ul className="update-changes">
      {shown.map(e => (
        <li key={e.version}><b>{e.version}</b>
          <ul>{e.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </li>
      ))}
      {entries.length > shown.length && <li className="more">ほかに {entries.length - shown.length} つの版の変更があります</li>}
    </ul>
  )
}

export default function UpdateBanner({ saved }: { saved: boolean }) {
  const { needRefresh: [needRefresh, setNeedRefresh], offlineReady: [offlineReady, setOfflineReady], updateServiceWorker } = useRegisterSW({
    // 開いたままでも、1時間ごとに新しい版を確かめる
    onRegisteredSW(_url, reg) { if (reg) setInterval(() => { reg.update().catch(() => {}) }, 60 * 60 * 1000) },
  })

  // 新しい版の変わったこと（切り替える前に、公開ページから読む）
  const [coming, setComing] = useState<ChangeEntry[]>([])
  useEffect(() => {
    if (!needRefresh) return
    let cancelled = false
    fetch(`${import.meta.env.BASE_URL}changes.json`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() as Promise<ChangeEntry[]> : []))
      .then(log => {
        if (cancelled || !log.length) return
        const latest = log.map(e => e.version).sort(compareVersion).at(-1)!
        setComing(changesBetween(log, APP_VERSION, latest))
      })
      .catch(() => { /* 読めなくても、切り替えはできる */ })
    return () => { cancelled = true }
  }, [needRefresh])

  // 切り替えたあと：前に開いた版から、この版までの変わったことを1回だけ出す
  const [updated, setUpdated] = useState<ChangeEntry[]>(() => {
    try {
      const seen = localStorage.getItem(SEEN_KEY)
      if (!seen) { localStorage.setItem(SEEN_KEY, APP_VERSION); return [] }
      return compareVersion(APP_VERSION, seen) > 0 ? changesBetween(changelog, seen, APP_VERSION) : []
    } catch { return [] }
  })
  const closeUpdated = () => {
    setUpdated([])
    try { localStorage.setItem(SEEN_KEY, APP_VERSION) } catch { /* 保存できなくても閉じる */ }
  }
  // 前の版に戻したあと、また新しい版を開いたときにも知らせられるよう、出さなかったときも今の版を覚える
  useEffect(() => {
    if (updated.length) return
    try { if (compareVersion(APP_VERSION, localStorage.getItem(SEEN_KEY) ?? '0') > 0) localStorage.setItem(SEEN_KEY, APP_VERSION) } catch { /* なにもしない */ }
  }, [updated])

  if (needRefresh) {
    const next = coming[0]?.version
    return (
      <div className="update-banner">
        <div>
          新しい版{next ? `（${next}）` : ''}があります。切り替えると、画面を読み込み直します（採点データはそのまま残ります）。
          <button className="primary" disabled={!saved} title={saved ? '' : '保存が済むまで、少し待ってください'} onClick={() => updateServiceWorker(true)}>
            {saved ? '切り替える' : '保存中…'}
          </button>
          <button onClick={() => setNeedRefresh(false)}>あとで</button>
        </div>
        {coming.length > 0 && <Changes entries={coming} />}
      </div>
    )
  }
  if (updated.length) {
    return (
      <div className="update-banner ok">
        <div>
          ✔ ココデマルが {APP_VERSION} になりました。変わったこと：
          <button onClick={closeUpdated}>閉じる</button>
        </div>
        <Changes entries={updated} />
        <small>新しい版で困ったときは、「🔒 データと情報管理」の「前の版で開く」で、前の版に戻せます。</small>
      </div>
    )
  }
  if (offlineReady) {
    return (
      <div className="update-banner ok">
        ✔ ネットにつながっていなくても、この端末でアプリを開けるようになりました。
        <button onClick={() => setOfflineReady(false)}>閉じる</button>
      </div>
    )
  }
  return null
}
