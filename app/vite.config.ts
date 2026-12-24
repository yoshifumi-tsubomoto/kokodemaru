import react from '@vitejs/plugin-react'
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

/** 開発時だけ、../samples のPDF（正答例・ダミー答案）を /__samples/ で読めるようにする */
function devSamples(): Plugin {
  const dir = resolve(__dirname, '../samples')
  return {
    name: 'dev-samples',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__samples/', (req, res, next) => {
        const file = resolve(dir, decodeURIComponent((req.url ?? '').replace(/^\//, '').split('?')[0]))
        if (!file.startsWith(dir) || !existsSync(file)) return next()
        createReadStream(file).pipe(res)
      })
    },
  }
}

/** 体験用のダミーのテスト（?demo で開いたときに読み込む）。すべて架空のデータ */
const DEMO_FILES = ['seitourei.pdf', 'kaitouyoushi.pdf', 'dummy-roster.tsv', 'dummy-scan.pdf']

/**
 * ビルドのとき、../samples の体験用のダミーのファイルを demo/ に置く（公開する版で、リンクを開くだけで試せるように）。
 * ファイルがないときは知らせて飛ばす。ネットがなくても開けるようにしまうファイルには入れない（大きいため）
 */
function demoFiles(): Plugin {
  const dir = resolve(__dirname, '../samples')
  return {
    name: 'demo-files',
    apply: 'build',
    generateBundle() {
      for (const name of DEMO_FILES) {
        const file = resolve(dir, name)
        if (!existsSync(file)) { this.warn(`体験用のファイルがありません：samples/${name}（?demo で試せません）`); continue }
        this.emitFile({ type: 'asset', fileName: `demo/${name}`, source: readFileSync(file) })
      }
    },
  }
}

/**
 * ビルドのとき、版ごとの変わったこと（src/changelog.json）を changes.json として置く。
 * 古い版のアプリが「新しい版で何が変わったか」を、切り替える前に読むため（いつも新しいものを読むよう、しまうファイルには入れない）
 */
function changesFile(): Plugin {
  return {
    name: 'changes-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'changes.json', source: readFileSync(resolve(__dirname, 'src/changelog.json')) })
      // この版の番号（公開するとき、前の版を v/<版>/ に残すために読む）
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: pkg.version }) })
    },
  }
}

/**
 * pdf.js が画像の展開に使う WebAssembly（JBIG2 など）を pdfjs/wasm/ に置く。
 * スキャナーによっては手書きを JBIG2 形式でしまうため、これがないと字の一部が表示されない。
 */
function pdfjsWasm(): Plugin {
  const dir = resolve(__dirname, 'node_modules/pdfjs-dist/wasm')
  const PREFIX = '/pdfjs/wasm/'
  return {
    name: 'pdfjs-wasm',
    configureServer(server) {
      server.middlewares.use(PREFIX, (req, res, next) => {
        const file = resolve(dir, decodeURIComponent((req.url ?? '').replace(/^\//, '').split('?')[0]))
        if (!file.startsWith(dir) || !existsSync(file)) return next()
        if (file.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm')
        createReadStream(file).pipe(res)
      })
    },
    generateBundle() {
      for (const name of readdirSync(dir)) {
        if (!/\.(wasm|js)$/.test(name)) continue
        this.emitFile({ type: 'asset', fileName: `pdfjs/wasm/${name}`, source: readFileSync(resolve(dir, name)) })
      }
    },
  }
}

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string }
/** アプリの名前（変えるときは src/appInfo.ts も直す） */
const APP_NAME = 'ココデマル'

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [
    react(), devSamples(), demoFiles(), changesFile(), pdfjsWasm(),
    // ネットがなくても開けるようにする（アプリのファイルをブラウザにしまう）。答案などのデータは、これとは別に IndexedDB に保存する
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: APP_NAME,
        short_name: APP_NAME,
        description: 'テストの採点アプリ。ブラウザで開くだけ。答案は、この端末から出ません。',
        lang: 'ja',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#24292f',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // PDF を読む部品（WebAssembly）や記号の読み取りのモデルも、まとめてしまっておく
        globPatterns: ['**/*.{js,mjs,css,html,wasm,json,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
        // 変わったことの一覧・前の版の一覧は、いつもネットから新しいものを読む
        globIgnores: ['changes.json', 'versions.json', 'version.json', 'demo/**', 'v/**'],
        // 前の版（v/1.6.2/ など）は、それぞれの版のアプリとして開く（この版の画面に置きかえない）
        navigateFallbackDenylist: [/\/v\/\d/],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
    // 記号の読み取りのモデルは、公開する版も ETL文字データベースで学習したもの（2026-12-15 産総研から、配布してよいと回答）
    __GLYPH_ETL__: JSON.stringify(true),
  },
}))
