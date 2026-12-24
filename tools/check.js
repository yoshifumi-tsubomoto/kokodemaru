// 直した生徒ダッシュボードの検査。使い方：node tools/check.js
// 確かめるもの：文法／先生だけの処理／生徒の処理の本人確認／画面が呼ぶ処理があるか／書いてはいけないもの
// 画面の動きと保存は確かめられません。テスト用のダッシュボードで試してください。
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..', 'dashboard'), read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
let bad = 0;
const ok = (m) => console.log('○ ' + m), ng = (m) => { bad++; console.log('× ' + m); };
const code = read('Code.js'), pages = { 'admin.html': read('admin.html'), 'student.html': read('student.html') };

try { new vm.Script(code, { filename: 'Code.js' }); ok('Code.js の文法'); } catch (e) { ng('Code.js の文法：' + e.stack.split('\n').slice(0, 5).join(' / ')); }
for (const [name, html] of Object.entries(pages)) {
  try {
    [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].forEach((m) => new vm.Script(m[1].replace(/<\?!?=[\s\S]*?\?>/g, 'null'), { filename: name }));
    ok(name + ' の文法');
  } catch (e) { ng(name + ' の文法：' + e.stack.split('\n').slice(0, 5).join(' / ')); }
}

const heads = [...code.matchAll(/^function (\w+)\([^)]*\)\s*\{/gm)], fns = {}, dup = [];
heads.forEach((m, i) => { if (fns[m[1]] !== undefined) dup.push(m[1]); fns[m[1]] = code.slice(m.index + m[0].length, i + 1 < heads.length ? heads[i + 1].index : undefined); });
dup.length ? ng('同じ名前の関数が2つあります：' + dup.join('、')) : ok('関数の名前の重なりなし');

const open = Object.keys(fns).filter((n) => !n.endsWith('_') && n !== 'doGet');
const admin = open.filter((n) => n.startsWith('admin')), rest = open.filter((n) => !n.startsWith('admin'));
const a = admin.filter((n) => !/^\s*assertTeacher_\(\)/.test(fns[n]));
a.length ? ng('最初の行に assertTeacher_() がありません：' + a.join('、')) : ok('先生だけの処理（' + admin.length + '個）');
const r = rest.filter((n) => !/^\s*(const|let|var) \w+ = (viewer_\(|me_\(\))/.test(fns[n]));
r.length ? ng('最初の行で、だれかを確かめていません（viewer_ か me_。内部用なら名前の最後に _ を付ける）：' + r.join('、')) : ok('生徒の処理の本人確認（' + rest.length + '個）');

const called = [...new Set(Object.values(pages).flatMap((h) => [...h.matchAll(/\bcall\('(\w+)'/g)].map((m) => m[1])))], none = called.filter((n) => !open.includes(n));
none.length ? ng('画面が呼ぶ処理が Code.js にありません：' + none.join('、')) : ok('画面が呼ぶ処理（' + called.length + '個）');

const mails = [...new Set([...(code + Object.values(pages).join('')).matchAll(/[\w.+-]+@[\w-]+(\.[a-z]{2,})+/g)].map((m) => m[0]))].filter((m) => !/@example\.(com|invalid)$/.test(m));
mails.length ? ng('メールアドレスが書いてあります（消してください）：' + mails.length + '件') : ok('メールアドレスなし');
/"access": "DOMAIN"/.test(read('appsscript.json')) ? ok('公開の範囲（学校のドメイン内）') : ng('appsscript.json の公開の範囲が変わっています（"DOMAIN" に戻す）');
console.log(bad ? '\n× が ' + bad + ' 件あります' : '\nすべて ○ です。テスト用のダッシュボードで動きを試してください。');
process.exit(bad ? 1 : 0);
