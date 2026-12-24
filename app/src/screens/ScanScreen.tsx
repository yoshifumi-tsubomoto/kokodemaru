import { useState, useSyncExternalStore, type Dispatch } from 'react'
import { cropSignature, FIELD_LABELS, type FieldKey } from '../core/types'
import { importScans } from '../scan/importScans'
import { assignLate, classesOf, classKeyOf, countIssues, countMessage, studentLabel, type Action, type Project } from '../state/project'
import { imageKey, imageUrl, removeSheetImages, saveImages } from '../store/images'
import { checkNumber, shiftStart } from '../core/numberRead'
import { useNumberReads } from './useNumberReads'
import { workClock } from './workClockStore'
import { guardDemo } from './demo'

// 読み込みの進み具合と、読み込み中かどうか。読み込みの途中でほかの画面に移って戻っても表示が残るよう、画面の外に覚えておく
let progress = { status: '', busy: false }
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
const setProgress = (p: Partial<typeof progress>) => { progress = { ...progress, ...p }; listeners.forEach(f => f()) }
const setStatus = (status: string) => setProgress({ status })
// 読み込んでいるあいだは、作業時間の「処理待ち」として数える（ほかの画面に移っても続く）
const setBusy = (busy: boolean) => { setProgress({ busy }); workClock.setWait('scan-import', busy) }

interface Props {
  project: Project
  dispatch: Dispatch<Action>
  /** その答案を「生徒別」の採点画面で開く */
  onOpenSheet: (sheetId: string) => void
}

/** 数字のモデルの字の並び（0〜9） */
const DIGIT_CLASSES = { classes: [...'0123456789'] }

