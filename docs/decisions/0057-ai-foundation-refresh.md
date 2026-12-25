# AI の運用の基盤を更新し、Git と実機操作の hook を足す

状態: 採用

2026-12-25 に、ほかの自分のリポジトリで先に育った運用へ KeySync をそろえた。\
ADR 0055 の「上流の commit」「devin と fable の行」と、ADR 0056 の「範囲外の spawn を止める」「Codex には hook を置かない」を、この ADR で置き換える。

## 背景

- 開発を main への直接の push で進めることにした。\
  PR の画面で差分と CI を見てから取り込む段がなくなるので、手元の hook を迂回した commit や、履歴を壊す操作がそのまま main に届く。
- 実機と OS のキー設定を変える操作は、毎回ユーザーの承認を取る規則だが、守る仕組みは文章だけだった。
- Devin CLI を解約した（Issue #40）。
- モデルの表と照合して spawn を止める hook は、新しいモデルが出るたびに、正しい指定まで止めた。

## 決定

- **pstack の固定を `f99500f` に上げる。** `reframe` と `no-prose` を足し、実行を禁じている Shipping と Autopilot-full の Playbook、上流の README と導入ガイドは取り込みから外す。
- **モデルの表から devin を外し、codex の `high` を astra にする。** 表は既定であり、許可の一覧ではない。\
  Fable は、ユーザーが会話で名指ししたときだけ使う。
- **`spawn_guard.py` は助言だけにする。** provider、model、effort の未指定を知らせ、呼び出しは止めない。
- **シェルの検査を `tools/hooks/bash_guard.py` の 1 つの入口にまとめる。**

| 部品                | 対象                                                                        | 動き                                 |
| ------------------- | --------------------------------------------------------------------------- | ------------------------------------ |
| `nix_path_guard.py` | nix の `path:` 参照                                                         | 拒否                                 |
| `git_guard.py`      | hook の迂回、force push、main の削除、`git reset --hard`、一括の stage      | 拒否                                 |
| `device_guard.py`   | `mac apply`、`linux apply`、kanata のサービスの登録と再起動、導入スクリプト | Claude Code は承認待ち、Codex は拒否 |

- **Codex にも `.codex/hooks.json` を置く。**
- **秘密値の検査を pre-commit に足す。** 公開リポジトリへ直接 push するため、commit の前に止める。
- **CI を `check` の 1 本にまとめる。** 検査の定義元を pre-commit と justfile に絞り、PR にだけコメントしていた `related-gate` の手順は消す（pre-push の報告は残る）。

## 理由

- 実機操作は、規則が「承認を得れば行える」なので、Claude Code では拒否ではなく承認待ち（`permissionDecision: "ask"`）にする。\
  Codex の hook は `ask` に対応せず、そのまま実行してしまうので、拒否する。
- ADR 0056 が Codex の hook を見送った理由は、worktree ごとに信頼の承認が要ることだった。\
  承認しない worktree では hook が飛ばされるだけで作業は止まらず、承認すれば効くので、置くほうがよい。
- `unslop`、`technical-writing`、検証の Skill を作る Skill は、ADR 0055 の理由が変わっていないので取り込まない。

## 影響

- `device_guard.py` は、変数や自作のスクリプトを経由した実行と、Web UI の Apply を見つけられない。\
  うっかりを止めるもので、権限の境界ではない。
- `apply` は `--confirm` がなければ差分を出すだけだが、`AGENTS.md` の規則に合わせて、付けないときも承認待ちにする。
- 確かめたのは、設定に書いた hook のコマンドを同じ入力で動かした結果まで（`tools/hooks/test_bash_guard.py`）。\
  Claude Code の承認画面と、Codex のセッションでの動きは確かめていない。
