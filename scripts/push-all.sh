#!/usr/bin/env bash
# 记分本：一次把提交同步推送到 GitHub 与 Gitee
#
# 用法（在任意目录执行均可，脚本会自动切到仓库根目录）：
#   bash scripts/push-all.sh              # 推送当前分支到两边
#   bash scripts/push-all.sh main         # 推送指定分支
#   bash scripts/push-all.sh main --tags  # 额外参数原样传给 git push
#
# 原理：git 的远端 "all" 配了两个 pushurl（GitHub + Gitee），
#       git push all 会依次推送到两个地址，一次更新两边。
# 远端配置只存在本地 .git/config，不随仓库同步，
# 所以脚本先幂等修复 origin / gitee / all 三个远端，再执行推送；
# 换电脑或重新 clone 后直接跑本脚本即可。
#
# 需要更换仓库地址时，用环境变量覆盖：
#   GITHUB_URL=... GITEE_URL=... bash scripts/push-all.sh

set -euo pipefail

GITHUB_URL="${GITHUB_URL:-https://github.com/jason6515/scoring-miniapp.git}"
GITEE_URL="${GITEE_URL:-git@gitee.com:jasonzhong1996/scoring-miniapp.git}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

ensure_remote() {
  local name="$1" url="$2"
  if git remote get-url "$name" >/dev/null 2>&1; then
    git remote set-url "$name" "$url"
  else
    git remote add "$name" "$url"
  fi
}

# origin = GitHub，gitee = Gitee
ensure_remote origin "$GITHUB_URL"
ensure_remote gitee "$GITEE_URL"

# all：url 指向 GitHub（供 fetch 用），pushurl 依次为 GitHub、Gitee
if ! git remote get-url all >/dev/null 2>&1; then
  git remote add all "$GITHUB_URL"
else
  git remote set-url all "$GITHUB_URL"
fi
# 先清空再重建，重复执行也只会保留这两条 pushurl
git config --unset-all remote.all.pushurl >/dev/null 2>&1 || true
git remote set-url --add --push all "$GITHUB_URL"
git remote set-url --add --push all "$GITEE_URL"

echo "==> git push all 将依次推送到："
git remote -v | grep -E '^all[[:space:]]' | grep '(push)' || true

if [ "$#" -gt 0 ]; then
  git push all "$@"
else
  git push all
fi

# 刷新本地记录（origin/main、gitee/main、all/main），避免 git status 仍显示 ahead
git fetch --all --prune --quiet || true
