# Web UI

UI は Vite + React + TypeScript で、外部の router と store を持たない。
目標状態の mutable な値は workspace 単位で持ち、編集は Core の純関数へ委譲する。
画面の構成は ADR 0059、部品と hook の境界は ADR 0031 に従う。

<!-- @code src/ui/theme.ts -->

## Light / Dark theme

テーマは `system` / `light` / `dark` の 3 択で、選択をブラウザの localStorage へ保存する。
初回、不正値、保存へのアクセス失敗のときは `system` へ戻る。
`system` は `prefers-color-scheme` へ追従し、明示した `light` / `dark` は OS 設定の変更に影響されない。
実効テーマは `document.documentElement` の `data-theme="light"` / `data-theme="dark"` へ反映し、CSS token を切り替える。
初回の描画より前に属性を決め、最初だけ違う配色で描かれるのを避ける。

配色は uiux-numa の `color-schemes-material` で採用した `pop-toy` の 24 役割を `src/ui/styles/tokens/color.css` に写したものである。
出典は prefers-color-scheme で明暗を切り替えるが、本体は `data-theme` 属性で切り替える。
layer の色や反映前の変更の印などの本体固有の token は、同じファイルで 24 役割から派生させる。
例外は 4 つ目の layer の緑（`--color-layer-4`）で、24 役割に当たる色が無いため明暗それぞれに値を持つ。
面の色は layer だけに使い、良し悪しの色（success / warning / error）は状態だけに使って混ぜない。
状態は色だけで区別せず、文字、記号、境界、形を併用する。
Light の黄の塗りは白の面に 1.61:1 しかないため、選択は文字色の塗りと二重の輪で示す。
本文と主要な操作の文字は 4.5:1、focus と操作の境界は 3:1 以上のコントラストを保つ。
寸法と書体の token、cascade layer の構成、Button の契約は [design-system.md](./design-system.md) を参照する。

<!-- @code src/ui/icon-style.ts -->

## Icons

機能アイコンは uiux-numa の `cornix-ui-icons` で描いたキーキャップ型の 2 組で、ADR 0032 に従う。
見た目は `dish`（凹みあり、`keycap-dish-fill`）と `flat`（凹みなし、`keycap-squircle`）の 2 択で、既定は `dish` である。
選択はブラウザの localStorage の `keysync.icon-style` へ保存し、初回、不正値、保存へのアクセス失敗のときは `dish` へ戻る。
選んだ見た目は `document.documentElement` の `data-icon-style` に反映し、描画中のすべての icon を描き直す。
設定は「⋯」の「保存した配列・読み書き」にある「アイコンの見た目」にラジオボタンで置き、各選択肢に見本の icon を添える。

icon は読み上げから外し、意味は隣の語か操作の `aria-label` が持つ。
icon を置く場所は次のとおりで、大きさは 16px に揃える。

| 場所                                           | icon                        |
| ---------------------------------------------- | --------------------------- |
| header の「確認 N 件」、検査の結果の行         | `error` `warning` `info`    |
| 編集欄に出す、選んだキーの問題                 | `warning`                   |
| 保存できなかったときの帯                       | `error` `warning`           |
| 「反映」の、先に直すところと、終わった後の確認 | `error` `check`             |
| ノブの回す向き                                 | `rotate-ccw` `rotate-cw`    |
| パネルの見出しの操作と、通知を閉じる操作       | `expand` `collapse` `close` |

次の記号は icon に置き換えない。

- keycap の刻印記号（⌘ ⌥ ⌃ ⇧ ⏎ など）。macOS と Vial の慣習に従う
- CSS で描いた点（反映前の変更）
- 盤面の小さな診断の印（× と !）
- 文中の差分の「→」と、動作定義の保存失敗の「×」

<!-- @code src/ui/server-workspace.ts -->

## Workspace入口

Web UI は directory を選ばない（ADR 0038）。
起動するとローカルサーバーへ workspace を訊き、その workspace を開く。
ファイルの読み書きはすべてサーバーの workspace API（`local-server.md`）を通す。
`keymap.yaml` が無くても workspace は開ける。

サーバーへ届かないときは、入口に「ローカルサーバーに接続できない」と `just ui` での起動を出す。
サーバーが拒否したときや読めなかったときは、入口に理由を出す。
workspace API を持たない古いサーバー（起動中に `dist/` だけを作り直した）には、`just ui` の起動し直しを案内する。
どちらも「もう一度開く」で開き直せる。
keymap の保存は workspace adapter の競合検出を通す。

<!-- @code src/workspace/bootstrap.ts -->

## Workspace初期化

Cornix を初期化するときは、実機の full read から `keymap.yaml` と `keysync/definitions/<digest>.json` を作る。
CLI の `import vil` と同じ組み立てを browser 側で行うもので、実機へは書き込まない。
workspace を開くこと自体は `keymap.yaml` を要求しない。
definition を先に書き、途中で中断しても「binding が指す先が無い」状態を作らない。

<!-- @code src/workspace/bootstrap.ts -->

## 旧bindingの移行

definition の content-addressing は canonical 表現の SHA-256 で行う。
この規則より前に作られた workspace はファイルの bytes をそのまま digest しているため、`readDefinitionBinding` が digest 不一致で落ちる。

保存されている bytes の digest が `keymap.yaml` の digest と一致することは、definition が記録当時と同じ内容である証明になる。
この場合に限り、実機も `.vil` も使わず binding を canonical 規則へ移行できる。
一致しない場合は移行しない。
digest 不一致は keymap と definition の取り違えの検出手段でもあるため、移行は自動では行わずユーザーの明示操作にする。

UI は読み込み失敗を例外の文字列のまま出さず、`keymap.yaml` が無い場合、旧 binding の場合、改名前の管理ディレクトリの場合、それ以外を区別して、それぞれの復旧操作を提示する。

