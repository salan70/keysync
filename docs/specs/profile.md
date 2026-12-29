# 配列セット

配列セットは、すべてのキーボードの配列を 1 つにまとめた正本です。\
判断は [ADR 0060](../decisions/0060-keymap-profiles.md) にあります。

<!-- @code src/workspace/profile-files.ts -->

## ファイルの配置

```text
keysync.yaml          今使う配列セットの名前
profiles/<name>.yaml  配列セット
actions.yaml          ショートカットの名前と意味
devices/<id>.yaml     機器ごとの情報と基準値
```

`<id>` は `cornix`、`mac-ansi`、`mac-jis`、`linux-ansi`、`linux-jis` のどれかです。\
機器のファイルが無い機器は、配列セットの対象になりません。\
`actions.yaml` は省略でき、無ければショートカットが 0 件として扱います。

`writeImportedWorkspace` は `keysync.yaml` を最後に書きます。\
途中で止まっても、元の設定ファイルが有効なまま残ります。

`keysync.yaml` の `images` は、配列の画像の見せ方です。\
項目は [配列の画像](./keymap-image.md) にあります。

`saveProfileAs` は今の配列セットを別の名前で写します。\
今使っている名前へは保存できず、既にある名前は `overwrite` が無ければ拒みます。

<!-- @code src/core/profile/schema.ts -->

## ファイルの形

形は Zod で定義し、型、検査、JSON Schema（`keysync schema <種類>`）をここから導きます。\
知らない項目は、どのファイルでも拒みます。

```yaml
schema: keysync/profile@1
layers: [base, navigation]
keys:
  base:
    a: { key: a }
    caps_lock: { layer: navigation }
    f: { tap: { key: f }, hold: { mods: [cmd] } }
devices:
  cornix:
    keys:
      base:
        thumb_l1: { action: emoji_picker }
```

- `layers` の並び順が layer 番号になります。
- `keys` は、その位置を持つ機器すべてに効きます。
- `devices.<id>.keys` は、その機器だけの割り当てで、`keys` より優先します。
- `devices.<id>` のほかの項目は、機器のファイルにある基準値から変えた分だけを持ちます。

機器のファイルの `base` は取り込んだ時点の値で、配列セットの編集では変わりません。

<!-- @code src/core/profile/key-value.ts -->

## キーの値

| 値                                         | 動作                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `{ key, mods? }`                           | キーを送る。`key` は QMK の長い表記から `KC_` を除いた小文字                                |
| `{ action }`                               | `actions.yaml` のショートカットを送る                                                       |
| `{ layer, mode? }`                         | layer を切り替える。`mode` が無ければ押している間だけ                                       |
| `{ tap, hold, double, tap_hold, term_ms }` | 押し方で動作を分ける。順に 1 回押し、長押し、2 回押し、1 回押してから長押し、判定時間（ms） |
| `{ none: true }`                           | 何もしない                                                                                  |
| `{ transparent: true }`                    | 下の layer の動作を使う                                                                     |
| `{ qmk }`                                  | QMK 表記をそのまま使う。ほかの形で表せないときだけ使う                                      |

`mods` は `ctrl`、`shift`、`opt`、`cmd` と、右側の `rctrl`、`rshift`、`ropt`、`rcmd` です。\
QMK に表記の無い組み合わせは拒みます。\
`bspc` のような別名や、`exlm` のような shift 済みの名前も、同じ意味を 2 通りに書けないように拒みます。

`encodeKey` は値を QMK 表記へ変えます。\
`tap` と `hold` だけで表せるものは `LT1(kc)` か `LSFT_T(kc)` にし、それ以外は Tap Dance にします。\
Tap Dance の無い機器では、表せる動作だけを残して `lossy` を返します。

`decodeKey` は QMK 表記を値へ変えます。\
構造で表せない表記は `{ qmk }` にするので、どの表記も失われません。

<!-- @code src/core/profile/positions.ts -->

## 位置

位置の名前は Apple 製キーボードの `key_code` 名です。\
Cornix LP の主な英数字キーにも同じ名前を当てます。\
Cornix LP にだけある位置は `bottom_l1`〜`bottom_r3`、`thumb_l1`〜`thumb_r3`、`dial_left`、`dial_right` で、番号は左から数えます。\
ダイヤルの回転は `dial_left_ccw` のように、向きごとに 1 つの位置とします。

何も書かれていない位置は、Apple 製キーボードの layer 0 では刻印どおりの素通し、ほかでは割り当てなしです。

<!-- @code src/core/profile/assignments.ts -->

## 共通と機器ごとの違い

`placeValues` は、位置ごとに全機器の望む値を受け取り、共通と違いに分けます。

- 共通には、最も多くの機器が使う値を置きます。
- 同数なら今の共通の値を残し、無ければ `cornix`、Mac、Linux の順で先の機器の値を選びます。
- 1 台にしか無い位置は、その機器の側へ書きます。
- 機器の既定の動作と同じ値は書きません。

