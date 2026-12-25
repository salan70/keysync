# pstack のモデルの割り当て

作業の難しさでレベル（`high`、`mid`、`low`）を選び、そのレベルの effort の範囲から effort を選ぶ。\
メインのモデルはユーザーがスレッドの開始時に選ぶので、この表では決めない。

## 表

書式は `レベル=モデル (effort の下限-上限, *既定)`。

```text
claude: high=opus (low-high, *medium), mid=sonnet (low-high, *medium), low=haiku (low-max, *medium)
codex: high=astra (low-high, *medium), mid=terra (low-high, *medium), low=luna (low-max, *xhigh)
ui: thread
implement: thread
```

- 版を書かないモデル名（opus、sonnet、astra など）は、その系統の最新版を指す。\
  T3 Code では、スレッドごとに 1 回 `orchestrator_capabilities` の `search` に系統名を渡して解決する。
- 表は各レベルの既定で、許可の一覧ではない。\
  ユーザーが表にないモデルを名指ししたら、置き換えずにそのまま使い、effort をその provider の値で明示する。
- claude の `high` は opus だけにする。\
  Fable（`fable`、`claude-fable-*`）は、ユーザーが会話で名指ししたときだけ使う。
- `ui` と `implement` は、UI の作業と実装の委譲を動かす provider を決める行で、`thread` はスレッドの provider を指す。
- effort の option の名前は provider ごとに違う。\
  Claude は `effort`、Codex は `reasoningEffort`（`spawn_agent` では `reasoning_effort`）に値を渡す。

## provider の選び方

- provider は、スレッドを始めたモデルの provider とする（Claude Code は claude、Codex は codex）。\
  委譲先は、渡された provider のまま動く。
- もう一方の provider は、ユーザーが会話で指示したとき、または上書きが `provider`、`ui`、`implement` を変えるか `cross-provider: on` にしたときだけ使う。
- 選んだ provider の利用枠が尽きたら、そのことを 1 行で伝えて止まる。\
  ユーザーの指示なしに、もう一方の provider へ替えない。

## 上書き

上書きは 2 枚あり、どちらも git 管理外に置く。

| 置き場所                                          | 効く範囲                                       |
| ------------------------------------------------- | ---------------------------------------------- |
| `~/.config/pstack/pstack-models.md`               | このマシンのすべてのリポジトリ                 |
| git の共通ディレクトリの `pstack-models.local.md` | このリポジトリ（すべての worktree が共有する） |

上書きの行は、この表の同じ名前の行を丸ごと置き換える。\
優先順位は、会話でのユーザーの選択、リポジトリの上書き、マシン共通の上書き、この表の順とする。\
Claude Code では SessionStart の hook が両方の中身を文脈に足し、ほかの agent は `python3 tools/pstack/pstack.py models show` で表示する。

## レベルの選び方

- `high`: 設計、見た目が決まっていない UI、原因の分からない不具合、判断と文章、パネルとレビュー。
- `mid`: 決まった仕様への実装と修正、決まった仕様の UI。
- `low`: 位置の調査、検証の実行、機械的な書き換え、仕様で決まりきった小さな実装（ファイル、振る舞い、受け入れのコマンドが決まっているもの）。

役割を名指しする pstack の Skill（arena の runner、swarm の worker など）も、同じ基準で当てる。\
判断の役割は `high`、コードの作業は `mid`、定型のファンアウトは `low` にする。

## effort の選び方

既定の値から始める。\
原因が分からない、影響が広い、前に失敗した、判断の幅が大きいときは 1 段上げる。\
手順が決まっている、差分が小さい、安い再試行のときは 1 段下げる。

範囲の上限で足りなければ、範囲を越えずにレベルを上げる。\
委譲するときは、既定から動かした理由を 1 行で書く（「effort: high、1 回失敗したため」）。
