import type { ClaudeModel } from '../core/claudeRead'
import { DEFAULT_REACTION, type ReactionCodes } from '../core/reaction'
// 初期設定：端末ごとの使い方の設定（採点データとは別に、この端末に保存する）

/**
 * 読み取りの自信が高い答案の扱い（記号問題・AI で読み取った用語問題）
 * select：〇候補・✕候補を順にまとめて選んだ状態で表示し、先生が F／D で確定する
 * auto：問題を開いたときに自動で採点する
 * skip：自動で採点し、画面に出さない（自信のない答案だけを表示する）
 * off：何もしない（「自動採点」のボタンを押したときだけ）
 */
export type ConfidentMode = 'select' | 'auto' | 'skip' | 'off'

export interface Settings {
  /** 学校アカウントの Gemini を使った、理科用語の AI 読み取り（有効にした人にだけ画面に出す） */
  gemini: boolean
  confident: ConfidentMode
  /** 問題別の画面で、説明問題の答案の下の表示（brief：要素は ✓1 ✗2 の印だけ／full：要素の文と根拠も出す） */
  explainDetail: 'brief' | 'full'
  /**
   * AI 読み取りの方法（gemini が有効なとき）
   * gemini：学校のアカウントの Gemini のチャットに、読み取り用PDFを手で渡す
   * claude：Claude API で、答案を1枚ずつ自動で読み取る（APIキーが必要。教育委員会の許可を得た人だけ）
   */
  aiMethod: 'gemini' | 'claude'
  /** Claude API のモデル */
  claudeModel: ClaudeModel
  /** Claude API の1か月の利用額の上限（円。この端末で使った分。0なら上限なし） */
  claudeMonthlyYen: number
  /** 採点の画面では実名を出さず、仮の名前（受験者 017 など）にし、答案に写った組・番・氏名の欄を白く隠す */
  hideNames: boolean
  /** 反応表の記号（正答・誤答・無答・部分点） */
  reaction: ReactionCodes
  /** 上の段に作業時間の時計を出す（隠しても、時間の記録は続ける） */
  showClock: boolean
}

export const defaultSettings: Settings = { gemini: false, confident: 'select', explainDetail: 'brief', aiMethod: 'gemini', claudeModel: 'claude-haiku-5-5', claudeMonthlyYen: 1000, hideNames: false, reaction: DEFAULT_REACTION, showClock: true }
