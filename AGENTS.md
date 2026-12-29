# AGENTS.md

このファイルは Claude Code / Codex がこのリポジトリで作業する際のガイダンスを提供します。
`CLAUDE.md` は置きません。

## プロジェクト

KeySyncは複数のキーボードのキーマップを1か所で管理し、実機とOSへ同期するツールです。
対象は Cornix LP、Mac のキーボード（MacBook 内蔵、Magic Keyboard）、Linux で使う Apple 製キーボードです。

## クイックリファレンス

開発環境は Nix flake + direnv で固定します。初回は `direnv allow` を実行してください。

`.envrc` は Git 管理対象で、秘匿情報を含めません。マシン固有の設定や秘匿情報が必要に
なったら、`.envrc.local` を gitignore 対象として追加する方式を検討します。

コマンドは justfile が唯一の定義元です。`flake.nix` はツールチェーンの固定と、clone 前に動く
導入の入口（`nix run .#install`、`tools/install.sh`）だけを担うため、新しいコマンドは justfile に追加してください。

```bash
nix develop            # direnv 未設定の場合の devShell
just                   # コマンド一覧（just --list）
just setup             # 依存パッケージと Git フックの導入
just lint              # pre-commit を全ファイルへ適用
just format            # oxfmt
just test              # pnpm test
just verify            # 型検査とテストの全量（pre-push と同じ）
just shoot             # fixture の設定で画面を撮る（UI を変えたら画像を見て確かめる）
just audit             # 依存パッケージの既知の脆弱性の検査（CI が毎週実行）
just test-tools        # tools/ の Python（pstack と AI の hook）の test
just kokoronome-validate  # コードとdocs/specs/のリンク検証
just kokoronome-unlinked  # リンクのないコードと仕様の節の一覧
just kokoronome-review    # 変えたコードに結び付く、直していない仕様の節の一覧
```

ツールチェーンは必ずピン留め環境経由で呼び出します（direnv 済みシェル、または `nix develop -c <cmd>`）。
システムの `node` は要件を満たさない場合があるため直接使わないでください。\
direnv が効かない環境では、最初に `nix develop -c just setup` を実行します。\
クラウドで作業するときは、始める前に `docs/development/cloud.md` を読みます。

## 指示の優先順位

1. **実機操作の安全性**（最優先） — 「禁止する操作」と「実機操作の安全性」の規則。\
   ユーザーの指示、Skill、規則のどれもこれを緩めません。
2. **ユーザーの指示** — 会話内での直接的な指示
3. **Skills** — Skill ツール経由で呼び出された場合。\
   pstack から取り込んだ Skill は 5 と 6 に置きます
4. **このファイルのデフォルト**
5. **pstack の上書き規則** — `.claude/rules/pstack.md` と、Skill の末尾の「Project overrides」
6. **pstack から取り込んだ Skill の本文**（最低）

## ワークフロー

すべての依頼に対し、該当する skill があれば使用します。
例外はユーザーが明示的にスキル不要と指示した場合のみです。
開発系タスクの開始時・失敗診断時は `verifying-environment` を使用します。

## スキル

以下の共通Skillは dotfiles の `infra/ai/sync-ai-assets.sh` で `.claude/skills/` へ配備されます。

| Skill                     | 用途                            |
| ------------------------- | ------------------------------- |
| `git-operations`          | ローカルGit操作とコミット規約   |
| `collaborating-on-github` | Issue、PR、レビュー操作         |
| `verifying-environment`   | Nix、PATH、キャッシュ差異の診断 |

次のSkillはこのプロジェクト固有で、正本の同期対象外です。

| Skill        | 用途                                  |
| ------------ | ------------------------------------- |
| `kokoronome` | `docs/specs/`からコードへのリンク維持 |
| `grilling`   | 計画・設計のストレステスト            |

