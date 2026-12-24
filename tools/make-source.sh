#!/bin/sh
# 生徒ダッシュボードのソースコード一式（zip）を作る。dashboard/・spec/・guide/08 を変えたら実行する
#   → kaizou/kokodemaru-dashboard-source.zip（ホームページの「自分の学校に合わせて直す」から渡すもの）
set -e
cd "$(dirname "$0")/.."
N=kokodemaru-dashboard; T=$(mktemp -d)
mkdir -p "$T/$N/tools" "$T/$N/guide" kaizou
cp -r dashboard spec CLAUDE.md LICENSE NOTICE "$T/$N/"
cp tools/check.js "$T/$N/tools/"
cp guide/05-dashboard.md guide/08-kaizou.md "$T/$N/guide/"
rm -f "kaizou/$N-source.zip"
(cd "$T" && zip -qrX "$OLDPWD/kaizou/$N-source.zip" "$N")
rm -rf "$T"
ls -l "kaizou/$N-source.zip"
