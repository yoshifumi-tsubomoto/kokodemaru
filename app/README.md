# ココデマル 採点アプリ本体

ブラウザだけで動く採点アプリのソースコードです（React・TypeScript・Vite）。公開中のアプリ（[`docs/`](../docs)）は、これを組み立てたものです。

- 使う人は：https://yoshifumi-tsubomoto.github.io/kokodemaru/ を開くだけです。ソースコードはいりません
- 直したい人は：[手引き](../guide/09-kaizou-app.md)・[仕様書](../spec/SPEC-app.md)

```bash
npm ci
npm run dev
```

出てきたアドレスに `?demo` を付けると、架空の答案で試せます。

検査は、上のフォルダで `node tools/check-app.mjs` です。
