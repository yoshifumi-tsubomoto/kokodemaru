// 「データと情報管理」：採点データの保存場所・保存の状態・バックアップ・個人情報を守るための注意。
// 初めて使うときは、読んで「確認しました」を押すまで閉じられないようにする
import { useEffect, useState } from 'react'
import { APP_NAME, APP_TAGLINE, APP_VERSION, BUILD_DATE, ETL_CREDIT, GLYPH_ETL, LICENSES } from '../appInfo'
import type { Project } from '../state/project'
import { eraseAllData, formatBytes, requestPersist, storageInfo, type StorageInfo } from '../store/storageGuard'
import BackupPanel from './BackupPanel'
import VersionPanel from './VersionPanel'

/** 注意の中身を変えたら上げる（もう一度読んでもらう） */
export const SAFETY_VERSION = 1
export const SAFETY_KEY = 'safetyAck'

function browserName(): string {
  const ua = navigator.userAgent
  if (/Edg\//.test(ua)) return 'Microsoft Edge'
  if (/CrOS/.test(ua)) return 'Chromebook の Chrome'
  if (/Chrome\//.test(ua)) return 'Google Chrome'
  if (/Firefox\//.test(ua)) return 'Firefox'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'このブラウザ'
}

export default function DataSafetyPanel({ project, firstRun, backupNudge, nudgeSkips = 0, onStopNudge, onAck, onClose }: {
  project: Project
  /** 初めて使うとき（確認するまで閉じられない） */
  firstRun: boolean
  /** 自動バックアップのフォルダを選んでいないので、開いたときに自動で出した */
  backupNudge?: 'none' | 'permission'
  /** これまでに、選ばずに閉じた回数（3回を超えたら「今後出さない」を出す） */
  nudgeSkips?: number
  onStopNudge?: () => void
  onAck: () => void
  onClose: () => void
}) {
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const [checked, setChecked] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => { storageInfo().then(setInfo) }, [])

  async function askPersist() {
    const ok = await requestPersist()
    setInfo(await storageInfo())
    setMsg(ok ? 'ブラウザが、このアプリのデータを消さないようにしました。'
      : 'ブラウザに断られました。アプリとして登録する（アドレスバーの右の端のボタン。ブラウザでは「アプリをインストール」と表示）か、しばらく使ってからもう一度押してください。それまでは、こまめにバックアップを書き出してください。')
  }

  async function eraseAll() {
    if (!confirm('この端末のこのブラウザから、ココデマルのデータをすべて消します（採点データ・答案の画像・コメント集・初期設定・APIキー）。\n元に戻せません。必要なら、先に「書き出す」でバックアップを取ってください。\n消しますか？')) return
    if (!confirm('本当に消しますか？（最後の確認です）')) return
    try {
      await eraseAllData()
      alert('すべて消しました。画面を読み込み直します。')
      location.reload()
    } catch (e) {
      setMsg(`消せませんでした：${(e as Error).message}`)
    }
  }

  const sheets = project.sheets.length
  return (
    <div className="settings-backdrop" onClick={firstRun ? undefined : onClose}>
      <div className="settings safety" onClick={e => e.stopPropagation()}>
        <h2>🔒 データと情報管理</h2>
        {backupNudge === 'permission' && !firstRun && (
          <div className="safety-lead backup-warn">
            <b>⚠ 自動バックアップが止まっています。</b>
            <p>ブラウザを開き直したり、新しい版に切りかえたりしたので、バックアップのフォルダを使う許可がもう一度要ります。フォルダの設定は残っています。下の欄のボタンを押して、許可してください。</p>
            <p>許可の画面に「毎回許可する」にあたる項目（英語の画面では <b>Allow on every visit</b>）が出たら、それを選ぶと、次からは許可を聞かれなくなります。</p>
          </div>
        )}
        {backupNudge === 'none' && !firstRun && (
          <div className="safety-lead backup-warn">
            <b>⚠ 自動バックアップのフォルダが、まだ選ばれていません。</b>
            <p>このまま採点すると、ブラウザの不具合・端末の故障・操作のまちがいで採点が消えたときに、<b>もどせません</b>。下の「バックアップのフォルダを選ぶ」で、保存してよいフォルダ（学校の決まりに合う場所）を選んでください。</p>
            {nudgeSkips >= 3 && onStopNudge && (
              <p className="backup-warn-off">手で「書き出す」でバックアップを取っているなどで、この知らせがいらないときは：
                <button onClick={onStopNudge}>今後この知らせを出さない</button>（自動バックアップは、いつでもこの画面で選べます）</p>
            )}
          </div>
        )}
        {firstRun && <p className="safety-lead">使い始める前に、データの保存場所と、生徒の個人情報を守るための大切なことを確かめてください。はじめに、自動バックアップのフォルダを選んでおくと安心です。</p>}
        {/* バックアップは、いちばん大事なので、はじめに出す */}
        <BackupPanel project={project} />

        <h3>データの保存場所</h3>
        <ul>
          <li>採点データ・答案の画像・名簿は、<b>この端末の「{browserName()}」の中だけ</b>に保存されます（保存先：{location.origin} の保存場所）。インターネットの向こうのサーバーには送りません。</li>
          <li>別の端末や別のブラウザ、同じブラウザの別のプロファイルからは見えません。続きをほかの端末でするときは、バックアップを書き出して読み込みます。</li>
          <li>AI 読み取りを有効にした場合だけ、先生が選んだ方法（学校のアカウントの Gemini、または許可を得た Claude API）に、名前などを白く消した解答欄の切り抜きを渡します。</li>
        </ul>

        <h3>保存の状態</h3>
        <ul>
          <li>ブラウザによる保護：{info === null ? '確かめています…' : info.persisted
            ? <span className="okmark">✔ 消されないように保護されています</span>
            : <><span className="warn">⚠ 保護されていません</span>（保存場所が足りなくなると、ブラウザが消すことがあります） <button onClick={askPersist}>保護を頼む</button></>}</li>
          <li>使っている量：{info ? `${formatBytes(info.usage)}（使える量 ${formatBytes(info.quota)}）` : '…'}　今のテスト：答案 {sheets}枚</li>
        </ul>
        {msg && <p className="packmsg">{msg}</p>}

        <h3>データを失わないために</h3>
        <ul>
          <li><b>自動バックアップを使うか、ときどきバックアップを書き出してください。</b>端末の故障やブラウザのデータの削除に備えられます（上の「採点データのバックアップ」）。</li>
          <li>ブラウザの「閲覧データを削除」で「Cookie とサイトのデータ」を消すと、採点データも消えます。</li>
          <li>InPrivate・シークレットのウィンドウでは使わないでください。ウィンドウを閉じるとすべて消えます。</li>
          <li>アプリとして登録する（アドレスバーの右の端のボタン。ブラウザでは「アプリをインストール」と表示。パソコンにソフトを入れるわけではありません）と、ブラウザに消されにくくなり、ネットがないときも開けます。</li>
        </ul>

        <VersionPanel project={project} />

        <h3>生徒の個人情報を守るために</h3>
        <ul>
          <li><b>共用のパソコンでは使わないでください。</b>同じアカウントでサインインした人なら、だれでも答案と名前を見られます。やむを得ず使ったときは、終わったら下の「すべて消す」で消してください。</li>
          <li>自分専用のアカウントでサインインし、席を離れるときは画面をロックしてください（Windows は Windows キー＋L）。</li>
          <li>紛失・盗難に備えて、ディスクが暗号化された端末（学校が管理する端末など）で使ってください。</li>
          <li>バックアップ・Excel・返却用PDFには、<b>生徒の名前と答案が入っています</b>。学校が認めた場所に保存してください。</li>
          <li>AI の読み取りは、学校・教育委員会が認めた方法だけで使ってください。</li>
          <li>学期・年度が終わったら、学校の決まりに従って、この端末のデータとバックアップを消してください。</li>
        </ul>
        <div className="row safety-erase">
          <button className="danger" onClick={eraseAll}>この端末のデータをすべて消す</button>
        </div>

        <details className="about">
          <summary>このアプリについて（版・著作権の表示）</summary>
          <p>{APP_NAME} {APP_VERSION}（{BUILD_DATE}）　{APP_TAGLINE}</p>
          <p>使っている部品：</p>
          <ul>{LICENSES.map(l => <li key={l.name}><a href={l.url} target="_blank" rel="noreferrer">{l.name}</a>（{l.license}）</li>)}</ul>
          {GLYPH_ETL
            ? <p>記号の読み取りのモデル：文字認識モデルの学習に ETL文字データベース を使用しています（書体から作った見本とあわせて学習）。<br />出典：{ETL_CREDIT}</p>
            : <p>記号の読み取りのモデル：書体から作った見本で学習</p>}
        </details>

        {firstRun ? (
          <div className="row">
            <label className="safety-check"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> 読んで、確かめました</label>
            <button className="primary" disabled={!checked} onClick={onAck}>使い始める</button>
          </div>
        ) : (
          <div className="row"><button className="primary" onClick={onClose}>閉じる</button></div>
        )}
      </div>
    </div>
  )
}
