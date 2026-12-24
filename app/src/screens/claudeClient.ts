// Claude API への問い合わせ（初期設定で Claude API を選んだ人だけ）。
// APIキーは先生本人のもので、この端末のブラウザの中だけに保存する（送り先は Anthropic の API だけ）
import Anthropic from '@anthropic-ai/sdk'
import { actualCost, parseReadJson, parseSymbolsJson, READ_SCHEMA, READ_SYSTEM, symbolBatchPrompt, symbolCellLabel, SYMBOLS_SCHEMA, YEN_PER_DOLLAR, type ClaudeModel } from '../core/claudeRead'
import type { AiReading } from '../core/term'

const KEY_STORAGE = 'saiten.claudeKey'

export function loadClaudeKey(): string {
  try { return localStorage.getItem(KEY_STORAGE) ?? '' } catch { return '' }
}
export function saveClaudeKey(key: string) {
  try { if (key) localStorage.setItem(KEY_STORAGE, key); else localStorage.removeItem(KEY_STORAGE) } catch { /* 保存できなくても、その場では使える */ }
}

const SPEND_STORAGE = 'saiten.claudeSpend'
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

/** この端末で、今月 Claude API に使った費用（円。1ドル＝${YEN_PER_DOLLAR}円で計算した目安） */
export function spentYenThisMonth(): number {
  try {
    const o = JSON.parse(localStorage.getItem(SPEND_STORAGE) ?? 'null') as { month: string; dollars: number } | null
    return o && o.month === thisMonth() ? o.dollars * YEN_PER_DOLLAR : 0
  } catch { return 0 }
}

/** 使った費用を記録する（月が変わったら0から数え直す） */
function recordSpend(model: ClaudeModel, u: Usage) {
  const add = actualCost(model, u.input, u.output)
  try {
    const month = thisMonth()
    const o = JSON.parse(localStorage.getItem(SPEND_STORAGE) ?? 'null') as { month: string; dollars: number } | null
    localStorage.setItem(SPEND_STORAGE, JSON.stringify({ month, dollars: (o && o.month === month ? o.dollars : 0) + add }))
  } catch { /* 記録できなくても読み取りは続ける */ }
}

/** 1か月の上限を超えた */
export class BudgetError extends Error {}

/** 今月の上限（円）を超えていたら止める */
export function checkBudget(limitYen: number) {
  if (limitYen > 0 && spentYenThisMonth() >= limitYen) {
    throw new BudgetError(`今月の利用額が上限（${limitYen.toLocaleString('ja-JP')}円）に達しました。初期設定で上限を変えるか、来月まで待ってください`)
  }
}

export function makeClient(apiKey: string): Anthropic {
  // ブラウザから直接呼ぶ（キーは先生本人のもので、この端末にしか置かない）
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 4 })
}

export interface Usage { input: number; output: number }

/** 使ったトークン（キャッシュの分も入力に数える） */
function usageOf(u: Anthropic.Usage): Usage {
  return { input: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens }
}

/** 断られた・途中で切れたときの理由 */
export class ReadError extends Error {}

async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** 解答欄の切り抜き1枚を読み取る */
export async function readImage(client: Anthropic, model: ClaudeModel, image: Blob): Promise<{ reading: AiReading; usage: Usage }> {
  const media = image.type === 'image/png' ? 'image/png' : 'image/jpeg'
  const res = await client.messages.create({
    model,
    max_tokens: 4096,
    system: READ_SYSTEM,
    // 字を読むだけなので、考える量は少なくてよい（費用も少なくなる）
    output_config: { effort: 'low', format: { type: 'json_schema', schema: READ_SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: media, data: await base64Of(image) } },
        { type: 'text', text: 'この解答欄に書かれている字を読み取ってください。' },
      ],
    }],
  })
  const usage = usageOf(res.usage)
  recordSpend(model, usage)
  if (res.stop_reason === 'refusal') throw new ReadError('Claude が読み取りを断りました')
  if (res.stop_reason === 'max_tokens') throw new ReadError('答えが途中で切れました')
  const text = res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
  const reading = parseReadJson(text)
  if (!reading) throw new ReadError('答えの形が読めませんでした')
  return { reading, usage }
}

