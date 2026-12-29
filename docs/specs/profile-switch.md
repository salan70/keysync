# 配列セットの切り替え

`keysync use <name>` は、使う配列セットを変え、このマシンのキーボードへ反映します。\
判断は [ADR 0063](../decisions/0063-switch-keymap-profile.md) に、配列セットの形は [profile.md](./profile.md) にあります。

<!-- @code src/cli/use.ts -->

## 計画

`--confirm` が無いときは、次を JSON で出して終わります。\
OS の設定と `keysync.yaml` は変えません。

| 項目          | 内容                                                                      |
| ------------- | ------------------------------------------------------------------------- |
| `from`、`to`  | 今のセットと、切り替え先のセット                                          |
| `target`      | このマシンで反映する機器。書き込み先、差分、診断、検査の結果を持つ        |
| `others`      | ここでは反映しない機器と、内容が変わるか。今のセットが読めなければ `null` |
| `fingerprint` | 確認した内容を表す値                                                      |
| `confirm`     | 同じ対象へ反映するコマンド                                                |

反映する機器は、次のように決めます。

- macOS では、内蔵キーボードの配列か `--layout` に合う `mac-ansi`、`mac-jis`。
- Linux では、`--layout` か、機器のファイルが 1 つだけならそれ。
- 当てはまる機器のファイルが無ければ `target` は `null` で、確認すると指定だけを変えます。

`--config` と `--karabiner` の意味は `mac apply`、`linux apply` と同じです。

次のときは、fingerprint を出さずに 1 で終わります。

- 切り替え先のセットが無い、または読めない
- 配列に error がある。切り替え先のセットを[ルール](./rules.md)で検査した違反も含む
- kanata か keyd が見つからない、または設定の検査が通らない

<!-- @code src/cli/use.ts -->

## 反映

`--confirm <fingerprint>` を渡すと、計画を作り直して fingerprint を比べます。\
一致しなければ何も書きません。

一致すれば、`mac apply`、`linux apply` と同じ手順で反映し、成功した後に `keysync.yaml` を書きます。\
kanata が常駐していないときは、`mac apply` と同じく成功として扱います。

反映か `keysync.yaml` への書き込みに失敗すると、計画を作ったときの設定ファイルへ戻して読み直させ、1 で終わります。\
`keysync.yaml` は前のセットを指したままです。\
書き込む前に止まっていた場合は、戻す操作をしません。

<!-- @code src/workspace/profile-files.ts -->

## 指定の書き換え

`setActiveProfile` は `keysync.yaml` の `profile` だけを変えます。\
コメントとほかの項目は残し、既に同じ名前なら書きません。
