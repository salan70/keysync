# KeySync のコマンド定義。
# ツールチェーンは flake.nix が固定し、コマンドはこのファイルが唯一の定義元。
# direnv 済みシェル、または `nix develop -c just <recipe>` で実行する。

# 引数なしで一覧を表示する
default:
    @just --list

# 依存パッケージと Git フックを入れる（clone か worktree の作成のあとに 1 回）
setup: install-git-hooks
    pnpm install --frozen-lockfile

# Git フックを入れる。フックがない clone では、devShell に入ったときにも自動で走る（flake.nix）
install-git-hooks:
    pre-commit install --hook-type pre-commit --hook-type pre-push --hook-type commit-msg

# ツールチェーンのバージョンを表示する
versions:
    @node --version
    @pnpm --version
    @kokoronome --version

# すべての検証を実行する（pre-commit 全体）
lint:
    pre-commit run --all-files

# TypeScript / JavaScript を lint する
lint-ts:
    oxlint --ignore-pattern '.direnv/**' --ignore-pattern '.claude/skills/**' --ignore-pattern '.claude/agents/**' --ignore-pattern '.agents/**' --ignore-pattern 'tools/pstack/upstream/**' .

# .direnv（flake inputs）と vendor 資産（.claude/skills、.claude/agents、.agents、tools/pstack/upstream）は対象外。
# pre-commit 側の exclude と範囲を揃えている。
[doc('Markdown を lint する')]
lint-md:
    markdownlint-cli2 "**/*.md" "!.direnv/**" "!node_modules/**" "!.claude/skills/**" "!.claude/agents/**" "!.agents/**" "!tools/pstack/upstream/**"

# 日常の起動はこれだけ。GitHub Pages では配布しない（ADR 0033）。
[doc('Web UI をビルドしてローカルサーバーで開く（http://127.0.0.1:5178/）')]
ui:
    pnpm build
    pnpm exec tsx src/server/main.ts

# ローカル開発サーバーを起動する
dev:
    pnpm dev

# 例: just shoot cornix-keymap mac-jis-overview --theme dark --out /tmp/shots
# 実機と本物の workspace には触れない。Playwright が要る（クラウドには導入済み。docs/development/cloud.md）
[doc('fixture の設定で画面を撮る（引数なしで全画面）')]
[positional-arguments]
shoot *ARGS:
    pnpm build
    pnpm exec tsx tools/shoot-ui.ts "$@"

# production buildを作成する
build:
    pnpm build

# CLIを実行する
[positional-arguments]
keysync *ARGS:
    pnpm run keysync -- "$@"

# workspaceは$KEYSYNC_WORKSPACE。設定していれば --workspace も --layout も要らない。
[doc('MacBook内蔵キーボードの設定を扱う（例: just mac apply）')]
[positional-arguments]
mac *ARGS:
    pnpm run keysync -- mac "$@"

# 適用は keyd へ行い、書き込みと reload で sudo のパスワードを求める（ADR 0042）。
[doc('Linux で使う Apple 製キーボードの設定を扱う（例: just linux apply）')]
[positional-arguments]
linux *ARGS:
    pnpm run keysync -- linux "$@"

# .claude/skills、.claude/agents、.agents、tools/pstack/upstream は正本からコピーした vendor 資産のため整形しない。
# 整形すると正本との差分が生まれ、再同期のたびに衝突する。
[doc('コードを整形する')]
format:
    oxfmt --write . '!.claude/skills/**' '!.claude/agents/**' '!.agents/**' '!tools/pstack/upstream/**'

# 型を検査する
typecheck:
    pnpm typecheck

# テストを実行する
test:
    pnpm test

# UI の構造 snapshot（src/ui/components/__snapshots__）を更新する。差分をレビューしてから commit する
test-update-snapshots:
    node --test --test-update-snapshots "src/**/*.test.ts"

# I-027 Spike の計測。SPIKE_PW_DIR と PLAYWRIGHT_BROWSERS_PATH が要る（spikes/i-027-visual-regression/README.md）
[positional-arguments]
spike-visual-regression *ARGS:
    node spikes/i-027-visual-regression/measure.mjs "$@"

# tools/ の Python（pstack と AI の hook）のテストを実行する。devShell の外の python3 で動く
test-tools:
    python3 -m unittest discover -s tools -p 'test_*.py'

# コードと docs/specs/ のリンク切れを検証する
kokoronome-validate:
    kokoronome validate

# リンクのないコードと仕様の節を一覧にする
kokoronome-unlinked:
    kokoronome unlinked

# origin/main からの変更に結び付いているのに、直していない仕様の節を一覧にする（報告だけで失敗しない）
kokoronome-review:
    kokoronome review --base origin/main

# Markdown 同士の相対リンクと #anchor の実在を検査する
check-doc-links:
    pnpm exec tsx tools/check-doc-links.ts

# 依存パッケージの既知の脆弱性を調べる（CI が毎週実行する）
audit:
    pnpm audit

# 型検査とテストを全量で実行する（pre-push と同じ）
verify: typecheck test test-tools