/**
 * 記号問題の欄（1人分）をまとめて1回で読む。指示文を1回だけ送るので、欄ごとに送るより安く速い。
 * 欄ごとに番号の見出しを付けて画像を並べ、番号ごとに答えさせる。答えのなかった欄は null
 */
export async function readSymbols(client: Anthropic, model: ClaudeModel, cells: { image: Blob; choices: string[] }[]): Promise<{ readings: (AiReading | null)[]; usage: Usage }> {
  const content: Anthropic.ContentBlockParam[] = []
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]
    content.push({ type: 'text', text: symbolCellLabel(i + 1, c.choices) })
    content.push({ type: 'image', source: { type: 'base64', media_type: c.image.type === 'image/png' ? 'image/png' : 'image/jpeg', data: await base64Of(c.image) } })
  }
  content.push({ type: 'text', text: symbolBatchPrompt(cells.length) })
  const res = await client.messages.create({
    model,
    max_tokens: 4096,
    system: READ_SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SYMBOLS_SCHEMA } },
    messages: [{ role: 'user', content }],
  })
  const usage = usageOf(res.usage)
  recordSpend(model, usage)
  if (res.stop_reason === 'refusal') throw new ReadError('Claude が読み取りを断りました')
  if (res.stop_reason === 'max_tokens') throw new ReadError('答えが途中で切れました')
  const text = res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
  const readings = parseSymbolsJson(text, cells.length)
  if (!readings) throw new ReadError('答えの形が読めませんでした')
  return { readings, usage }
}

/**
 * スキャンした正答例の解答欄（正答が印刷されたもの。生徒の答案ではない）を並べて送り、問題ごとの正答を「番号 正答」の行で受け取る
 */
export async function readAnswerKey(client: Anthropic, model: ClaudeModel, cells: { no: number; image: Blob }[]): Promise<{ text: string; usage: Usage }> {
  const content: Anthropic.ContentBlockParam[] = []
  for (const c of cells) {
    content.push({ type: 'text', text: `問${c.no}` })
    content.push({ type: 'image', source: { type: 'base64', media_type: c.image.type === 'image/png' ? 'image/png' : 'image/jpeg', data: await base64Of(c.image) } })
  }
  content.push({ type: 'text', text: `上の画像は、理科のテストの正答例の解答欄です（赤い字が正答。黒い字は解答用紙に印刷された文字）。問ごとに、正答を1行ずつ次の形で書き出してください。
・形：「番号 正答」（例：1 ウ）
・赤い字の正答だけを書く。「※両方あって正解」などの注意書きと、「など」は書かない
・黒い字で印刷された単位（m・g・回など）や「①」「記号」などの見出しは書かない（例：「②ウ」ではなく「ウ」）
・グラフや図をかく問題（丸や図形をかく問題も）は「図」と書く
・①②などに分かれている問題は、「土、日光」のように読点でつなぐ
・化学式の数字は、H2O のように普通の数字で書く
・説明や前置きは書かず、一覧だけを出す` })
  const res = await client.messages.create({ model, max_tokens: 8000, output_config: { effort: 'low' }, messages: [{ role: 'user', content }] })
  const usage = usageOf(res.usage)
  recordSpend(model, usage)
  if (res.stop_reason === 'refusal') throw new ReadError('Claude が読み取りを断りました')
  if (res.stop_reason === 'max_tokens') throw new ReadError('答えが途中で切れました')
  return { text: res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join(''), usage }
}

/**
 * スキャンした問題用紙のページの画像を送り、小問の通し番号ごとの問題文を「番号 問題文」の行で受け取る（説明問題の評価に使う）
 */
