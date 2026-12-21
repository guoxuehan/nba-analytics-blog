#!/bin/bash
# Vercel の「Ignored Build Step」。終了コード 0 = ビルドしない、1 = ビルドする。
# デプロイは1回ごとに数十MBの保存容量を使う（無料枠は10GB）。サイトの見た目に関係しない変更ではビルドしない。
#
# article/* seo/* import/* claude/* のブランチは vercel.json の git.deploymentEnabled で
# デプロイそのものを作らない（「キャンセル」のデプロイ・PRへのコメント・通知も出ない）。
# 下のブランチ判定は、その設定が入る前に作られたブランチ向けの予備として残している。

# 記事PR（article/*）はプレビュー不要。記事は Supabase から表示するので、ブランチのプレビューは記事を映さない
if [[ "$VERCEL_GIT_COMMIT_REF" == article/* || "$VERCEL_GIT_COMMIT_REF" == seo/* ]]; then
  echo "記事PRのためビルドしません"
  exit 0
fi

# 編集部の作業ブランチ（claude/*・import/*）のプレビューもビルドしない。
# ビルドのたびに記事ページを作るためにデータベースを読み、Supabase の Disk IO の上限を使い切りかけたため
if [[ "$VERCEL_GIT_COMMIT_REF" == claude/* || "$VERCEL_GIT_COMMIT_REF" == import/* ]]; then
  echo "作業ブランチのためビルドしません（master に入ってからビルドします）"
  exit 0
fi

# 直前のコミットとの差分が、サイトの表示に使わないファイルだけならビルドしない
#   content/  記事の原稿・取材メモ（表示は Supabase から）
#   scripts/ .github/ .claude/ docs/  編集部の自動化と文書
#   data/nfl/  NFL の全プレーの集計。読むのは編集部のスクリプト（scripts/nfl, scripts/newsroom）だけで、
#              サイトの表示には使わない。朝会の「NFL: 全プレーの集計を更新」で毎回デプロイされ、
#              保存容量（無料枠10GB）を使っていたため外す（2026-12-19 に上限到達）
if git rev-parse --verify -q HEAD^ >/dev/null; then
  if git diff --quiet HEAD^ HEAD -- . ':(exclude)content' ':(exclude)scripts' ':(exclude).github' ':(exclude).claude' ':(exclude)docs' ':(exclude)*.md' ':(exclude)data/nfl'; then
    echo "表示に関係しない変更だけのためビルドしません"
    exit 0
  fi
fi

echo "ビルドします"
exit 1
