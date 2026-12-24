// 用語の問題の「読み」（ひらがなで書いた答えも〇にするため）を、AI にまとめて書いてもらう。
// AI に渡すのは正答の言葉だけ（生徒の答案は渡さない）
import { normalizeTerm, toHiragana } from './term'
import type { Question } from './types'

/** 読みを入れる問題：用語の問題で、正答に漢字があり、まだ読みが入っていないもの */
export function kanaTargets(questions: Question[]): Question[] {
  return questions.filter(q => q.kind === 'term' && /[一-鿿々]/.test(q.answer) && !q.term?.kana?.trim())
}

/** AI に渡す頼みの文（Gemini にはコピーして貼る。Claude には自動で送る） */
export function buildKanaPrompt(qs: Question[]): string {
  return `次は、中学校の理科のテストの正答です。それぞれの正答の読みを、ひらがなで書いてください。
・形：1行に「番号 読み」（例：12 しょうかこうそ）
・読みは、ひらがなだけで書く（カタカナの言葉も、ひらがなにする。例：ヘモグロビン → へもぐろびん）
・数字・記号・アルファベットが入っている正答は、その番号を書かない
・説明や前置きは書かず、一覧だけを出す

${qs.map(q => `${q.no} ${q.answer}`).join('\n')}`
}

/**
 * AI の返事から、番号ごとの読みを取り出す。ひらがな（と長音）だけの読みを受け取り、カタカナはひらがなにする。
 * 頼んだ問題（nos）だけを受け取る
 */
export function parseKanaList(text: string, nos: number[]): Map<number, string> {
  const want = new Set(nos)
  const out = new Map<number, string>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:問)?(\d{1,3})[\s.．:：、)）]+(.+?)\s*$/.exec(line.normalize('NFKC'))
    if (!m) continue
    const no = Number(m[1])
    const kana = toHiragana(normalizeTerm(m[2]).replace(/\s/g, ''))
    if (!want.has(no) || !/^[ぁ-ゖー]+$/.test(kana)) continue
    out.set(no, kana)
  }
  return out
}