<!-- @code src/workspace/bootstrap.ts -->

## 旧ディレクトリの移行

改名（ADR 0035）で管理ディレクトリは `cornix/` から `keysync/` に変わった。
`readDefinitionBinding` は path が `definitionPath(digest)` と一致することを要求するため、`cornix/definitions/` を指す `keymap.yaml` は読めない。

binding の path が `cornix/definitions/<digest>.json` で、そのファイルの digest が binding と一致するときに限り移行を提示する。
digest は変わらないので、`keymap.yaml` は path だけが変わる。
写すのは definition と、`labels.yaml`、`acknowledgements.json` で、`keysync/` に既にあるものは上書きしない。
`backups/` と `generated/` は生成物なので写さず、旧 `cornix/` も削除しない。

書く順は definition、sidecar、`keymap.yaml` である。
`keymap.yaml` を最後に書くので、途中で中断しても旧 path を指したまま旧 `cornix/` も残り、同じ移行をやり直せる。
`keysync/` と `cornix/` の両方を読むフォールバックは置かず、移行はユーザーの明示操作にする（ADR 0036）。
CLI の `keysync migrate` も同じ関数を通る。

<!-- @code src/ui/App.tsx -->

## 画面構成

画面は header、レイヤーの縮小図、盤面、編集欄の 4 つで組む（ADR 0059）。
縮小図は左、盤面は右上、編集欄はその下に置き、どれも位置と大きさを変えない。
編集欄の高さは固定し、キーを選んでも、キーの種類を替えても、盤面を動かさない。
毎回は使わない作業は header の「⋯」にまとめ、画面中央のパネルで開く。
「反映」だけは段階を終えるまで他の作業へ移れない modal として、パネルと区別する。

常に出すのは、どのキーボードのどのレイヤーに何が割り当たっているかと、次に押せる操作だけにする。
保存、接続、検査の状態は、利用者が何かをする必要があるときだけ出す。
うまくいった途中経過（保存した、接続した）は知らせない。

workspace を開く前は header（brand、テーマ）と入口だけを出す。
1440 × 900 と 1024 × 768 で横スクロールを出さず、header は折り返さない。
`App` は状態の hook を組み合わせ、部品へ値と操作を渡すだけにする。

<!-- @code src/ui/keep-focus.ts -->
<!-- @code src/ui/main.tsx -->

## Stability and feedback

操作の途中で、次に押すものを動かさない。

- 出たり消えたりするもの（元に戻す、件数）は、場所を先に空けておく
- 長さの変わるもの（枠の中身）は、押し続けるボタンより左に置き、伸び縮みで隣を動かさない
- 知らせと保存の失敗は盤面の上に重ね、並びを変えない
- パネルと「反映」の modal は上の端をそろえ、中身の高さが変わっても見出しを動かさない
- 「反映」の modal では、押せない段階でも「反映する」を同じ場所に置く。ボタンが入れ替わると、「やめる」のつもりで書き込みを始めたり、二度押しで中断したりするためである
- スクロールバーの幅は先に空けておく
- 書体は最初の描画の前に読み込む（上限 600ms）。workspace を開く間の画面は、900ms を超えたときだけ出す

編集欄、レイヤー、「元に戻す」、「反映」をマウスで押しても、focus は盤面のキーに残す（`keepFocus`）。
続けて文字を打つと割り当てられ、矢印で隣のキーへ移れる。

押している間は、キーを影の分だけ沈め、ほかのボタンを少し縮める。
動きは 160ms 以内にし、割り当てと選択の表示は待たせない。
reduced motion では動かさない。

<!-- @code src/ui/state/use-workspace.ts -->
<!-- @code src/ui/state/use-cursor.ts -->
<!-- @code src/ui/state/use-device.ts -->
<!-- @code src/ui/state/use-rules.ts -->
<!-- @code src/ui/state/use-apply-gate.ts -->
<!-- @code src/ui/state/use-apply.ts -->
<!-- @code src/ui/state/use-theme.ts -->
<!-- @code src/ui/state/use-icon-style.ts -->
<!-- @code src/ui/state/use-status.ts -->
<!-- @code src/ui/changed-key.ts -->

## 状態の持ち方

状態は関心ごとの hook に分け、各 hook は他の hook の内部を読まない。
hook の間の受け渡しは `App` が引数と callback で行う。

| hook           | 持つもの                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `useWorkspace` | workspace、Cornix と Mac の目標状態、表示名、acknowledge、ファイルごとの保存キューと保存状態、変更の履歴、最後に反映した内容、復旧 |
| `useCursor`    | 編集対象と、対象ごとの layer、選択、編集欄で変える枠（押す、2 回押す、押してから長押し）                                           |
| `useDevice`    | WebHID の接続、最後の full read の結果、definition の digest、往復回数、読込の進捗                                                 |
| `useRules`     | 保存した配列を利用者のルールで検査した診断（ADR 0062）                                                                             |
| `useApplyGate` | 実機の現在状態と目標状態の差分、Apply gate                                                                                         |
| `useApply`     | 「反映」の段階、Core の `ApplyState`、書き込みの往復回数、中断の要求                                                               |
| `useTheme`     | テーマの選択                                                                                                                       |
| `useIconStyle` | 機能アイコンの見た目の選択                                                                                                         |
| `useStatus`    | 操作の結果の通知と往復の進捗                                                                                                       |

保存キューは workspace を採用するたびに作り直し、世代番号で古いキューの通知を捨てる。
実機の切断、再接続、読み直しの開始では `useDevice` が `onStale` を呼び、`App` が「反映」の途中状態を捨てる。
Mac の layer 番号空間は Vial と別なので、編集対象を切り替えても互いの layer と選択を上書きしない。
layer を切り替えても選択中の位置は保ち、同じ位置を layer ごとに続けて割り当てられるようにする。

