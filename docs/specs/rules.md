# 配列のルール

利用者が決めた条件を `rules.ts` に書き、配列セットを検査します。\
判断は [ADR 0062](../decisions/0062-keymap-rules.md) にあります。

<!-- @code src/rules/kit.ts -->

## 書き方

workspace の直下に `rules.ts` を置き、`keysync/rules` の部品を使います。

```ts
import { assigned, defineRules, differentHands, letters } from "keysync/rules";

export default defineRules([
  {
    name: "letters-on-base",
    severity: "error",
    check: assigned(letters, { layer: "base" }),
  },
  { name: "enter-and-delete", check: differentHands("enter", "bspace") },
]);
```

| 項目       | 値                                                                    |
| ---------- | --------------------------------------------------------------------- |
| `name`     | 英小文字、数字、`-`。診断の code は `rules/<name>` になる             |
| `severity` | `error` は反映を止める。既定の `warning` は知らせる                   |
| `devices`  | 検査する機器の id。省くと、設定のある機器すべて                       |
| `check`    | 1 台ぶんの配列（`Keymap`）を受け取り、違反（`Violation[]`）を返す関数 |

| 部品                             | 条件                                                     |
| -------------------------------- | -------------------------------------------------------- |
| `assigned(対象, { layer })`      | すべてが割り当ててある。`layer` を書けば、そのレイヤーに |
| `sameLayer(対象)`                | すべてを、同じ 1 つのレイヤーで押せる                    |
| `notOn(対象, { finger, hand })`  | 指定した指や手に置かない                                 |
| `differentHands(1 つ目, 2 つ目)` | 同じレイヤーでは、左右の別の手に置く                     |
| `find(keymap, 対象)`             | 割り当てたキーを返す。自分で `check` を書くときに使う    |

対象は `"enter"`、`"cmd+shift+4"`、`{ action: "名前" }` のどれかです。\
修飾キーは `ctrl`、`shift`、`opt`、`cmd` で、左右を区別しません。\
無いキー、レイヤー、ショートカットを書くと、書き間違いとして止まります。

<!-- @code src/rules/keymap.ts -->

## ルールが受け取る配列

`Keymap` の `keys` は、位置と押し方ごとに 1 件です。\
割り当てを書いていない位置には、その機器の既定の動作が入ります。

- `finger` は `thumb`、`other`、`dial` です。\
  Mac と Linux では、スペースとその左右の ⌘、英数、かなを親指とします。
- `hand` は、Mac と Linux では長押しの判定と同じ表で決めます。\
  esc や F キーのように手が決まらないキーには付きません。
- レイヤーの切り替えなど、キーの名前で表せない割り当てには `key` がありません。

<!-- @code src/rules/run.ts -->
<!-- @code src/rules/sandbox.ts -->

## 動かし方

型を検査してから、別のプロセスで動かします。\
ルールの中からは、ファイル、通信、環境変数、時刻、乱数に届きません。\
`import` できるのは `keysync/rules` だけです。\
5 秒で終わらなければ止めます。

次のときは、すべての機器に error の `rules/failed` を 1 件ずつ出します。

- 型の誤りや例外がある
- 時間内に終わらない
- 配列セットの無い workspace に `rules.ts` がある

<!-- @code src/cli/lint.ts -->

## 検査する場面

| 場面                                    | error のとき     | warning のとき                |
| --------------------------------------- | ---------------- | ----------------------------- |
| `keysync lint`                          | 1 で終わる       | 出力に載せる                  |
| `keysync profile check`                 | 1 で終わる       | 出力に載せる                  |
| `keysync mac diff`、`mac apply`         | 反映しない       | 確認する内容に載せる          |
| `keysync linux diff`、`linux apply`     | 反映しない       | 確認する内容に載せる          |
| `keysync use`                           | 切り替えない     | 確認する内容に載せる          |
| Web UI で配列を開いたときと、保存した後 | 盤面と検証に出す | 盤面と検証に出す              |
| Web UI の「反映」                       | 反映できない     | Cornix LP は 1 件ずつ確認する |

`keysync lint` は今の配列セット（`--profile <name>` で指定できます）を、`keysync profile check` は保存してある配列セットをすべて検査します。\
`keysync lint --init` は、`rules.ts` が無いときに見本を作ります。\
設定ファイルを書き出すだけの `mac generate` と `linux generate` は、ルールを検査しません。
