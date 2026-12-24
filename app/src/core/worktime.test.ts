import { describe, expect, it } from 'vitest'
import { activity, appendWork, flush, formatClock, formatDuration, initialClock, pendingMs, resume, running, setHidden, setPhase, setWaiting, stop, summarizeWork, tick, type ClockState, type WorkSegment } from './worktime'

const V = '1.6.0'
const S = 1000, M = 60 * S

/** 出来事を順に起こし、書き出した記録を集める */
function run(steps: ((s: ClockState) => { state: ClockState; out: WorkSegment[] })[], start = initialClock('grading')) {
  let s = start
  const out: WorkSegment[] = []
  for (const f of steps) { const r = f(s); s = r.state; out.push(...r.out) }
  return { state: s, log: appendWork([], out) }
}
const dur = (log: WorkSegment[]) => log.map(x => [x.phase, x.kind, (x.end - x.start) / S])

describe('作業時間の数え方', () => {
  it('操作が始まったら数え、段階が変わったら分けて数える', () => {
    const { log } = run([
      s => activity(s, 0, V),
      s => activity(s, 30 * S, V),
      s => setPhase(s, 'export', 50 * S, V),
      s => activity(s, 60 * S, V),
      s => flush(s, 70 * S, V),
    ])
    expect(dur(log)).toEqual([['grading', 'work', 50], ['export', 'work', 20]])
  })

  it('2分操作がなければ、最後に操作した時刻で止める（待った2分は数えない）。また操作したら数え直す', () => {
    const { log, state } = run([
      s => activity(s, 0, V),
      s => activity(s, 40 * S, V),
      s => tick(s, 40 * S + 2 * M + S, V),
      s => activity(s, 10 * M, V),
      s => flush(s, 10 * M + 15 * S, V),
    ])
    expect(dur(log)).toEqual([['grading', 'work', 40], ['grading', 'work', 15]])
    expect(state.open).toBeNull()
  })

  it('タブを隠したらすぐ止め、戻ってきたら数え始める', () => {
    const { log } = run([
      s => activity(s, 0, V),
      s => setHidden(s, true, 20 * S, V),
      s => setHidden(s, false, 5 * M, V),
      s => flush(s, 5 * M + 10 * S, V),
    ])
    expect(dur(log)).toEqual([['grading', 'work', 20], ['grading', 'work', 10]])
  })

  it('AI読み取りの段階では、ほかの画面（Gemini）にいた時間も、別に数える（1回につき10分まで）', () => {
    const { log } = run([
      s => activity(s, 0, V),
      s => setHidden(s, true, 30 * S, V),
      s => setHidden(s, false, 3 * M + 30 * S, V),
      s => flush(s, 4 * M, V),
      s => activity(s, 10 * M, V),
      s => setHidden(s, true, 10 * M + 10 * S, V),
      s => tick(s, 30 * M, V),
    ], initialClock('ai'))
    expect(dur(log)).toEqual([['ai', 'work', 30], ['ai', 'away', 180], ['ai', 'work', 30], ['ai', 'work', 10], ['ai', 'away', 600]])
  })

  it('アプリが処理しているあいだは、操作がなくても止めず、処理待ちとして数える', () => {
    const { log } = run([
      s => activity(s, 0, V),
      s => setWaiting(s, true, 10 * S, V),
      s => tick(s, 5 * M, V),
      s => setWaiting(s, false, 6 * M, V),
      s => flush(s, 6 * M + 20 * S, V),
    ], initialClock('scan'))
    expect(dur(log)).toEqual([['scan', 'work', 10], ['scan', 'wait', 350], ['scan', 'work', 20]])
  })

  it('数えている途中でも1分ごとに書き出し、まとめると1つの記録になる', () => {
    let s = initialClock('grading')
    let log: WorkSegment[] = []
    const step = (r: { state: ClockState; out: WorkSegment[] }) => { s = r.state; log = appendWork(log, r.out) }
    step(activity(s, 0, V))
    for (let t = 1; t <= 180; t++) {
      if (t % 20 === 0) step(activity(s, t * S, V))
      step(tick(s, t * S, V))
    }
    expect(log.length).toBe(1)
    expect(log[0].end - log[0].start + pendingMs(s, 180 * S)).toBe(180 * S)
    expect(running(s, 180 * S)).toBe(true)
  })

  it('「止める」を押したら、操作・段階の切りかえ・処理があっても、「再開」を押すまで数えない', () => {
    const { log, state } = run([
      s => activity(s, 0, V),
      s => stop(s, 30 * S, V),
      s => activity(s, 40 * S, V),
      s => setPhase(s, 'export', 50 * S, V),
      s => setWaiting(s, true, 60 * S, V),
      s => setWaiting(s, false, 70 * S, V),
      s => setHidden(s, true, 80 * S, V),
      s => setHidden(s, false, 90 * S, V),
      s => tick(s, 5 * M, V),
      s => resume(s, 10 * M, V),
      s => activity(s, 10 * M + 20 * S, V),
      s => flush(s, 10 * M + 20 * S, V),
    ])
    expect(dur(log)).toEqual([['grading', 'work', 30], ['export', 'work', 20]])
    expect(state.stopped).toBe(false)
    expect(running(stop(state, 11 * M, V).state, 11 * M)).toBe(false)
  })

  it('画面の時計に足す分は、止まると増えない', () => {
    const { state } = run([s => activity(s, 0, V), s => activity(s, 30 * S, V)])
    expect(pendingMs(state, 60 * S)).toBe(60 * S)
    expect(pendingMs(state, 30 * S + 3 * M)).toBe(30 * S)
    expect(running(state, 30 * S + 3 * M)).toBe(false)
  })
})

describe('作業時間のまとめ', () => {
  it('段階・種類・版ごとに足す', () => {
    const log: WorkSegment[] = [
      { phase: 'grading', kind: 'work', start: 0, end: 10 * M, version: '1.5.0' },
      { phase: 'scan', kind: 'wait', start: 10 * M, end: 12 * M, version: '1.6.0' },
      { phase: 'grading', kind: 'work', start: 12 * M, end: 15 * M, version: '1.6.0' },
    ]
    const sum = summarizeWork(log)
    expect(sum.byPhase.grading.work).toBe(13 * M)
    expect(sum.total).toEqual({ work: 13 * M, wait: 2 * M, away: 0 })
    expect(sum.byVersion.map(v => v.version)).toEqual(['1.5.0', '1.6.0'])
    expect(summarizeWork(undefined).first).toBeNull()
  })

  it('時間の書き方', () => {
    expect(formatClock(754 * S)).toBe('12:34')
    expect(formatClock(3723 * S)).toBe('1:02:03')
    expect(formatDuration(330 * S)).toBe('5分30秒')
    expect(formatDuration(62 * M)).toBe('1時間2分')
    expect(formatDuration(40 * S)).toBe('40秒')
    expect(formatDuration(2400)).toBe('2.4秒')
    expect(formatDuration(3 * S)).toBe('3秒')
    expect(formatDuration(0)).toBe('0秒')
  })
})
