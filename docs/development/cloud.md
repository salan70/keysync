# クラウドで開発する

Claude Code のクラウド（Linux のコンテナ）で、調査から main への push までを進める手順です。\
分担と自動化を選んだ理由は [ADR 0058](../decisions/0058-cloud-development.md) にあります。

## クラウドと Mac の分担

| 作業                                                 | 場所     |
| ---------------------------------------------------- | -------- |
| 実装、テスト、文書、main への push、CI の確認        | クラウド |
| Web UI の画面の撮影と見た目の確認（fixture の設定）  | クラウド |
| kanata の設定の生成と検証（偽の kanata を使う test） | クラウド |
| 実機の read と Apply、WebHID の接続                  | Mac      |
| `just mac apply`、kanata のサービス、実際の打鍵      | Mac      |

Mac での確認が要る変更は、クラウドで push まで済ませ、残る確認の手順を報告に書きます。

## 準備

Nix はコンテナに入っています。\
最初に次を実行すると、ツールチェーン、依存パッケージ、Git フックがそろいます。

```bash
nix develop -c just setup
```

実行を忘れても、devShell に入った時点で Git フックが入り、`pnpm` のコマンドが依存パッケージを補います。\
ただし、devShell に一度も入らずに `git commit` すると検査は走りません。\
何も入っていない状態から devShell に入るまでは、2026-12-29 の実測で約 16 秒でした。

セッションの開始前に済ませるには、クラウド環境のセットアップスクリプトに次を設定します。

```bash
export PATH="/nix/var/nix/profiles/default/bin:$PATH"
if [ -f keysync/flake.nix ]; then
  (cd keysync && nix develop -c just setup) || echo "keysync setup failed" >&2
fi
```

## 画面を撮る

UI を変えたら、変えた画面を撮り、画像を見て確かめます。

```bash
nix develop -c just shoot                              # 全画面
nix develop -c just shoot cornix-keymap --theme dark   # 画面とテーマを選ぶ
nix develop -c just shoot --size 1024x700 --out <dir>  # 大きさと出力先を選ぶ
```

画面の名前は、知らない名前を渡すと一覧で出ます。\
fixture から作った一時 workspace だけを開くので、実機と本物の設定には触れません。\
Playwright はクラウドのコンテナに入っているものを使います。\
Mac で使うときは、`playwright` を入れたディレクトリの `node_modules` を `NODE_PATH` で指します。

## クラウドだけの制約

- **AI の hook が動かないことがある。**\
  プロジェクトのスレッドでは `.claude/settings.json` の hook が動かないので、`git_guard.py` と `device_guard.py` は止めてくれません。\
  `AGENTS.md` の規則を自分で守ります。\
  Git フックはどの環境でも動き、main の履歴を消す push は `tools/check-push.sh` が止めます。
- **コンテナは消える。**\
  作業は commit して push し、途中のメモは最後の返答に書きます。
- **`gh pr` と `gh issue` が使えない。**\
  GitHub の操作には `gh api` を使います。
- **マシン共通の設定がない。**\
  `~/.config/pstack/`、`yomiyasu` などの個人の Skill、`backlog` はないので、リポジトリの既定に従います。