`replaceDeviceKeys` は 1 台ぶんの編集を反映します。\
変わった位置だけを `placeValues` へ渡すので、ほかの機器の動作は変わりません。

<!-- @code src/core/profile/cornix.ts -->

## Cornix LP との変換

`compileCornix` は配列セットから `VilDocument` を作り、`absorbCornix` は編集後の `VilDocument` を配列セットへ戻します。\
matrix が 8 行 7 列、ダイヤルが 2 個でないキーボードは拒みます。

Tap Dance の番号は、次の順で決めます。

1. 表に同じ中身の枠があれば、その番号
2. 空いている枠のうち、最も若い番号
3. どのキーからも使っていない枠のうち、最も若い番号

`{ qmk: "TD(4)" }` や Combo が番号で指す枠は動かしません。\
枠が足りなければ例外にします。

どのキーからも使っていない枠の編集は `devices.cornix.tap_dance` に残ります。

<!-- @code src/core/profile/host.ts -->

## Mac と Linux との変換

`compileMac` と `compileLinux` は配列セットから各 OS の設定を作り、`absorbMac` と `absorbLinux` は編集後の設定を戻します。\
割り当ても参照も無い layer は出しません。

2 回押しなど、まだ実行できない動作は `profile/unsupported-gesture`（warning）で知らせます。\
落とした動作は配列セットに残り、無関係な編集では消えません。

適用先のキーボードは機器のファイルへ、判定時間の変更は配列セットへ書きます。

<!-- @code src/core/profile/sparse.ts -->

## 基準値との違い

`diffSparse` は番号ごとに基準値と比べ、変えた番号だけを残します。\
基準値より要素が減る変更は表せないので拒みます。

<!-- @code src/core/profile/import.ts -->

## 取り込み

`importProfile` は、今までの形式の設定をすべて読み、配列セット 1 つと機器のファイルを作ります。\
layer の名前は `labels.yaml` から引き継ぎ、使えない名前は `layer5` のように補います。

<!-- @code src/core/profile/actions.ts -->

## ショートカットの割り当て先

`listActionUses` は、ショートカットごとに機器、layer、位置、押し方を集めます。\
名前で割り当てたキーに加え、同じキー入力を直接書いたキーも数えます。

GUI が書いた keycode がショートカット 1 つだけと一致すれば、保存のときに名前へ置き換えます。\
同じキーを送るショートカットが 2 つ以上あれば、置き換えません。

<!-- @code src/core/profile/yaml.ts -->

## 読み込みの誤りと書き出し

誤りは `ProfileFileError` にまとめ、ファイル名、場所、理由を 1 行ずつ並べます。\
重複した key、YAML の参照（`&a` と `*a`）、知らない項目は拒みます。

書き出しは、位置の並び順を固定し、割り当て 1 つを 1 行に置きます。\
同じ内容なら必ず同じテキストになります。

<!-- @code src/workspace/profile-store.ts -->
<!-- @code src/workspace/open.ts -->

## 今までのファイル名での読み書き

`openWorkspace` が返す保存先は、`keysync.yaml` がある workspace で次のように振る舞います。

- `keymap.yaml`、`mac-keyboard.<layout>.yaml`、`linux-keyboard.<layout>.yaml` は、読むたびに今の配列セットから作ります。
- これらへの書き込みは、配列セットと機器のファイルへ戻します。
- `stat` の content hash は、作ったテキストから求めます。\
  配列セットを直接編集した場合も、GUI の保存は外部変更として止まります。
- 同じ名前のファイルが実際に残っていても読みません。旧名の `mac-keyboard.yaml` は無いものとして扱います。
- 同じ保存先への書き込みは 1 本ずつ行います。

`keysync.yaml` が無い workspace では、ファイルをそのまま読み書きします。

<!-- @code src/cli/profile.ts -->

## CLI

- `keysync profile import [--name <name>]` は、今の設定ファイルから配列セットを作ります。\
  名前の既定は `main` です。\
  元のファイルを書き戻しても変化が無いことを確かめてから書き、元のファイルは消しません。
- `keysync profile list` は、配列セットの一覧と今使うものを出します。
- `keysync profile save <name>` は、今の配列セットを別の名前で保存します。
- `keysync profile check` は、すべての配列セットを読み、機器ごとの設定へ変換して検査します。\
  `rules.ts` があれば、[配列のルール](./rules.md) でも検査します。\
  error があるか読めないものがあれば 1 で終わります。
- `keysync actions` は、ショートカットの一覧と割り当て先を出します。`--json` で機械向けの形にします。
- `keysync schema <種類>` は、ファイルの形を JSON Schema で出します。

どのコマンドも実機と OS の設定には触れません。