export default function ScanScreen({ project, dispatch, onOpenSheet }: Props) {
  const { status, busy } = useSyncExternalStore(subscribe, () => progress)
  const { template, sheets, students } = project
  // 「番」の欄の数字を読む（フックは、正答例がまだないときに画面を出さない return より前で、いつも同じ順に呼ぶ）
  const numReads = useNumberReads(sheets.map(sh => sh.id))

  async function load(file: File) {
    if (!template) return
    if (await guardDemo(project, dispatch, '本物の答案')) return
    if (sheets.length && !confirm('今の答案と採点結果を消して、新しいスキャンを読み込みますか？')) return
    setBusy(true)
    try {
      const t0 = performance.now()
      // 今のテストの答案の画像だけを消す（一覧にしまったほかのテストの画像は残す）
      await removeSheetImages(sheets.map(sh => sh.id))
      const res = await importScans(file, template, (d, n) => setStatus(`読み込み中… ${d} / ${n} 枚`))
      await saveImages(res.images)
      dispatch({ type: 'setSheets', sheets: res.sheets, signature: cropSignature(template) })
      const failed = res.sheets.filter(s => s.confidence < 0.5).length
      setStatus(`${res.sheets.length}枚を読み込みました（${(performance.now() - t0) / 1000 | 0}秒）`
        + (failed ? `。${failed}枚は外枠が見つからず、位置補正していません` : ''))
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  /** クラスを選んで、そのクラスの答案のPDFを読み込む（そのクラスの生徒にだけ、スキャン順に割り当てる） */
  async function loadClass(classKey: string, label: string, file: File) {
    if (!template) return
    if (await guardDemo(project, dispatch, '本物の答案')) return
    const old = sheets.filter(sh => sh.cls === classKey && !sh.late)
    if (old.length && !confirm(`${label}の答案（${old.length}枚）と、その採点結果を消して、読み込み直しますか？`)) return
    setBusy(true)
    try {
      const t0 = performance.now()
      const res = await importScans(file, template, (d, n) => setStatus(`${label}を読み込み中… ${d} / ${n} 枚`))
      await saveImages(res.images)
      dispatch({ type: 'setClassSheets', classKey, sheets: res.sheets, signature: cropSignature(template) })
      await removeSheetImages(old.map(sh => sh.id))
      const present = students.filter(st => classKeyOf(st) === classKey && !st.absent).length
      const failed = res.sheets.filter(sh => sh.confidence < 0.5).length
      setStatus(`${label}：${res.sheets.length}枚を読み込みました（${(performance.now() - t0) / 1000 | 0}秒）`
        + (res.sheets.length !== present ? `。⚠ ${countMessage({ label: '', sheets: res.sheets.length, present })}` : '')
        + (failed ? `。${failed}枚は外枠が見つからず、位置補正していません` : ''))
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  /** 追加の答案を割り当てるクラス（'' ならどのクラスでも） */
  const [lateClass, setLateClass] = useState('')

  /** 遅れて受けた生徒などの答案を、今の答案と採点結果を消さずに追加する */
  async function addMore(file: File) {
    if (!template) return
    if (await guardDemo(project, dispatch, '本物の答案')) return
    setBusy(true)
    try {
      const res = await importScans(file, template, (d, n) => setStatus(`追加の読み込み中… ${d} / ${n} 枚`))
      await saveImages(res.images)
      const classKey = lateClass && classesOf(students).some(c => c.key === lateClass) ? lateClass : undefined
      const assigned = assignLate(res.sheets, sheets, students, classKey)
      dispatch({ type: 'addSheets', sheets: res.sheets, classKey })
      const names = assigned.map(s => (s.studentId ? studentLabel(students.find(st => st.id === s.studentId)) : '未割り当て'))
      setStatus(`${res.sheets.length}枚を追加しました：${names.join('、')}（下の一覧で確認・変更できます）`)
    } catch (e) {
      setStatus(`エラー: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  // 開発用: ダミー答案で試す（本番のビルドには含まれない）
  async function loadDummy(name = 'dummy-scan.pdf', add = false) {
    if (!import.meta.env.DEV) return
    const res = await fetch(`/__samples/${name}`)
    if (!res.ok) { setStatus(`samples/${name} がありません（scripts/make-dummy-scans.ts で作成）`); return }
    const file = new File([await res.blob()], name, { type: 'application/pdf' })
    await (add ? addMore(file) : load(file))
  }

  if (!template) return <p className="hint">先に「正答例」で正答例を読み込んでください。</p>

  const present = students.filter(s => !s.absent).length
  const mainSheets = sheets.filter(s => !s.late).length
  const classes = classesOf(students)
  const multi = classes.length > 1
  const studentById = new Map(students.map(st => [st.id, st]))
  // 「番」の欄の数字を読み、割り当てた生徒の番と比べる（端末の中だけ。名前は読まない）
  const numChecks = new Map(sheets.map(sh => [sh.id, checkNumber(DIGIT_CLASSES, numReads?.get(sh.id) ?? null, sh.studentId ? studentById.get(sh.studentId)?.num : null)] as const))
  const numMismatch = sheets.filter(sh => numChecks.get(sh.id)?.verdict === 'mismatch')
  const shiftAt = shiftStart(
    sheets.map(sh => (sh.studentId ? studentById.get(sh.studentId)?.num ?? null : null)),
    sheets.map(sh => { const t = numChecks.get(sh.id)?.text; return t && /^\d+$/.test(t) ? Number(t) : null }),
    sheets.map(sh => numChecks.get(sh.id)?.verdict ?? 'blank'),
  )

  // 枚数の食い違い：スキャン順に割り当てるので、ずれたまま採点すると、点数が別の生徒に付く。読み込みのあとも、名簿を直すまで出しておく
  const issues = countIssues(sheets, students)

  return (
    <div className="page">
      {numMismatch.length > 0 && (
        <div className="countwarn">
          <b>⚠ 答案の「番」の欄の数字と、割り当てた生徒の番が合わない答案が {numMismatch.length}枚あります</b>
          <ul>
            {shiftAt !== null && <li>{sheets[shiftAt].page}ページの答案あたりから、割り当てが1人ずつずれているかもしれません。名簿の欠席の指定と、名簿にない生徒の答案が混ざっていないかを確かめてください。</li>}
            <li>合わない答案：{numMismatch.slice(0, 10).map(sh => `${sh.page}ページ（${numChecks.get(sh.id)!.text}番と読めます）`).join('、')}{numMismatch.length > 10 ? ` ほか${numMismatch.length - 10}枚` : ''}</li>
          </ul>
          <small>「番」の欄の手書きの数字を、端末の中で読んで比べています（外には送りません。名前は読みません）。読み違いもあるので、下の一覧で答案の組・番・氏名の画像を見て確かめてください。</small>
        </div>
      )}
      {issues.length > 0 && (
        <div className="countwarn">
          <b>⚠ 答案の枚数と出席者の数が合いません</b>
          <ul>{issues.map((x, i) => <li key={i}>{countMessage(x)}</li>)}</ul>
          <small>答案は、組・番の欄を読まずに、スキャンの順に名簿の出席者へ割り当てています。下の一覧で、答案の組・番・氏名の画像と、割り当てた生徒を見比べてください。</small>
        </div>
      )}
      {multi && (
        <section>
          <h2>クラスごとに答案を読み込む</h2>
          <p className="hint">クラスごとのPDFを、次々に読み込めます。答案は、そのクラスの出席者にスキャン順で割り当てます（ずれても、ほかのクラスには広がりません）。読み込み直すと、そのクラスの答案と採点結果だけを入れかえます。</p>
          <table className="list classload">
            <thead><tr><th>クラス</th><th>名簿</th><th>欠席</th><th>答案</th><th>状態</th><th>PDF</th></tr></thead>
            <tbody>
              {classes.map(c => {
                const absent = c.students.filter(st => st.absent).length
                const loaded = sheets.filter(sh => sh.cls === c.key && !sh.late).length
                const assigned = sheets.filter(sh => sh.studentId && classKeyOf(studentById.get(sh.studentId) ?? { grade: '', cls: '' }) === c.key).length
                const want = c.students.length - absent
                // 割り当てた枚数は出席者の数を超えないので、読み込んだ枚数でも比べる（多い分は未割り当てになり、途中なら後ろがずれる）
                const count = loaded || assigned
                return (
                  <tr key={c.key}>
                    <td><b>{c.label}</b></td>
                    <td>{c.students.length}人</td>
                    <td>{absent}人</td>
                    <td>{assigned}枚{loaded !== assigned ? <small>（このクラスのPDF {loaded}枚）</small> : null}</td>
                    <td>{!count ? <span className="muted">まだ</span>
                      : count === want && assigned === want ? <span className="okmark">✔ 出席者と同じ</span>
                        : count > want ? <span className="warn">⚠ 答案が{count - want}枚多い（出席者{want}人）</span>
                          : <span className="warn">⚠ 答案が{want - count}枚少ない（出席者{want}人）</span>}</td>
                    <td>
                      <label className={`filepick${busy ? ' disabled' : ''}`}>
                        {loaded ? '読み込み直す' : 'PDFを選ぶ'}
                        <input type="file" accept="application/pdf" disabled={busy} hidden
                          onChange={e => { const f = e.target.files?.[0]; if (f) loadClass(c.key, c.label, f); e.target.value = '' }} />
                      </label>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="row"><span className="status">{status}</span></div>
        </section>
      )}
      <section>
        <h2>{multi ? '全クラスを1つのPDFで読み込む（名簿の順にスキャンしたとき）' : '答案スキャンの読み込み'}</h2>
        <div className="row">
          <input type="file" accept="application/pdf" disabled={busy}
            onChange={e => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = '' }} />
          {import.meta.env.DEV && <button disabled={busy} onClick={() => loadDummy()}>ダミー答案で試す</button>}
          <span className="status">{status}</span>
        </div>
        <p className="hint">PDFはこの端末の中だけで処理し、外部へは送信しません。</p>
        {!multi && students.length > 0 && <p className="hint">名簿に複数のクラス（学年・組）を入れると、クラスごとにPDFを読み込めます。</p>}
      </section>

      {sheets.length > 0 && (
        <section>
          <h2>遅れて受けた生徒の答案を追加</h2>
          <div className="row">
            {multi && (
              <label>クラス
                <select value={lateClass} disabled={busy} onChange={e => setLateClass(e.target.value)}>
                  <option value="">どのクラスでも</option>
                  {classes.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </label>
            )}
            <input type="file" accept="application/pdf" disabled={busy}
              onChange={e => { const f = e.target.files?.[0]; if (f) addMore(f); e.target.value = '' }} />
            {import.meta.env.DEV && <button disabled={busy} onClick={() => loadDummy('dummy-late.pdf', true)}>ダミーの追加答案で試す</button>}
          </div>
          <p className="hint">今の答案と採点結果はそのまま残ります。追加した答案は、答案のまだない生徒（「欠席」にした生徒を優先）に、名簿の順で割り当てます。{multi ? 'クラスを選ぶと、そのクラスの生徒にだけ割り当てます。' : ''}採点は「採点」の「生徒別」でできます。</p>
        </section>
      )}

      {sheets.length > 0 && (
        <section>
          <h2>答案と生徒の対応（{sheets.length}枚）</h2>
          {students.length > 0 && mainSheets !== present && (
            <p className="warn">答案は{mainSheets}枚、出席者は{present}人です。欠席者の指定か、答案の対応を確認してください。</p>
          )}
          <table className="list sheets">
            <thead><tr><th>ページ</th><th>答案の記入（組・番・氏名）</th><th>生徒</th><th>位置補正</th><th></th></tr></thead>
            <tbody>
              {sheets.map(sh => (
                <tr key={sh.id} className={sh.late ? 'late' : ''}>
                  <td>{sh.late ? <span className="latetag">追加 {sh.page}</span> : sh.page}</td>
                  <td>
                    {(['cls', 'num', 'name'] as FieldKey[]).some(k => imageUrl(imageKey.field(sh.id, k))) ? (
                      <div className="field-crops">
                        {(['cls', 'num', 'name'] as FieldKey[]).map(k => imageUrl(imageKey.field(sh.id, k)) && (
                          <span key={k} className={`field-crop ${k}`}>
                            <small>{FIELD_LABELS[k]}</small>
                            <img src={imageUrl(imageKey.field(sh.id, k))} alt="" />
                          </span>
                        ))}
                        {(() => {
                          const c = numChecks.get(sh.id)
                          if (!c || c.verdict === 'blank' || !c.text) return null
                          const st = sh.studentId ? studentById.get(sh.studentId) : undefined
                          return c.verdict === 'mismatch'
                            ? <span className="numcheck mismatch" title="「番」の欄の数字を端末の中で読んだ結果です。読み違いのこともあります">⚠ 番は {c.text} と読めます（割り当て {st?.num ?? '―'}番）</span>
                            : c.verdict === 'ok' ? <span className="numcheck ok" title="「番」の欄の数字が、割り当てた生徒の番と合っています">番 {c.text} ✓</span> : null
                        })()}
                      </div>
                    ) : (
                      <img className="header-crop" src={imageUrl(imageKey.header(sh.id))} alt="" />
                    )}
                  </td>
                  <td>
                    <select value={sh.studentId ?? ''} onChange={e => dispatch({ type: 'assignSheet', sheetId: sh.id, studentId: e.target.value || null })}>
                      <option value="">（未割り当て）</option>
                      {multi
                        ? classes.map(c => (
                          <optgroup key={c.key} label={c.label}>
                            {c.students.map(s => <option key={s.id} value={s.id}>{studentLabel(s)}{s.absent ? '（欠席）' : ''}</option>)}
                          </optgroup>
                        ))
                        : students.map(s => <option key={s.id} value={s.id}>{studentLabel(s)}{s.absent ? '（欠席）' : ''}</option>)}
                    </select>
                  </td>
                  <td className={sh.confidence < 0.5 ? 'warn' : ''}>
                    {sh.confidence < 0.5 ? '外枠が見つかりません' : `OK（傾き ${sh.skewDeg.toFixed(1)}°）`}
                  </td>
                  <td><button onClick={() => onOpenSheet(sh.id)}>この答案を採点</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}
