# CLI の使い方

CLI はリポジトリの中で `just` から実行します。\
workspace は `KEYSYNC_WORKSPACE` を使い、`--workspace <dir>` で別の場所を指定できます。

## Cornix LP

Cornix LP へは、差分を確かめてから `cornix apply` で書き込みます。\
Web UI とほかの Vial のアプリは、先に接続を切るか閉じてください。

1. キーボードを USB か Bluetooth の片方でつなぎます。
2. `just keysync cornix apply` で、差分と fingerprint を出します。\
   この時点では書き込まず、いまの設定を workspace の `keysync/backups/` に控えます。
3. 差分がよければ、出力の `confirm` にあるコマンドを実行します。\
   1 件ずつ書いて読み直し、最後に全体を読み直して確かめます。

`warning` が出たら、内容を確かめてから `just keysync cornix acknowledge '<id>'` で承認し、手順 2 からやり直します。\
途中で止まったら、つなぎ直して手順 2 からやり直します。残りの差分だけが出ます。

| コマンド                                                 | 内容                                                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------------- |
| `just keysync cornix diff`                               | 実機との差分を出す（書き込まない）                                     |
| `just keysync cornix apply`                              | 差分と fingerprint を出し、いまの設定を控える（書き込まない）          |
| `just keysync cornix apply --confirm <fingerprint>`      | 確かめた差分を書き込む                                                 |
| `just keysync validate`                                  | 設定を検証する。error があれば終了コード 1                             |
| `just keysync analyze`                                   | 到達できない layer や未使用の定義を探す                                |
| `just keysync diff --against <file.vil>`                 | `.vil` との差分を出す                                                  |
| `just keysync render --format svg --layer <n>`           | layer の図を書き出す（`pdf` も可）                                     |
| `just keysync import vil <file.vil> --definition <json>` | `.vil` から workspace を作る（上書きする）                             |
| `just keysync export vil --out <file.vil>`               | `.vil` を書き出す                                                      |
| `just keysync keymaps list`                              | 名前を付けて保持した設定と、いまの設定に一致する名前を出す             |
| `just keysync keymaps save <名前>`                       | いまの設定を `keymap.<名前>.yaml` に保持する（`--overwrite` で上書き） |
| `just keysync keymaps switch <名前>`                     | 保持した設定を `keymap.yaml` に書き戻す。いまの設定が未保持なら止まる  |
| `just keysync keymaps delete <名前>`                     | 保持した設定を消す                                                     |

## 配列セット

Cornix LP、Mac、Linux の配列を、名前を付けた 1 つのファイルにまとめて持てます。\
取り込んだあとも、Web UI とほかのコマンドは今までどおり使えます。

| コマンド                           | 内容                                                            |
| ---------------------------------- | --------------------------------------------------------------- |
| `just keysync profile import`      | 今の設定ファイルから配列セットを作る（`--name` で名前を付ける） |
| `just keysync profile list`        | 配列セットの一覧を出す                                          |
| `just keysync profile save <名前>` | 今の配列セットを別の名前で保存する（`--overwrite` で上書き）    |
| `just keysync profile check`       | 配列セットの形と参照を検査する                                  |
| `just keysync actions`             | 名前を付けたショートカットと、割り当て先の一覧を出す            |
| `just keysync schema <種類>`       | ファイルの形を JSON Schema で出す。エディタの補完と AI が使う   |

### 配列セットを切り替える

```bash
just keysync use <名前>                          # 差分と fingerprint を出す
just keysync use <名前> --confirm <fingerprint>  # 反映して切り替える
```

1 つ目は確認だけで、何も変えません。\
2 つ目は、このマシンのキーボードへ反映してから、使う配列セットを変えます。\
反映に失敗したときは元の設定へ戻し、使う配列セットも変えません。

反映するのは、実行したマシンのキーボードだけです。\
Mac と Linux の両方で使っているときは、それぞれで実行します。\
Mac につないだ Cornix LP には、まとめて反映します。\
つないでいなければ飛ばすので、あとでつないで `just keysync cornix apply` を実行します。

## 配列のルール

