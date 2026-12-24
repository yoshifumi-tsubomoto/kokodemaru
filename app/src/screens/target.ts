// 正答例の画面で選んでいる枠（解答欄 または 組・番・氏名・点数の欄）
import type { FieldKey } from '../core/types'

export type Target = { kind: 'q'; no: number } | { kind: 'f'; key: FieldKey }

export const sameTarget = (a: Target | null, b: Target | null) =>
  !!a && !!b && (a.kind === 'q' && b.kind === 'q' ? a.no === b.no : a.kind === 'f' && b.kind === 'f' && a.key === b.key)