`useRules` は、保存が終わるたびにサーバーへ検査を頼む。
結果が届くまでは前の診断を残す。
Cornix LP の「反映」では検査し直し、その結果が届いてから確認へ進む。
検査できないときと、保存できていないときは error にして反映を止める。

変更の履歴は対象ごとに 100 件まで持ち、workspace を読み直すと消える。
「元に戻す」は直前の目標状態を保存し直し、変わったキーの layer へ移ってそのキーを選ぶ。
履歴に入るのは `keymap.yaml` と `mac-keyboard.<layout>.yaml` の変更で、表示名は入らない。

<!-- @code src/ui/components/Header.tsx -->
<!-- @code src/ui/components/Notices.tsx -->

## Header and notices

header は、編集対象の radiogroup、問題の件数、「元に戻す」、「反映」、「⋯」を 1 行に置く。
編集対象は `Cornix LP`、`Mac JIS`、`Mac ANSI` で、方向キーでも切り替えられる。
読み込めていない対象にだけ、理由（未作成、移行が必要、読込失敗）を文字で添える。

- **確認 N 件**: error と warning の合計があるときだけ出す。押すと検査の結果を開く
- **元に戻す**: 戻せる変更があるときだけ出す。押すと、戻したキーへ focus も移る。⌘Z か Ctrl+Z でも戻せる。入力欄と dialog の中では、ブラウザの取り消しに任せる
- **反映**: 常に押せる。反映前の変更があるときは強調し、実機を読めているときは件数を添える

「反映前の変更がある」は、実機を読めていれば実機との差分で決める。
読めていなければ、最後に反映した内容（無ければ画面を開いたときの内容）と今の内容を比べて決める。
後者はブラウザの再読込で消えるため、画面を開き直した直後は、反映していない変更があっても強調しない。
「反映」を押せば必ず実機と見比べるので、反映の漏れは起きない。

保存できなかったときだけ、直すまで消えない帯を出す。
I/O の失敗には「もう一度保存」を、ほかのエディタなどとの競合には「読み直す」を置き、読み直すと保存前の変更が消えると書く。
Cornix では `keymap.yaml` と `keysync/labels.yaml` を `chooseSaveCandidate` の優先順で 1 つにまとめる。
操作の結果と、できなかった理由は通知で出し、8 秒で消す。
通知と帯は header のすぐ下で盤面に重ね、編集欄と header を隠さない。

<!-- @code src/ui/components/MoreItems.tsx -->
<!-- @code src/ui/components/PanelDialog.tsx -->
<!-- @code src/ui/types.ts -->

## Panels

「⋯」の中身は次のとおりで、選んだ対象で使えないものは並べない。

