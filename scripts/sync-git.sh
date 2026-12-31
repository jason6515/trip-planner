#!/usr/bin/env bash
# 一键同步 trip-planner 到 GitHub 与 Gitee
#
# 用法：
#   bash scripts/sync-git.sh                # 推送当前分支到两边
#   bash scripts/sync-git.sh "提交说明"      # 先提交全部改动，再推到两边
#
# 配置说明：
#   origin  -> GitHub
#   gitee   -> Gitee
#   all     -> 同时推 GitHub + Gitee，日常直接 git push all 即可

set -euo pipefail

GITHUB_URL="https://github.com/jason6515/trip-planner.git"
GITEE_URL="https://gitee.com/jasonzhong1996/trip-planner.git"

cd "$(dirname "$0")/.."

# Windows 下经过代理时 schannel 会 502，统一走 openssl
git config http.sslBackend openssl
# 允许不带参数 push 当前分支到同名分支
git config push.default current

ensure_remote() {
    local name="$1" url="$2"
    if git remote get-url "$name" >/dev/null 2>&1; then
        git remote set-url "$name" "$url"
    else
        git remote add "$name" "$url"
    fi
}

ensure_remote origin "$GITHUB_URL"
ensure_remote gitee "$GITEE_URL"

# all：一个远程、两个推送地址。重建以保证地址始终正确
if git remote get-url all >/dev/null 2>&1; then
    git remote remove all
fi
git remote add all "$GITHUB_URL"
git remote set-url --add --push all "$GITHUB_URL"
git remote set-url --add --push all "$GITEE_URL"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
MSG="${1:-}"

if [ -n "$MSG" ]; then
    git add -A
    if git diff --cached --quiet; then
        echo "没有待提交的改动，直接推送。"
    else
        git commit -m "$MSG"
    fi
elif [ -n "$(git status --porcelain)" ]; then
    echo "还有未提交的改动，请带上提交说明再运行：" >&2
    echo "  bash scripts/sync-git.sh \"提交说明\"" >&2
    exit 1
fi

echo "推送 $BRANCH 到 GitHub 与 Gitee ..."
FAILED=""
for remote in origin gitee; do
    ok=0
    for attempt in 1 2 3; do
        if GIT_TERMINAL_PROMPT=0 git push "$remote" "$BRANCH"; then
            ok=1
            break
        fi
        echo "$remote 推送失败（第 $attempt 次），稍后重试..." >&2
        sleep 2
    done
    if [ "$ok" -eq 0 ]; then
        FAILED="$FAILED $remote"
    fi
done

if [ -n "$FAILED" ]; then
    echo "以下远程推送失败：$FAILED，网络恢复后再运行一次本脚本即可。" >&2
    exit 1
fi
echo "完成：GitHub 与 Gitee 已同步。"
