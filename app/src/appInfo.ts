// アプリの名前・版など（名前を変えるときは、ここと vite.config.ts の manifest を直す）
export const APP_NAME = 'ココデマル'
/** 名前に添える一行 */
export const APP_TAGLINE = 'ブラウザで開くだけ。答案は、この端末から出ません。'
export const APP_VERSION = __APP_VERSION__
export const BUILD_DATE = __BUILD_DATE__
/** 記号の読み取りのモデルを、ETL文字データベースの手書き文字も使って学習したか（出典 ETL_CREDIT を画面に出す） */
export const GLYPH_ETL = __GLYPH_ETL__

/** 使っている部品と、その使用許諾（著作権の表示） */
export const LICENSES: { name: string; license: string; url: string }[] = [
  { name: 'React / React DOM', license: 'MIT', url: 'https://github.com/facebook/react' },
  { name: 'PDF.js (pdfjs-dist)', license: 'Apache-2.0', url: 'https://github.com/mozilla/pdf.js' },
  { name: 'pdf-lib', license: 'MIT', url: 'https://github.com/Hopding/pdf-lib' },
  { name: 'ExcelJS', license: 'MIT', url: 'https://github.com/exceljs/exceljs' },
  { name: 'fflate', license: 'MIT', url: 'https://github.com/101arrowz/fflate' },
  { name: 'Anthropic TypeScript SDK', license: 'MIT', url: 'https://github.com/anthropics/anthropic-sdk-typescript' },
  { name: 'Workbox', license: 'MIT', url: 'https://github.com/GoogleChrome/workbox' },
]

/** ETL文字データベースの出典（ETL で学習したモデルを使うときに表示する） */
export const ETL_CREDIT = 'Electrotechnical Laboratory, Japanese Technical Committee for Optical Character Recognition, ETL Character Database, 1973-1984'