| 項目                         | 対象   | 中身                                       |
| ---------------------------- | ------ | ------------------------------------------ |
| 保存した配列・読み書き       | 両方   | [キーマップの保持](#キーマップの保持)、VIL |
| 全レイヤーの一覧・印刷       | Cornix | [Overview](#overview-layer-grid)           |
| 同時押し・2 回押し・判定時間 | Cornix | [Behaviors](#behaviors-and-references)     |
| 打鍵テスト                   | Mac    | [Typing panel](#typing-panel)              |
| 接続・バックアップ           | Cornix | [Device panel](#device-panel)              |
| 判定時間・適用先             | Mac    | [Device panel](#device-panel)              |
| 検査の結果                   | 両方   | [Validation panel](#validation-panel)      |
| 画面の明るさ、使い方         | 両方   | テーマの選択と、利用者ガイドへの link      |

パネルは native の `<dialog>` を `showModal()` で画面中央に開き、開いたら見出しへ focus を移す。
Esc、×、背景の押下でいつでも閉じられる。
開いている間は背後が inert になるため、閉じた後の focus の移動（「⋯」へ戻す、盤面へ移る）は閉じた描画の後の effect で行う。
パネルごとに標準と全画面を切り替えられ、全画面にしたパネルは同じ session の中で次も全画面で開く。
打鍵テストだけは最初から全画面で開く。課題、入力欄、結果、成績表を 1 画面に並べるためである。

<!-- @code src/ui/components/LayerThumbs.tsx -->
<!-- @code src/ui/components/layer-color.ts -->

## Layer thumbnails

左端に、レイヤーの縮小図を番号の順に並べる。
縮小図は切り替えと見渡しを兼ね、キーの有無、選択中のキー、ほかのレイヤーへ移るキーの色だけを描く。
番号の横には、利用者が付けた名前、無ければそのレイヤーへ移るキーの位置を出す。
移る手段の無いレイヤーは畳み、「未使用 N 枚」で出す。選択中のレイヤーは常に出す。
Mac では、ある番号だけを並べ、「＋ レイヤーを足す」を置く。

面の色はレイヤーだけに使う。
レイヤー 1〜4 に青、赤橙、黄、緑を付け、縮小図と、そのレイヤーへ移るキーを同じ色にして対応を見せる。
起点のレイヤー 0 と 5 枚目以降には色を付けない。
同じ色を使い回すと、別のレイヤーを同じものに見せるためである。

<!-- @code src/ui/components/Board.tsx -->
<!-- @code src/ui/board-cells.ts -->
<!-- @code src/render/geometry.ts -->
<!-- @code src/ui/use-board-scale.ts -->
<!-- @code src/ui/typed-key.ts -->
<!-- @code src/ui/place-names.ts -->

## Keymap editor

盤面は definition 由来の物理座標を HTML/CSS の絶対配置へ投影する。
座標から px への投影は `src/render/geometry.ts` が唯一の定義元で、盤面、縮小図、一覧、SVG / PDF export が同じ関数を消費する。
geometry が読むのは `KeyShape`（x / y / width / height / rotation）だけで、matrix の概念に依存しない。
`transform-origin` は要素自身の box 基準で解決されるため、回転中心は盤面座標ではなくキーからの相対値で渡す。
盤面の外接矩形は回転後の四隅から求め、回転したキーがはみ出さない大きさにする。

Cornix のキーとノブ、Mac のキーは `BoardCell` にそろえ、盤面、縮小図、一覧、編集欄が同じ値を描く。
ノブは実機が申告した本数から、回す向きごとに 1 マスずつ盤面の上へ並べる。

表示倍率は固定せず、盤面の台（stage）の実測から 1u の px を決める。
測るのは grid の行と列で大きさが外から決まる台で、盤面自身の大きさで決まる要素は測らない。
盤面自身を測ると、倍率が自分の出力へ依存するためである。
計測は paint 前に行い、初回だけ違う倍率で描かれないようにする。
keycap の文字の大きさも同じ倍率へ連動させ、収まらない文字は `FitText` が縮め、全文は title と読み上げで出す。

keycap は上段に押したときのキー、下段に長押しを出す。
割り当て済み、なし、「下のレイヤーと同じ」、刻印どおり（Mac のレイヤー 0）は、枠と文字の濃さで見分ける。
選択中のキーは文字色で塗りつぶし、二重の輪を付ける。
反映前の変更がある位置には点、error と warning の診断がある位置には印を付け、どちらも読み上げの文言に含める。
位置は、左右の手と段と番号、親指、ノブの向きのように、手元で数えられる言葉で呼ぶ。

盤面は roving tabindex で、方向キーで幾何的に隣のキーへ選択と focus が移る。
Enter で編集欄へ入り、Esc で選択をやめる。
選んだキーの上で文字、数字、記号、Space、Backspace、Delete、F キーを打つと、変えている枠にそのキーを割り当てる。
⇧ と一緒に打つと、⇧ を組み合わせる。
⌘、⌃、⌥ との同時押し、Tab、Enter、Esc、矢印は画面の操作に使うので割り当てず、一覧から選ぶ。
保存先で使えないキーを打ったときは、変えずに理由を通知する。

<!-- @code src/ui/components/KeyEditor.tsx -->
<!-- @code src/ui/components/KeyDetails.tsx -->
<!-- @code src/core/model/key-slots.ts -->
<!-- @code src/core/keycode/modifiers.ts -->

## Key editor

編集欄は、左に押したときのキー、右に長押しを並べる。
切り替えずに両方を変えられるので、「どちらへ適用するか」を選ぶ操作は無い。
変えた時点で保存する。

1 つのキーの割り当ては、押す、長押し、2 回押す、押してから長押しの 4 つの枠（`KeySlots`）で扱う。
状態は raw keycode と Tap Dance の表だけが持ち、枠はそこから読む見方である。
どの keycode で保存するかは、利用者に選ばせず `assignSlots` が決める。

| 枠の組み合わせ                               | 保存する形                     |
| -------------------------------------------- | ------------------------------ |
| 押すだけ                                     | そのままの keycode             |
| 単独のキー ＋ 長押しの修飾キー               | mod-tap（`SGUI_T(KC_A)` など） |
| 単独のキー ＋ 長押しのレイヤー               | layer-tap（`LT2(KC_A)` など）  |
| 長押しだけ                                   | `MO(n)` か修飾キー             |
| 2 回押すを使う、または上の形で表せない長押し | Tap Dance                      |

Tap Dance は、このキーだけが使っている番号なら書き換え、ほかのキーも使っていれば空いている番号へ分ける。
要らなくなった番号は空に戻す。
空きが無いときと、保存先が受け付けない組み合わせは、変えずに理由を通知する。
判定時間は、元の Tap Dance の値、無ければ設定の tapping term を使う。

- 修飾キーのボタン（⌃ ⌥ ⇧ ⌘）は、押すキーへの組み合わせと、長押しの両方で重ねられる。QMK に名前の無い組（⌃⇧⌘ の長押しなど）は押せない
- 長押しの「レイヤーに移る」は、レイヤー 0 を除いて並べる。今いるレイヤーは押せない見た目にし、番号の位置を変えない
- 「なしにする」「外す」で枠を空にする
- 「下のレイヤーと同じ」はレイヤー 1 以上の Cornix で、「刻印どおりに戻す」は割り当てのある Mac で出す
- 2 回押すは Cornix のキーだけ、長押しはキーだけに出す。ノブには回したときのキーだけを出す
- 保存先で表せない操作は、押せない見た目にする

選んだキーに error か warning があれば、長押しの下に 1 件を文で出す。
「詳細」は一覧を置き換え、keycode の直接入力と、Cornix では盤面に出す名前を出す。
名前は raw keycode 式へ完全一致で割り当て、`keysync/labels.yaml` へ保存し、空欄で消す。

<!-- @code src/ui/keycode-catalog.ts -->

## Keycode picker

編集欄の一覧は、`文字` `ショートカット` `記号・数字` `F キー・移動` `メディア` `マウス` `レイヤー` `特殊` に分ける。
既定は `文字` で、手元のキーボードと同じ並びにする。
どの種類も 5 行以内に収め、種類を替えても高さを変えない。

保存先で使えない keycode は並べず、何も残らない行と種類も出さない。
`文字` だけは、消したキーの場所を空けて並びを保つ。
Cornix は wire で表せるか（`isVialKeycode`）、Mac は `macKeycodeSupport` で決め、判定表は UI へ複製しない。

左の修飾キーは、組み合わせと長押しのボタンが受け持つので一覧に置かない。
押す間だけのレイヤー移動（`MO`）も長押しが受け持ち、`レイヤー` には `OSL` `TG` `TO` `TT` `DF` を動きの言葉の行で並べる。
`RESET` `QK_BOOT` `EE_CLR` `DEBUG` はどの種類にも置かない。
押すだけで bootloader への移行や設定の消去が起きるためで、使うなら「詳細」で直接入力する。

一覧で選ぶと、組み合わせ済みの修飾キーは引き継ぐ（`pickKey`）。
記号（`!` など）の ⇧ は記号の一部とみなし、引き継がない。

<!-- @code src/ui/shortcuts.ts -->

## Named shortcuts

`actions.yaml`（[profile.md](./profile.md)）に名前を付けたショートカットがあれば、一覧の `ショートカット` に、ファイルの並び順で出す。
1 件ずつ名前と送るキーを出し、アプリと何が起きるかは title に出す。
幅が足りなければ、送るキーを隠して名前を残す。
1 行に 4 件を並べ、5 行を超える数になれば 1 行の件数を増やす。

選ぶと、ショートカットが送る keycode を、変えている枠に割り当てる。
配列セットのある workspace では、保存先がそれを名前へ置き換える。
どのショートカットかは keycode だけで決まるので、同じ keycode を送るものは 1 つにまとめ、名前を「/」でつないで出す。

- 修飾キーは引き継がない。ショートカットを選ぶときも、ショートカットから別のキーへ変えるときも同じである。名前の付いた 1 つの動作として扱うためである
- 盤面、編集欄、差分では、`labels.yaml` の名前よりショートカットの名前を優先する（`withActionLabels`）。配列の画像も同じ関数を使う
- 盤面の名前を `actions.yaml` が決めるキーには、「詳細」の名前の欄を出さない
- 定義は workspace を開くときに読む。Web UI からは変えず、サーバーも書き込みを拒む

<!-- @code src/ui/components/Board.tsx -->
<!-- @code src/ui/mac-workspace.ts -->
<!-- @code src/ui/mac-board.ts -->
<!-- @code src/ui/mac-keycap-labels.ts -->

## Mac board

物理配列ごとの `mac-keyboard.<layout>.yaml` を編集する。
workspace の必須ファイルではない。
状態は配列ごとに `ready` / `missing` / `error` へ閉じる（ADR 0025 / 0027）。

- `ready`: その配列の物理盤面（`macPhysicalLayout`）を描画し、割り当てを編集する
- `missing`: 盤面の位置に復旧を出し、選んだ配列と空の layer 0 だけを持つ初期ファイルを作れる
- `error`: 盤面の位置に parse 失敗の理由と再読込を出す

読み込みは `probeMacKeymap(store, layout)` が `readMacKeymapFor` を使う。
旧名 `mac-keyboard.yaml` は中の `layout` 宣言で解決する。
parse 失敗は `error` に閉じ込め、例外を外へ出さない。
保存キューは ready な配列ごとに 1 本持つ。

盤面、縮小図、編集欄は Cornix と同じ部品で描く。
割り当ての無いキーは、layer 0 では刻印どおりとして物理キャップ名を出し、layer 1 以上では割り当てなしとして出す（ADR 0050）。
選択は `{kind: "macKey", keyCode}` で、layer 番号空間は Vial と別に持つ。

layer 0 の刻印どおりのキーへ長押しを足すときは、そのキーが素通しで送る keycode（`passthroughKeycode`）を押したときのキーにする。
変えた結果が素通しと同じなら、割り当てを書かずに消す。
Mac には Tap Dance が無いので、keycode 1 つで表せない組み合わせは押せない見た目にする。
keycode 表示は Vial と同じ label 関数を使うが、layer 名は剥がして渡し、`createKeycodeTable` は呼ばない。
診断は `validateMacKeymap` の結果を Vial 側と分けて持つ。
kanata への適用はローカルサーバーが行い、Web UI は差分を見せて承認を送るだけである（ADR 0034・0049）。

<!-- @code src/ui/components/MacApplyDialog.tsx -->
<!-- @code src/ui/state/use-mac-apply.ts -->
<!-- @code src/ui/mac-apply-gate.ts -->
<!-- @code src/ui/mac-server.ts -->

## Mac apply

Mac を選んで「反映」を押すと、ローカルサーバーの適用 API（`local-server.md`）を呼んで kanata の設定ファイルを書き換え、常駐している kanata に読み直させる。
Web UI は kanata の設定ファイルにも kanata にも触れず、同じ origin へ JSON を POST するだけである（ADR 0034・0049）。

起動時に 1 回だけ、このマシンの内蔵配列をサーバーへ訊く。
サーバーへ届かない（サーバーを止めた、静的配信だけで開いた）ときは `unreachable` として扱う。

「反映」は常に押せ、進めないときは理由を通知する。
理由は `macApplyBlockedReason` が次の順で 1 つだけ返す。
前のものが解決しないと後ろを直しても進めないためである。

| 順  | 条件                             | 表示                                                 |
| --- | -------------------------------- | ---------------------------------------------------- |
| 1   | サーバーへ問い合わせ中           | サーバーに問い合わせ中                               |
| 2   | サーバーへ届かない               | サーバーに接続できない。just ui で起動する           |
| 3   | 配列を検出できない               | この Mac の配列を検出できない                        |
| 4   | 編集対象の配列がこのマシンと違う | この Mac は ANSI。JIS の設定は JIS の Mac で適用する |
| 5   | 設定ファイルが ready でない      | 設定ファイルを読み込めていない                       |
| 6   | 保存待ち                         | 保存中…                                              |
| 7   | 保存失敗・外部変更の競合         | 保存できていない                                     |
| 8   | error 診断がある                 | error があるため適用できない                         |

進めるときは、編集中の document の `macKeymapDigest` を添えて計画を頼み、modal に差分を出す。
差分は layer、キー（物理キャップ名）、割り当て（QMK 表記）、追加 / 変更 / 削除で並べ、error 以外の診断（Karabiner が内蔵キーボードを掴んでいる警告を含む）を添える。
layer の外の設定（閾値など）は、layer を「—」、キーを設定の名前で出す。
kanata が常駐していなければ、適用しても起動するまで効かないことと、`just mac service install` での登録を示す。
差分が無ければ「このマシンは最新」と出し、適用ボタンを無効にする。

計画の段階で止まったときは、kanata の設定に触れていないと明示して理由を出す。
digest が一致しないときは、画面の内容とサーバーが読んだファイルの絶対 path が違うと示し、再読込を置く。
保存の途中や、外部エディタや Git で書き換えた後に古い画面から適用するのを止めるためである。

適用すると、計画の fingerprint を送り返す。
計画の後に内容が変わっていれば、サーバーが返した新しい計画を見せ直す。
結果は次のとおり出す。

| 結果                    | 表示                                                                   |
| ----------------------- | ---------------------------------------------------------------------- |
| 適用した                | backup の path と、kanata が読み直したか（常駐していなければ登録手順） |
| verify が一致しない     | backup から戻す手順                                                    |
| kanata の読み直しに失敗 | 書き込みは巻き戻していないこと、kanata の出力、戻す手順                |
| 想定外の失敗            | 理由と、適用前の設定は `keysync/backups/` にあること                   |

計画中と適用中は modal を閉じられない。

<!-- @code src/ui/keycode-labels.ts -->
<!-- @code src/core/keycode/shifted.ts -->

## Keycode labels

keycode の表示は wire encode 用の表記とは分離し、`SHORT_LABELS` で Vial の刻印へ寄せる。
numpad、shift 済み記号、JIS 固有キー（`JYEN`、`KANA`、`HENK`、`MHEN`、`LANG1`、`LANG2`）は刻印を優先する。
純粋な `LSFT` / `RSFT` wrapper は入力結果の記号だけを表示し、`SGUI` など複合 modifier は既存の modifier 表示を維持する。
複合 modifier は含む modifier をすべて `⌃⌥⇧⌘` の順で並べる（`SGUI` は `⇧⌘`）。
長押しの動作は下段に示し、`hold` という文字自体は表示しない。
shift keycode の base / shifted 対応は core の単一定義元から一覧と盤面の両方へ提供し、ラベル表を複製しない。
workspace の表示名はこの既定表示より優先し、raw 式は title で確かめられる。
SVG / PDF では表示名と raw 式を併記する。

<!-- @code src/ui/components/panels/ValidationPanel.tsx -->
<!-- @code src/ui/diagnostics.ts -->

## Validation panel

「検査の結果」は診断を code ごとにまとめ、各行に記号、severity 名、code、message、対象を出す。
同じ code の診断は先頭 1 件を出し、残りは開閉できる行へ畳む。
severity（すべて、エラー、警告、情報）で絞り込める。
対象が key / encoder / layer / Mac のキーなら「〜へ」で盤面の layer と選択を移し、パネルを閉じてから盤面へ focus を戻す。
severity は診断の性質だけで決まり、Apply を止める判断は Apply 側の gate に委ねる。
同じパネルの下に参照の整合（Behaviors and references）を置く。

<!-- @code src/ui/components/ApplyDialog.tsx -->
<!-- @code src/ui/apply-gate.ts -->

## Apply modal steps

Cornix を選んで「反映」を押すと、未接続なら機器の選択を開き、この接続で未読なら実機を読み、控えを保存し、確認を出すまで続けて進む。
人が決めるのは確認の 1 回だけで、確認するまで 1 件も書き込まない。
gate は validation の診断に、実機 definition の digest の不一致と実機 write 未対応の差分を error として足して評価する。

| 段階   | 出すもの                                                   | できる操作               |
| ------ | ---------------------------------------------------------- | ------------------------ |
| 準備   | 読み込みか控えの保存の進み具合。失敗したら理由             | やめる、失敗時はもう一度 |
| 確認   | 変更の一覧、書き方だけの差の件数、承認する warning、error  | やめる、反映する         |
| 反映中 | verify 済みの件数、往復の進み具合、いま書いている 1 件     | 中断                     |
| 完了   | 反映した件数と、電源を切った後に残るかは確かめていないこと | 閉じる                   |
| 中断   | 止まった理由と、反映できた件数、やり直し方                 | 閉じる                   |

差分が 0 件なら、確認の代わりに「Cornix LP は最新」と出す。
差分が無いか error があれば書き込みは起きないので、控えを保存しない。
控えは `keysync/backups/` と `keysync/backups/latest.vil` へ保存し、保存できなければ確認へ進まない。

変更は、位置と、前と後の動作を編集欄と同じ言葉で 1 行ずつ出し、raw 式は title に残す。
2 回押しの行には、それを使うキーの位置を添える。
warning は診断 id 単位の checkbox で承認させ、承認は `keysync/acknowledgements.json` へ保存する。
承認は根拠の値ごとに記録し、差分が変わると gate の fingerprint により外れる。
書き込みは gate が開き、確認した plan と同じ fingerprint の plan だけで始める。

書き込みを始めた後は「中断」だけを出し、Esc では何もしない。
残り時間は推定しない。
中断した状態は持ち越さず、次の「反映」は full read からやり直す。
中断の直後に押し直したときは、書きかけの 1 件が終わるのを待ってから始める。
すべての operation の verify を終えたら実機を full read し直し、current と desired が一致した状態へ収束させる。
反映済みの差分を残したままにすると、同じ内容をもう一度書き込めてしまうためである。

<!-- @code src/ui/apply-dialog-view.ts -->
<!-- @code src/ui/ApplyDialogContainer.tsx -->

## Apply modal layers

「反映」の modal は、接続、表示値計算、純粋描画の 3 層に分ける（ADR 0054）。\
接続の `ApplyDialogContainer` は `useApply` の状態と `App` が集めた差分、gate、表示名、承認を `buildApplyDialogView` へ渡し、できた値と callback を `ApplyDialog` へ渡す。\
表示値計算の `buildApplyDialogView` は、段階、変更の行、承認の対象にする warning、書き込み中の 1 件、中断の理由の文を値にする純粋関数である。\
段階は Core の `ApplyState` の phase を優先し、書き込み前だけ `step` で決める。\
純粋描画の `ApplyDialog` は受け取った値を描くだけで、dialog の開閉と見出しへの focus だけを局所の状態として持つ。\
枠の `ReflectDialog` と変更の行の `ChangeRow` は、Mac の確認と共有する。\
view は `src/ui/state/use-*` と device / server のモジュール、接続層（`src/ui/*Container.tsx` と `src/ui/App.tsx`）を import しない。\
この規約は構造検査が強制する。

<!-- @code src/ui/components/panels/DevicePanel.tsx -->

## Device panel

Cornix の「接続・バックアップ」は、手で行う接続、切断、読み込み直しと、控えの読み込みを置く。
ふだんは「反映」が接続から読み込みまで進めるので、反映の入口は置かない。
読み込み中は往復回数（総数が分かるときは総数も）を出し、読み込んだら時刻と往復回数、実機と workspace の UID と definition の一致を出す。
「控えを読み込む」は `keysync/backups/latest.vil` を目標状態へ読み込むだけで、実機にも `keymap.yaml` にも書き込まない。
「元に戻す」で取り消せ、「反映」で実機へ書き戻せる。
Cornix が ready でなければ無効にする。

Mac の「判定時間・適用先」は、適用先、判定時間、kanata の設定の書出を置く。
長押しと見なすまでの時間（tapping term）は Enter か focus を外したときに保存し、50〜1000 の整数でなければ保存せずに欄の下へ理由を出す（ADR 0044）。
続けて打つときの猶予（Flow Tap）も同じ規則で保存する。範囲は 0〜1000 で、0 は無効（ADR 0047）。
保存は `mac-keyboard.<layout>.yaml` までで、kanata への反映には「反映」が要る。

<!-- @code src/ui/components/panels/TypingPanel.tsx -->
<!-- @code src/ui/state/use-mac-apply.ts -->

## Typing panel

打鍵テストは Mac の mod-tap の閾値を実測で調整するパネルで、Mac を選んでいるときだけ開ける（ADR 0045）。
採点の規則は `typing-trial.md` にある。

パネルは「閾値を決めて反映する」「課題を選ぶ」「打って採点する」「閾値ごとの成績」を上から並べる。
閾値欄は「判定時間・適用先」と同じ保存の経路を使い、Enter か focus を外したときに `mac-keyboard.<layout>.yaml` へ保存する。
「反映」は header の「反映」と同じ modal を開き、パネルは閉じない。

閾値の欄の下には、kanata で効いていると確かめた閾値を出す。
確かめたと扱うのは、このセッションで適用して kanata が読み直したときと、計画で差分が無く kanata が常駐していると分かったときだけである。
確かめていなければその旨を、yaml と食い違っていれば両方の値を出す。
状態文は 2 行分の高さを確保し、文の長さでカードの高さを変えない。

課題の選択肢は文章課題の名前、hold 課題、自由入力の順に並べる。
自由入力の欄は常に置き、自由入力を選んでいないときは無効にする。選び替えでカードの高さを変えないためである。
課題の文の下に、確かめることと、この keymap で押す mod-tap の位置を出す。この欄は 2 行分の高さを確保する。

入力欄は `role="textbox"` の要素で、`keydown` をすべて `preventDefault` してから記録する。
⌘A などのブラウザの動作と、Esc による dialog の close を起こさないためである（利用者の keymap では Tab が Esc になる）。
修飾の無い Enter で採点し、キーの autorepeat は記録しない。
入力欄と結果欄は高さを固定し、打った量や結果の有無で下の成績表を動かさない。

結果は期待の文を並べ、合わなかった箇所を印で囲んで出力を上付きで添える。
誤爆は error 色、脱落は取り消し線で示す。
その下に正解率、分類ごとの件数、訂正の回数、数えなかった未入力の数、誤爆した組を出す。

成績表は閾値ごとに試行数、文章課題の正解率、誤爆、脱落、入れ替わり、その他（誤字と余分）、hold 課題の成功率を並べる。
いま効いている閾値の行を強調する。
記録は App の state に持つため、パネルを閉じても残り、再読込で消える。

入力欄は keydown と keyup をすべて記録する（ADR 0046）。採点に使わない修飾キー単独、autorepeat、Enter も含む。
採点のたびに、その試行の全イベントと採点の集計を `keysync/typing-logs/<UTC 時刻>-browser.jsonl` へ保存し、状態欄に保存先を出す。
採点の直後に届く離し（Enter など）は、次の試行の頭に入れない。
ログの形式は `typing-log.md` にある。

<!-- @code src/ui/components/panels/OverviewPanel.tsx -->
<!-- @code src/ui/overview-model.ts -->

## Overview layer grid

「全レイヤーの一覧・印刷」は、文字入りの盤面をレイヤーごとのカードで並べる。
初期表示は layer 0 と、物理キー・encoder・Tap Dance・Combo の keycode 領域から参照される layer だけとし、参照元の無い layer は checkbox で表示する。
参照ありの判定は表示用の集計で、既存の reachability 診断、severity、Apply gate を変更しない。

各カードは番号、名前の入力、「開く」、キーとノブ全件の盤面、入口のキーの位置を出す。
layer 名は Enter または blur で trim して `keysync/labels.yaml` へ保存し、空文字は名前を削除し、Esc は入力だけを取り消す。
2 回押しを使うキーがあれば、その動作と使用箇所数を下に並べる。
SVG / PDF の書出は、盤面で選択中の layer を `keysync/generated/keymap-layer-N.*` へ書き出す。

<!-- @code src/ui/components/panels/FilesPanel.tsx -->
<!-- @code src/ui/browser-files.ts -->
<!-- @code src/ui/browser-export.ts -->

## Browser import / export

「保存した配列・読み書き」は、名前を付けた配列、`.vil` の読込・書出、ファイルの読み直し、アイコンの見た目を置く。
Cornix が ready でなければ `.vil` の読込・書出を無効にし、理由を出す。
再読込は workspace が開いていれば使える。

`.vil` 読込はファイル選択後に parse し、現在 workspace の definition binding を維持したまま `keymap.yaml` の desired state へ保存する。
UID や容量が実機と異なる場合は通常の validation / Apply gate で止める。
VIL、SVG、PDF の書出は workspace の Git 管理外である `keysync/generated/` へ保存する。
SVG / PDF は renderer へ選択中の layer を渡し、CLI と同じ座標と表示名の規則を使う。
いずれも実機への write を開始しない。

kanata の設定の書出は「判定時間・適用先」が担う。
保存先は `keysync/generated/kanata.kbd` である。
生成元は編集中の in-memory document であり、ディスクを再読しない（ADR 0025）。
error が 1 件でもあれば書き出さない。
kanata が読む設定ファイルへ書くのは CLI の `keysync mac apply` とローカルサーバーの適用 API だけで、Web UI 自身は書かない（ADR 0034・0049）。

<!-- @code src/ui/state/use-keymap-variants.ts -->
<!-- @code src/ui/keymap-variant-view.ts -->

## キーマップの保持

「保存した配列・読み書き」は、ヘッダーで選んでいる編集対象の保持したキーマップを一覧し、名前を付けた保持、切り替え、削除を置く（ADR 0053）。
ロジックは workspace 層の `keymap-variants.ts` で、Web UI は `ServerWorkspaceStore` を渡して呼ぶだけである。

- 一覧と、現在の内容と一致する保持の名前は、パネルを開いたとき、編集対象を変えたとき、操作のあとに取り直す。編集のたびには取り直さない
- 一致する保持が無ければまだ名前を付けていないと出し、一致している保持の「切り替え」は無効にする
- 名前は `KEYMAP_VARIANT_NAME` で検査し、合わなければ理由を出して保持を無効にする。同名があれば上書きの確認を挟む
- workspace のどのファイルでも保存キューが `saving` か失敗（`error` / `conflict`）なら保持と切り替えを止める（`variantBlockedReason`）。切り替え後の読み直しは workspace 全体をディスクから読むので、別の対象に画面だけの編集が残っていても消さないためである。削除は止めない
- 適用対象を読めていなければ保持を無効にする。切り替えは適用対象が無くても使える
- 切り替えは適用対象のファイルを書き戻し、`adoptStore` でディスクから読み直す。実機や kanata への適用は行わない

<!-- @code src/ui/components/panels/BehaviorsPanel.tsx -->
<!-- @code src/ui/components/panels/ValidationPanel.tsx -->
<!-- @code src/ui/behavior-edit.ts -->

## Behaviors and references

「同時押し・2 回押し・判定時間」は、Combo、Tap Dance、Settings の tab で、前の 2 つは使用中の件数を tab に出す。
2 回押しはふだん盤面の編集欄で変えるので、ここは判定時間と細かい値を変えるときに使う。
使っていない entry は畳み、checkbox で出す。
Settings は Cornix LP 公式 firmware V1.12 で確認した qsid 辞書の名前で出し、辞書に無い qsid は `qsid N` の raw 表記を残す。
保存形式と validation は常に qsid を正とする。
各値は Enter または blur で Core の編集結果として `keymap.yaml` へ保存し、keycode の欄には表示名を補助表示する。
timeout と設定値は 0〜65535 の整数だけを保存し、範囲外や空欄は保存せず、欄の下と通知に理由を出す。

Cornix の参照は dynamic entry の usages / unused と layer の unreachable を、診断とは別の情報として「検査の結果」に出す。
Mac の参照はファイル、物理配列、適用先、kanata の対象（`macos-dev-names-include`）、layer 数、割り当て数、kanata 非対応の件数を出す。
検出した内蔵配列は Browser では出さず、CLI が apply / diff のときに検出すると書く。
表示名の変更は validation、diff 判定、Apply fingerprint へ影響しない。

<!-- @code src/ui/components/Workspace.tsx -->
<!-- @code src/ui/workspace-probe.ts -->

## Workspace recovery

workspace を読めた時点で成立する。
`keymap.yaml` の欠落や parse 失敗は Cornix 対象へ閉じ、Mac の編集を止めない。
Cornix を選んだときだけ、盤面の位置に keymap 欠落、旧 digest binding、改名前の管理ディレクトリ、その他の読み込み失敗を分けて復旧操作を出す。
keymap 欠落からの初期化は、接続が無ければ機器の選択を開いてから full read し、workspace ファイルを作るだけで実機へ write しない。
Mac の配列ファイルが無い、または読めないときも、その配列を選んだときだけ盤面の位置に復旧を出す。
復旧の間は縮小図と編集欄を出さない。
workspace 自体を読めなかったときは、入口に理由と再読込を出す。