export async function readQuestionPaper(client: Anthropic, model: ClaudeModel, pages: Blob[], sheet: Blob | null, prompt: string): Promise<{ text: string; usage: Usage }> {
  const content: Anthropic.ContentBlockParam[] = []
  for (const [i, p] of pages.entries()) {
    content.push({ type: 'text', text: `問題用紙のページの画像 ${i + 1}` })
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await base64Of(p) } })
  }
  // 解答用紙（正答例）：問題用紙に通し番号がないときに、大問・小問の番号と通し番号を見比べるのに使う
  if (sheet) {
    content.push({ type: 'text', text: '解答用紙（正答例）の画像' })
    content.push({ type: 'image', source: { type: 'base64', media_type: sheet.type === 'image/png' ? 'image/png' : 'image/jpeg', data: await base64Of(sheet) } })
  }
  content.push({ type: 'text', text: prompt.replace('添付はテストの問題用紙と、解答用紙（または正答例）です。', '上の画像はテストの問題用紙と、解答用紙（または正答例）です。') })
  const res = await client.messages.create({ model, max_tokens: 16000, output_config: { effort: 'low' }, messages: [{ role: 'user', content }] })
  const usage = usageOf(res.usage)
  recordSpend(model, usage)
  if (res.stop_reason === 'refusal') throw new ReadError('Claude が読み取りを断りました')
  if (res.stop_reason === 'max_tokens') throw new ReadError('答えが途中で切れました')
  return { text: res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join(''), usage }
}

/** 文章の指示を送って、文章の答えを受け取る（説明問題の採点基準の下書き・評価） */
export async function askText(client: Anthropic, model: ClaudeModel, prompt: string): Promise<{ text: string; usage: Usage }> {
  const res = await client.messages.create({
    model,
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }],
  })
  const usage = usageOf(res.usage)
  recordSpend(model, usage)
  if (res.stop_reason === 'refusal') throw new ReadError('Claude が断りました')
  return { text: res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join(''), usage }
}

/** Anthropic のコンソールで設定した利用額の上限、または利用の段階ごとの月の上限に達した */
function consoleLimitReached(e: unknown): boolean {
  return e instanceof Anthropic.APIError && /reached your (specified )?(workspace )?API usage limits|enforced_spend_limit_reached/i.test(`${e.message} ${JSON.stringify(e.error ?? {})}`)
}

/** 先生向けのエラーの説明 */

export function errorText(e: unknown): string {
  if (e instanceof BudgetError) return e.message
  if (consoleLimitReached(e)) return 'Anthropic のコンソールで設定した、今月の利用額の上限に達しました（来月まで使えません。上限はコンソールの Billing の画面で変えられます）'
  if (e instanceof Anthropic.AuthenticationError) return 'APIキーが正しくありません（初期設定で入れ直してください）'
  if (e instanceof Anthropic.PermissionDeniedError) return 'このAPIキーでは使えません（権限がありません）'
  if (e instanceof Anthropic.RateLimitError) return '短い時間に送りすぎました。少し待ってから、もう一度押してください'
  if (e instanceof Anthropic.BadRequestError) return `送った内容が受け付けられませんでした：${e.message}`
  if (e instanceof Anthropic.APIConnectionError) return 'Anthropic につながりませんでした（ネットワークを確かめてください）'
  if (e instanceof Anthropic.APIError) return `Anthropic のエラー：${e.message}`
  return (e as Error)?.message ?? String(e)
}

/** 止める・やり直せないエラー（APIキーの誤りなど）か */
export function isFatal(e: unknown): boolean {
  return e instanceof BudgetError || consoleLimitReached(e) || e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError
}

/** 接続を確かめる（ごく短い問い合わせ） */
export async function testConnection(apiKey: string, model: ClaudeModel): Promise<string> {
  const res = await makeClient(apiKey).messages.create({
    model, max_tokens: 1024, output_config: { effort: 'low' },
    messages: [{ role: 'user', content: '「OK」とだけ答えてください。' }],
  })
  return res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('').trim()
}
