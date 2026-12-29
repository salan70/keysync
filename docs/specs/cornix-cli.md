# Cornix LP の CLI

`keysync cornix` は、Cornix LP との差分を出し、確認された差分だけを書き込みます。\
判断は [ADR 0064](../decisions/0064-cornix-write-from-cli.md)、書き込みの状態機械は [Applyフロー](./apply-flow.md) にあります。

<!-- @code src/cli/cornix.ts -->

## コマンド

| コマンド                        | 実機の読み込み | 控え   | 書き込み |
| ------------------------------- | -------------- | ------ | -------- |
| `diff`                          | する           | しない | しない   |
| `apply`                         | する           | する   | しない   |
| `apply --confirm <fingerprint>` | する           | する   | する     |
| `acknowledge <id>...`           | しない         | しない | しない   |

目標状態は workspace の `keymap.yaml` で、配列セットの workspace では使っているセットから作ったものです。

`apply` は差分が無いか、error か未承認の warning があれば、控えを作らずに終わります。\
`--confirm` の値が今の計画の fingerprint と違えば、1 件も書かずに止まります。\
fingerprint は実機の値、目標の値、検証の結果から決まり、読んだ時刻には左右されません。

`acknowledge` は `keysync/acknowledgements.json` へ id を足します。Web UI の承認と同じファイルです。

出力は JSON です。`profile` は使っている配列セットの名前で、配列セットでなければ `null` になります。\
次の場合は 1 で終わります。

- error がある、または `apply` で未承認の warning がある
- fingerprint が違う
- 書き込みを中断した、または書いたあとの読み直しで差分が残った

<!-- @code src/cli/cornix.ts -->

## ほかのコマンドから使う関数

- `readCornixDesired` は目標状態を読み、[利用者のルール](./rules.md) の診断を添えます。\
  配列セットを渡すと、使っているものの代わりにそれを目標にします。
- `withCornixSession` は機器を開き、渡した処理が終わると必ず閉じます。
- `planCornix` は実機を全部読み、差分、gate、計画を返します。書けない理由があれば `plan` はありません。
- `saveCornixBackup` は `keysync/backups/<時刻>.vil` と `latest.vil` へ控えます。`applyCornix` の前に呼びます。
- `applyCornix` は 1 件ずつ書いて同じ entry を読み直し、すべて一致したら全体を読み直して残った差分を数えます。\
  不一致、timeout、切断では、残りを書かずに `aborted` を返します。

書き込む前の状態へ戻すときは、`document` を `planCornix` が読んだものに、`rules` を空に替え、計画から組み直します。\
戻すための別の経路はありません。

途中で process が止まっても、書き終えた entry はそのまま残ります。\
次の実行は全部読むところから始まり、残りの差分だけを出します。

<!-- @code src/device/node-hid.ts -->

## Node の HID への接続

`openNodeHid` は、usage page `0xFF60`、usage `0x61` の collection を持つ機器を 1 台だけ開きます。\
0 台か 2 台以上なら、どれも開かずに例外にします。

送信は report ID `0x00` を先頭に付けた 33 byte、受信は 32 byte です。\
node-hid が知らせる error は切断として扱い、同じ handle は開き直しません。

`node-hid` の native binding は、機器を探すときに初めて読み込みます。\
Linux の devShell には binding が使う libudev が無いので、CLI からの接続は今のところ macOS だけで使えます。
