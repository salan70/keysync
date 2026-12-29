#!/usr/bin/env bash
# pre-push hook: main の push 済みの commit を消す push を拒否する。
# pre-commit が渡す PRE_COMMIT_FROM_REF は、push 先の今の commit を指す。
set -euo pipefail

[[ "${PRE_COMMIT_REMOTE_BRANCH:-}" == refs/heads/main ]] || exit 0

if ! git merge-base --is-ancestor "$PRE_COMMIT_FROM_REF" "$PRE_COMMIT_TO_REF"; then
  {
    echo "main の push 済みの commit（$PRE_COMMIT_FROM_REF）が、この push で消えます。"
    echo "git fetch origin main のあと、git merge origin/main で取り込んでから push してください。"
  } >&2
  exit 1
fi
