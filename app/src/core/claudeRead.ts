// Claude API で解答欄を読み取る（初期設定で Claude API を選んだ人だけ）：指示文・答えの形・費用の見積もり
// 答案1枚（解答欄の切り抜き1つ）ごとに1回問い合わせるので、番号と画像の取り違えは起きない。
// 送るのは名前のない切り抜き画像だけ。誰の答案かは、この端末の中でしか分からない
import type { AiReading, Conf } from './term'

export type ClaudeModel = 'claude-haiku-5-5' | 'claude-sonnet-5-5'

export const CLAUDE_MODELS: { id: ClaudeModel; label: string; inPerM: number; outPerM: number }[] = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5（安い・速い）', inPerM: 0.1, outPerM: 0.5 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5（高い・読み取りが確か）', inPerM: 2, outPerM: 10 },
]

/** 円に直すときの目安（1ドル） */
export const YEN_PER_DOLLAR = 150

/** 解答欄の読み取りの指示（どの答案にも同じ文を使う。正答は渡さない：答えに引きずられて読まないように） */
export const READ_SYSTEM = `あなたは中学校の理科のテストの採点を手伝います。
渡される画像は、生徒が手で書いた解答欄1つの切り抜きです。解答欄に書かれている字を読み取ってください。

ルール：
- 書いてあるとおりに書き起こす。誤字・脱字・送り仮名の誤りも直さない。漢字は漢字、ひらがなはひらがなのまま。
- 正しい用語に直したり、推測で補ったりしない。
- 手で書かれた字は、最初の字から最後の字まで、1字も落とさずに書く。薄い字・小さい字・欄の端に寄った字も読み落とさない。
- 文で答えたもの（何行にもわたるもの）は、改行を入れずに1行にまとめる。
- 読めない字は「？」にする。何も書かれていなければ、text を空にする。
- 線で消した字・消しゴムの跡・解答欄の枠・赤ペンの印（〇やチェック）は読まない。
- 解答欄に印刷された小問の記号（①、②、A、B、a など）は、答えに含めない。迷ったら書いてよい（あとで取り除く）。
- confidence は h（自信あり）／ m（少し迷う）／ l（自信なし）。少しでも迷ったら m 以下にする。`

/** 答えの形（構造化出力） */
export const READ_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', description: '解答欄に書かれている字（何も書かれていなければ空）' },
    confidence: { type: 'string', enum: ['h', 'm', 'l'] },
  },
  required: ['text', 'confidence'],
  additionalProperties: false,
} as const

const CONF: Record<string, Conf> = { h: 'high', m: 'mid', l: 'low' }

/** Claude の答え（JSON の文字列）を読み取りにする。読めなければ null */
export function parseReadJson(raw: string): AiReading | null {
  try {
    const o = JSON.parse(raw) as { text?: unknown; confidence?: unknown }
    if (typeof o.text !== 'string') return null
    return { text: o.text.replace(/\s*\n\s*/g, '').trim(), conf: CONF[String(o.confidence)] ?? 'mid' }
  } catch {
    return null
  }
}

/** 画像1枚のおおよそのトークン数（幅×高さ÷750） */
export function imageTokens(widthPx: number, heightPx: number): number {
  return Math.ceil((widthPx * heightPx) / 750)
}

/** 1欄あたりの、画像以外の入力（指示文・答えの形の指定など）の見積もり */
const EXTRA_IN = 600
/**
 * 1欄あたりの出力（答えの JSON）の見積もり。答えの長さは問題の種類で大きく違う
 * 記号：{"text":"ア","confidence":"h"} ほど／用語：数文字〜十数文字／説明：文
 */
export const EST_OUT = { symbol: 20, term: 40, explain: 200 } as const
export type ReadKind = keyof typeof EST_OUT

/** まとめて送るとき、2つ目からの欄に足す入力（欄の番号と選択肢の一言） */
export const BATCH_IN = 40

/**
 * 費用の見積もり（ドル）。cells は欄ごとの画像のトークン数と、問題の種類。
 * prompt：その欄に足す画像以外の入力（省くと、指示文を1回送る分）。まとめて送る2つ目からの欄は BATCH_IN
 */
export function estimateCost(model: ClaudeModel, cells: { image: number; kind: ReadKind; prompt?: number }[]): number {
  const m = CLAUDE_MODELS.find(x => x.id === model)!
  const input = cells.reduce((n, c) => n + c.image + (c.prompt ?? EXTRA_IN), 0)
  const output = cells.reduce((n, c) => n + EST_OUT[c.kind], 0)
  return (input * m.inPerM + output * m.outPerM) / 1e6
}

/**
 * 記号問題の欄をまとめて読むときの、欄ごとの見出し（画像の直前に置く）。
 * 選択肢を知らせると、似た字（ア・マ、イ・ト など）との読み違いが減る
 */
export function symbolCellLabel(n: number, choices: string[]): string {
  return `欄${n}（${choices.join('・')} のどれか1つの記号が書かれているはず）`
}

/** 記号問題の欄をまとめて読むときの、最後の指示 */
export function symbolBatchPrompt(count: number): string {
  return `上の${count}個の解答欄それぞれに書かれている記号を、欄の番号ごとに1字で答えてください。選択肢にない字が書かれていれば、その字のまま。何も書かれていなければ text を空にする。`
}

/** 記号問題の欄をまとめて読むときの答えの形（構造化出力） */
export const SYMBOLS_SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer', description: '欄の番号' },
          text: { type: 'string', description: 'その欄に書かれている記号（何も書かれていなければ空）' },
          confidence: { type: 'string', enum: ['h', 'm', 'l'] },
        },
        required: ['n', 'text', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['answers'],
  additionalProperties: false,
} as const

/** まとめて読んだ答えを、欄の順の読み取りにする（答えのない欄は null。番号の合わない答えは使わない） */
export function parseSymbolsJson(raw: string, count: number): (AiReading | null)[] | null {
  try {
    const o = JSON.parse(raw) as { answers?: { n?: unknown; text?: unknown; confidence?: unknown }[] }
    if (!Array.isArray(o.answers)) return null
    const out: (AiReading | null)[] = Array.from({ length: count }, () => null)
    for (const a of o.answers) {
      const n = Number(a.n)
      if (!Number.isInteger(n) || n < 1 || n > count || typeof a.text !== 'string' || out[n - 1]) continue
      out[n - 1] = { text: a.text.replace(/\s+/g, '').trim(), conf: CONF[String(a.confidence)] ?? 'mid' }
    }
    return out
  } catch {
    return null
  }
}

/** 実際に使ったトークンからの費用（ドル） */
export function actualCost(model: ClaudeModel, inputTokens: number, outputTokens: number): number {
  const m = CLAUDE_MODELS.find(x => x.id === model)!
  return (inputTokens * m.inPerM + outputTokens * m.outPerM) / 1e6
}

export const yen = (dollars: number) => `約${Math.max(1, Math.round(dollars * YEN_PER_DOLLAR)).toLocaleString('ja-JP')}円`