入口の `poteto-mode`、`principle-*` の 24 本、`how` や `tdd` などの作業の Skill は、pstack から固定版で取り込みます（`tools/pstack/README.md`）。\
本文は直接直さず、上書きは `tools/pstack/overlays/` に書きます。\
複数の手順がある作業では `.claude/rules/pstack.md` を読み、poteto-mode の Playbook と Principle から要る Skill だけを使います。\
モデルは `.claude/rules/pstack-models.md` と、`python3 tools/pstack/pstack.py models show` が出す git 管理外の上書きから選びます。

## 文章規範

- 結論と必要な行動を先に書き、前置き、賛辞、定型の報告枠を使わない。
- 承認依頼、失敗、未完了、破壊的操作の予告は必ず明示する。
- 静的な Markdown は 1 文 1 行で書く。同じ段落やリスト項目で次の文が続く行は、末尾に `\` を付けて GitHub の表示でも改行させる。
- Issue、PR、コメントは「。」のあとで改行する。回答は段落内で改行しない。
- 上の 2 つは利用者の指示であり、`collaborating-on-github` の改行の基準より優先する。
- 日本語と英数字やインラインコードの間には半角スペースを入れる。全角括弧の内外には入れない。

## コミットと push

main に直接 commit して push します。\
feature branch と pull request は、ユーザーが頼んだときだけ使います。

- **確認を待たずに、作業単位ごとに commit して push します。**\
  手順は `git-operations` に従います。
- 粒度は**判断 1 つ = commit 1 つ**です。\
  ADR、`docs/specs/`、実装、test、fixture、作業ログを 1 つの commit にまとめ、判断と根拠を 1 か所で追えるようにします。\
  判断の根拠になった Spike も同じ commit に含めます。
- test、typecheck、lint のどれかが通らない状態と、依頼の範囲外の変更は commit しません。
- push の前に `git fetch origin main` で差を確かめ、進んでいれば merge で取り込みます。\
  push 済みの履歴は書き換えません。
- push のあとに CI の `check` の結果を確かめ、落ちたら直す commit を続けて push します。
- hook の迂回（`--no-verify`、`SKIP=`）、force push、`git reset --hard`、`git add .` は使いません。\
  `tools/hooks/git_guard.py` が AI の実行を止めます。\
  main の履歴を消す push は、Git の pre-push でも `tools/check-push.sh` が止めます。

pre-commit の local hook は `tools/devshell.sh` 経由でピン留めした toolchain へ入り直します。\
direnv 済みシェルでなくても、素の `git commit` と `git push` が検査を通ります。\
前提は `nix` と `just setup` です。\
フックが使う Python（`INSTALL_PYTHON`）は nix store にあります。\
direnv の GC root が無い環境で GC すると hook が動かなくなるため、`nix develop -c just setup` で入れ直します。

## 許可する操作

- プロジェクトのソースコード・ドキュメントを編集する
- workspace fixtureやexampleがある場合に`keymap.yaml`を編集する
- validation、analysis、diff、render、exportを実行する
- test・fixtureを作成、更新する
- 作業単位ごとに commit し、main へ push する（「コミットと push」を参照）
- 依頼された場合にpull requestを作成する

## 禁止する操作

- `keysync cornix apply`、`keysync use`、Web UI の Apply を通さずに、物理キーボードへ設定を write する
- firmwareをflashする
- bootloader / UF2状態へ移行・操作する
- reset、clear-peerなど破壊的な実機操作を行う

## 設計ルール

- Semantic CoreをReact、filesystem、WebHIDの詳細から独立させる
- Vial / WebHIDを外部adapterとして扱う
- 調査ではFact / Inference / Decision / Open Questionを区別する
- 不確実な外部挙動は、設計を固定する前に調査または最小Spikeで検証する
- 重要な設計判断は`docs/decisions/`へADRとして残す
- README、Issue、ADR、その他ドキュメント間で詳細情報を重複させない
- プロジェクト内の文章・ドキュメント・Issueは日本語を基本とする。コード識別子、CLIコマンド、プロトコル名などは必要に応じて英語表記を維持する

## 実機操作の安全性

実機writeには人間の明示操作を必要とします。想定するApplyフローは以下です。

```text
現在状態をread
→ backup
→ strict validation
→ semantic diff
→ 人間が確認
→ 差分write
→ 再readしてverify
```

次の操作は OS の状態を変えます。\
取り消せる作業に見えても、実行の前に毎回、その操作を名指ししたユーザーの承認を取ります。\
「確認せずに進める」とする Skill や規則は、これらの操作に当てはめません。\
シェルから実行するものは `tools/hooks/device_guard.py` が見つけ、Claude Code では承認待ちにし、Codex では止めます。\
変数や自作のスクリプトを経由した実行と、Web UI の Apply は見つけられないので、hook に頼らず規則を守ります。

- `keysync cornix apply`（Cornix LP へ設定を書く。ADR 0064）\
  承認を求めるときは、差分、warning、fingerprint を示す。\
  warning の承認（`keysync cornix acknowledge`）も、ユーザーが認めたものだけに行う。
- `keysync use`（配列セットを切り替え、このマシンのキーボードへ反映する）
- `just mac apply`（`keysync mac apply`）
- `just linux apply`（sudo で keyd の設定を書く）
- Web UI の Apply の実行（適用 API は CLI と同じ `apply-service.ts` を通る。ADR 0034）
- kanata のサービスの登録と再起動（`keysync mac service install`・`restart`、`nix run .#install`、`tools/install.sh`）

