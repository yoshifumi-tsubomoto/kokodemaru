// 採点アプリ全体で使うデータ型

export interface Rect { x: number; y: number; w: number; h: number }

/** 切り抜きの余白（ポイント）。枠からはみ出した書き込みも見えるように、上下左右に約2mm広く切り抜く */
export const CROP_MARGIN = 6

/** PDFから取り出した文字（座標はPDFのポイント単位、左上原点） */
export interface TextItem {
  str: string
  x: number
  y: number // 文字の上端
  w: number
  h: number
  font: string
}

/** 記号／理科用語（AIの読み取りで採点を手伝う）／説明（AIが採点基準に照らして評価を手伝う）／手採点 */
export type QuestionKind = 'symbol' | 'term' | 'explain' | 'manual'

/** 説明問題の採点の要素（「温度が上がる」1点 など）。ng は「書いていたら0点にする誤り」（「水が逆流する」など）、deduct は「当てはまれば引く点」（「漢字の間違い」1点 など）。どちらも points は使わない */
export interface RubricItem { text: string; points: number; ng?: boolean; deduct?: number }

/** 点を足す要素か（0点にする誤り・減点ではない） */
export const isGoodItem = (r: RubricItem) => !r.ng && !r.deduct

/** 理科用語の問題の採点のしかた */
export interface TermRule {
  /** 別解（これと同じなら〇） */
  alts: string[]
  /** 読み（ひらがな）。入れておくと、ひらがな・カタカナで書いた答えも〇にする。空なら漢字で書いたものだけ〇 */
  kana: string
  /** 単位（「N」「Pa」など）。入れておくと、数字だけ合っていて単位がない答えを、△候補（配点−1点）にする */
  unit?: string
}

export type Viewpoint = 'knowledge' | 'thinking' // 知識・技能 / 思考・判断・表現

export interface Question {
  /** 通し番号 */
  no: number
  /** 解答欄（テンプレート座標＝PDFポイント） */
  answerRect: Rect
  /** 通し番号の欄 */
  numberRect: Rect
  viewpoint: Viewpoint
  /** 正答例の文字（ラベル「図1」「①」などを除いたもの） */
  answer: string
  kind: QuestionKind
  /** 記号問題の選択肢の候補 */
  choices: string[]
  /** 解答欄の中に印刷された文字（小問の記号「B」「②」など）。白紙の解答用紙を読み込んで解析したときだけ分かる。AI に渡す画像ではここを白く消す */
  printed?: PrintedText[]
  /** 記号を順不同で複数答える問題の採点：all＝完答（全部合って〇）、partial＝合っている数に応じて部分点。未設定は完答 */
  multiScoring?: 'all' | 'partial'
  /** 説明問題の採点基準（要素ごとの配点） */
  rubric?: RubricItem[]
  /** 説明問題の点の付け方：all＝すべての要素が書けているときだけ配点どおり（部分点なし）、partial＝書けている要素の配点を足す。未設定は partial */
  rubricScoring?: 'all' | 'partial'
  /** よくある減点を、まとめて入れる表で先生が確かめた（それからは、自動のはじめのチェックを使わず、入っているとおりに出す） */
  deductsReviewed?: boolean
  /** 大問・小問（解答用紙の印刷の文字と罫線から求めたもの。問題用紙の問題文を結びつけるのに使う） */
  section?: { daimon: number; shomon: number }
  /** 小問の問題文（問題用紙から読み込んだもの。直せる）。説明問題の採点基準づくりと評価で Gemini に渡す */
  questionText?: string
  /** 理科用語の問題の採点のしかた（未設定なら正答と同じものだけ〇） */
  term?: TermRule
  /** AI の自信ありを当てにしない（自信ありの候補が先生の採点とよく食い違う問題。まとめて選ぶ・自動採点の対象から外す） */
  aiDistrust?: boolean
  /** 採点画面の正答例に、手書きの見本（図やグラフの正答）を出す */
  useHandKey?: boolean
  points: number
}

/** 解答欄の中に印刷された文字と、その位置（テンプレート座標＝PDFポイント） */
export interface PrintedText extends Rect { text: string }

/** 解答欄以外の欄：組・番・氏名（答案と生徒の対応の確認用）、点数（返却時に合計点を書く場所） */
export type FieldKey = 'cls' | 'num' | 'name' | 'score'

export const FIELD_LABELS: Record<FieldKey, string> = { cls: '組', num: '番', name: '氏名', score: '点数' }

export interface Template {
  pageWidth: number
  pageHeight: number
  /** 外枠の四隅（PDFポイント）。答案の位置補正の基準 */
  frame: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }]
  questions: Question[]
  /** 白紙の解答用紙を読み込んだ（解答欄に印刷された記号の位置が分かっている） */
  blankLoaded?: boolean
  /** 白紙の解答用紙のページの画像があり、正答例と線の位置が合っている（AI に渡す画像を、白紙と比べて生徒の字だけにする） */
  blankDiff?: boolean
  /** 白紙と正答例の線の合い方（0〜1） */
  blankMatch?: number
  /** 大問の前置き（実験の説明など。問題用紙から読み込んだもの。大問の番号 → 文） */
  intros?: Record<number, string>
  /** 組・番・氏名・点数の欄（見つからなかったものは未設定。画面で描ける） */
  fields?: Partial<Record<FieldKey, Rect>>
  /** 手書きの見本（図やグラフの正答を書いた解答用紙のスキャン）を読み込んだ */
  handKey?: boolean
  /** スキャンした正答例（文字のデータがない）から作った。通し番号は罫線の並び順で付けた */
  scanned?: boolean
  /** スキャンの向きを直すために、時計回りに回す回数（90°単位）。答案のスキャンにも同じだけ回す */
  rotation?: number
}

/** 切り抜きに関わる範囲だけを並べた文字列。これが変わったら答案の切り抜きを作り直す */
export function cropSignature(t: Template): string {
  const r = (x?: Rect) => (x ? [x.x, x.y, x.w, x.h].map(v => v.toFixed(1)).join(',') : '-')
  return [
    ...t.questions.map(q => `${q.no}:${r(q.answerRect)}`),
    ...(['cls', 'num', 'name', 'score'] as FieldKey[]).map(k => `${k}:${r(t.fields?.[k])}`),
  ].join(';')
}