「エンターと Delete は左右の別の手に置く」のような自分の条件を決め、配列が外れたら知らせるようにできます。\
先に `just keysync profile import` で配列セットを作ります。

| コマンド                   | 内容                             |
| -------------------------- | -------------------------------- |
| `just keysync lint --init` | ルールの見本 `rules.ts` を作る   |
| `just keysync lint`        | 今の配列セットをルールで検査する |

Web UI でも、変更を保存するたびに検査します。\
`just keysync lint --profile <名前>` で、今使っていない配列セットも検査できます。\
`error` のルールに違反している間は、キーボードへ反映できません。\
ルールの書き方は [配列のルール](../specs/rules.md) にあります。

## 配列の画像

`just keysync image` は、使っているレイヤーをすべて描いた画像と、それを並べた `README.md` を workspace の `images/` に作ります。\
workspace を Git で管理していれば、スマホの GitHub アプリで `images/README.md` を開いて見られます。\
配列を変えたら、もう一度実行します。\
`--profile <名前>` を付けると、切り替える前の配列セットを `images/<名前>/` に描けます。

見せ方は `keysync.yaml` で選びます。\
省いた項目は、下の値になります。

```yaml
images:
  theme: light # dark も選べる
  views: [overview, layers] # 全レイヤーを重ねた図、レイヤーごとの図
  formats: [png] # svg も選べる
```

描くキーボードを絞るときは `devices: [cornix]` のように書きます。\
一度だけ変えるときは `--theme dark` と `--out <dir>` を使います。

## Mac

普段の反映は Web UI で行います。

| コマンド                                 | 内容                                                             |
| ---------------------------------------- | ---------------------------------------------------------------- |
| `just mac apply`                         | 差分と fingerprint を出す（書き換えない）                        |
| `just mac apply --confirm <fingerprint>` | 反映する                                                         |
| `just mac service`                       | kanata の常駐の状態を出す                                        |
| `just mac service restart`               | kanata を起動し直す（sudo を使う）                               |
| `just mac devices`                       | つながっているキーボードを出す                                   |
| `just mac devices --add "<名前>"`        | 外付けキーボードを適用先に足す                                   |
| `just mac record`                        | 打鍵を記録し、mod-tap の判定を推定する                           |
| `just mac keymaps list`                  | 名前を付けて保持した設定と、いまの設定に一致する名前を出す       |
| `just mac keymaps save <名前>`           | いまの設定を `mac-keyboard.<layout>.<名前>.yaml` に保持する      |
| `just mac keymaps switch <名前>`         | 保持した設定を書き戻す。反映は `just mac apply` か Web UI で行う |
| `just mac keymaps delete <名前>`         | 保持した設定を消す                                               |

### 外付けキーボードに効かせる

内蔵と同じ配列の外付けキーボード（Magic Keyboard など）へ、同じ設定を効かせられます。

1. 外付けキーボードを繋ぎ、`just mac devices` で名前を確かめます。
2. `just mac devices --add "<名前>"` で適用先に足し、Web UI か `just mac apply` で反映します。
3. `just mac service restart` で kanata を起動し直します。\
   kanata は掴むキーボードを起動時に決めるためです。
4. `just mac devices` の `karabinerGrabs` が `true` なら、Karabiner-Elements の Devices でそのキーボードの「Modify events」を切ります。

Mac の起動後に初めて繋いだときも、`just mac service restart` が要ります。

### 戻し方

反映の前の設定は、workspace の `keysync/backups/kanata-<時刻>.kbd` に残っています。\
戻すときは、このファイルを kanata の設定ファイルへコピーし、kanata を起動し直します。

```bash
cp "$KEYSYNC_WORKSPACE/keysync/backups/kanata-<時刻>.kbd" ~/Library/Application\ Support/keysync/kanata.kbd
sudo launchctl kickstart -k system/dev.keysync.kanata
```

kanata を止めるときは `sudo launchctl bootout system/dev.keysync.kanata` を実行します。\
Mac を再起動すると、再び常駐します。

## Linux

[Linux（Omarchy）で使う](./linux.md) を参照します。
