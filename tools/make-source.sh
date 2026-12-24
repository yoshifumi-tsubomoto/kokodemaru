#!/bin/sh
# ソースコード一式（zip）を作る。app/・dashboard/・spec/・guide/08・09 を変えたら実行する（先に git add しておく）
#   → kaizou/kokodemaru-source.zip（ホームページの「自分の学校に合わせて直す」から渡すもの）
set -e
cd "$(dirname "$0")/.."
N=kokodemaru; T=$(mktemp -d)
mkdir -p "$T/$N" kaizou
# Git に入れるファイルだけを写す（node_modules などを入れない）
git ls-files -z app dashboard samples spec tools/check.js tools/check-app.mjs guide/05-dashboard.md guide/08-kaizou.md guide/09-kaizou-app.md CLAUDE.md LICENSE NOTICE .gitignore | xargs -0 cp --parents -t "$T/$N"
# zip に入れないページへのリンクは、GitHub のページに向ける
U=https://github.com/yoshifumi-tsubomoto/kokodemaru
sed -i -E "s#\]\((README|tameshi|04-nagare|06-data|07-faq)\.md#]($U/blob/main/guide/\1.md#g" "$T/$N"/guide/*.md
sed -i -E "s#\]\(\.\./docs\)#]($U/tree/main/docs)#g" "$T/$N/app/README.md"
rm -f "kaizou/$N-source.zip"
(cd "$T" && zip -qrX "$OLDPWD/kaizou/$N-source.zip" "$N")
rm -rf "$T"
ls -l "kaizou/$N-source.zip"
