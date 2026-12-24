# アイコンのもと

ココデマルのアイコン（赤からピンクのグラデーションの地に、白い〇と✓。左上に光の点）のもとの絵です。

| ファイル | 形 | ここから作るもの |
|---|---|---|
| `icon.svg` | 角丸。ふちの線あり | `public/favicon.svg`・`public/icons/icon-192.png`・`icon-512.png` |
| `full.svg` | 四角いっぱい。ふちの線なし。光の点を内側に寄せた | `public/icons/maskable-512.png`（丸く切り抜かれる）・`apple-touch-icon.png`（iPhone が角を丸くする） |

## 直したいとき

1. `icon.svg` と `full.svg` の両方を、同じように直す（色は `<radialGradient id="bg">` の3つの色）
2. `full.svg` の〇・✓・光の点は、中心から 40% の円（512px で半径 205px）の中に入れる。外に出ると、丸く切り抜かれたときに欠ける
3. `app` フォルダで次を動かす（書き出しの道具は、そのときだけ入れる）

```
npm install --no-save @resvg/resvg-js@2
node icon-source/render.mjs
```

4. `public/` の5つのファイルが新しくなる。開発用のサーバーで確かめる