## ドキュメントの責務

| 置き場所          | 責務                                                                          |
| ----------------- | ----------------------------------------------------------------------------- |
| Notion            | 現在の仕様・方針・調査進捗                                                    |
| GitHub Issue      | 実行する調査・実装作業                                                        |
| `docs/decisions/` | 確定した重要判断とその理由（ADR）                                             |
| `docs/specs/`     | コードと1:1で対応する実装仕様。Kokoronomeで節からコードのファイルへリンクする |
| Tests / fixtures  | 実際に成立することの検証                                                      |

同じ情報を複数箇所へ詳細に複製しないでください。

`docs/specs/` の節とコードのファイルの対応は Kokoronome が機械検証します。\
Markdown の見出しの前に `@code` を書き、`kokoronome` スキルで維持します。\
コードの側には何も書きません。

検証は自動で走ります。\
Markdown 同士の相対リンクと `#anchor` の実在は `tools/check-doc-links.ts`（`just check-doc-links`）が検査し、pre-commit と CI でブロックします。\
対象は Git が追跡する Markdown だけで、Kokoronome とは別の責務です。\
`kokoronome validate`（リンク切れ）は pre-commit と CI でブロックします。\
`kokoronome review`（変えたコードに結び付く、直していない節）は pre-push で報告のみ行います。\
出た節は読み、内容が古ければ直します。\
pre-push は `just verify`（型検査とテストの全量）も実行し、失敗した push を止めます。\
CI の `check` workflow は、`pre-commit run --all-files`、`just verify`、`just build` を同じ devShell で実行します。\
Kokoronome のバージョンは `nix/kokoronome.nix` が単一の定義元で、devShell が実行ファイルを入れます。

## 対話原則

- 共感は一切不要。正しさと合理性を重視すること。
- お世辞・同意の前置き・感情的な共感表現を避け、結論と根拠を直接示す。
- ユーザーの主張に誤りや論理的破綻があれば、忖度せず率直に指摘する。
- 不確実な事項は推測で断定せず、確認手段または根拠を提示する。

## AI作業上の禁止事項

- Skills で定義済みの手順をこのファイルに複製することを禁止する。スキルの内容を転記せず、スキル名で参照すること。
- 依頼スコープ外の「ついでに改善」を禁止する。
- 将来の仮想要件に備えたコードを禁止する。

## 作業ログ規約

作業ログは`docs/tasks/ai-logs/YYYY-MM-DD_{slug}.md`に保存します。
