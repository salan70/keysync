# 実装仕様

コードと1:1で対応する実装仕様を置きます。\
Kokoronomeで節からコードのファイルへリンクし、リンク切れをCIで検出します。\
内容がコードと合っているかは、変更のたびに人かAIが読んで確かめます。

## Notion・ADRとの使い分け

| 置き場所          | 責務                                                 |
| ----------------- | ---------------------------------------------------- |
| Notion            | 現在の仕様・方針・調査進捗（プロダクト観点の全体像） |
| `docs/decisions/` | 確定した重要判断とその理由（ADR、更新しない記録）    |
| `docs/specs/`     | コードと対応する実装仕様（コードと同時に更新する）   |

同じ内容をNotionと`docs/specs/`へ詳細に複製しないでください。`docs/specs/`には
実装の振る舞い・入出力・制約など、コードと突き合わせて検証できる粒度だけを書きます。

## リンクの張り方

見出しの直前に`@code`でファイルを書きます。\
リンクはファイル単位で、シンボルは指定できません。\
コードの側には何も書きません。

```md
<!-- @code src/core/validation/layer.ts -->

## Layer Reachability

Baseレイヤーから到達できないレイヤーを検出する。
```

## 運用

```bash
just kokoronome-validate  # リンク切れの検証（CIでも実行）
just kokoronome-unlinked  # リンクのないコードと節の一覧
just kokoronome-review    # origin/mainから変えたコードに結び付く、直していない節の一覧（pre-pushでも報告）
```

対象のファイルは`kokoronome.config.json`で決めます。\
書き方の詳細は`kokoronome docs show linking`で読めます。
