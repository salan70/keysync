## Project overrides (keysync)

- 対象は `AGENTS.md`、`docs/`、`.claude/rules/`、このリポジトリで書いた Skill（`grilling`）。\
  上の本文の `.cursor/rules/**` と `.cursor/skills/**` は、`.claude/rules/` と `.claude/skills/` に読み替える。
- ADR（`docs/decisions/`）と作業ログ（`docs/tasks/ai-logs/`）は当時の記録なので、削る対象にしない。
- 取り込んだ Skill の本文は削らない。
- 文章の規則を置き換える検査は、既存の入口に足す。\
  `.pre-commit-config.yaml` の hook、`just verify` の test、`.claude/settings.json` の hook のどれかを使う。
- 文章を消すだけの変更と、ablation で決めた削除は、push の前にユーザーに見せる。\
  ablation の席と回数は、役に立つ最小の数にする。
