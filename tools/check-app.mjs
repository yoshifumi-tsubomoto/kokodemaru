// 直した採点アプリ本体（app/）の検査。使い方：node tools/check-app.mjs
// 確かめるもの：外への通信／書いてはいけないもの／テスト／点検／組み立て
// 画面の動きは確かめられません。npm run dev の ?demo（架空の答案）で試してください。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');
let bad = 0;
const ok = (m) => console.log('○ ' + m), ng = (m) => { bad++; console.log('× ' + m); };
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.(tsx?|jsx?|css|html)$/.test(e.name) ? [join(d, e.name)] : []));
const list = [...files(join(app, 'src')), join(app, 'index.html')];

// 書いてよいアドレス：Gemini を開くリンクと、部品の一覧（appInfo.ts の GitHub）だけ
const hosts = new Set(), sends = new Set(), secret = new Set();
for (const f of list) {
  const s = readFileSync(f, 'utf8'), name = relative(app, f);
  for (const m of s.matchAll(/(?:https?|wss?):\/\/([\w.-]+)/g)) {
    if (m[1] === 'gemini.google.com' || m[1] === 'www.w3.org' || (m[1] === 'github.com' && name.endsWith('appInfo.ts'))) continue;
    hosts.add(`${m[1]}（${name}）`);
  }
  if (/XMLHttpRequest|WebSocket|EventSource|sendBeacon|method:\s*['"](POST|PUT)/.test(s)) sends.add(name);
  if (/sk-ant-[\w-]{12,}|AIza[\w-]{20,}/.test(s)) secret.add(`キー（${name}）`);
  for (const m of s.matchAll(/[\w.+-]+@([\w-]+\.)+[a-z]{2,}/g)) if (!/@(\w+\.)?example\./i.test(m[0]) && !/@(2x|3x)\./.test(m[0])) secret.add(`メールアドレス（${name}）`);
}
hosts.size ? ng('新しい外のアドレスがあります。答案を外に送らないか確かめてください：' + [...hosts].join('、')) : ok('外のアドレスは増えていない');
sends.size ? ng('外に送る処理があります：' + [...sends].join('、')) : ok('外に送る処理は増えていない');
secret.size ? ng('書いてはいけないものがあります：' + [...secret].join('、')) : ok('キー・メールアドレスなし');

if (!existsSync(join(app, 'node_modules'))) ng('部品がまだ入っていません。app/ で npm ci を実行してから、もう一度');
else for (const [name, cmd] of [['テスト', 'npx vitest run'], ['点検', 'npm run lint'], ['型の確かめと組み立て', 'npm run build']]) {
  const r = spawnSync(cmd, { cwd: app, shell: true, encoding: 'utf8' });
  if (r.status === 0) ok(name); else ng(name + '\n' + (r.stdout + r.stderr).split('\n').slice(-40).join('\n'));
}
console.log(bad ? `\n× が ${bad} 件あります` : '\nすべて ○ です。?demo（架空の答案）で動きを試してください。');
process.exit(bad ? 1 : 0);
