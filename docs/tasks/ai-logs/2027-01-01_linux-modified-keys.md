# Linux の修飾付き keycode

`LSFT(KC_1)`、`C_S(KC_TAB)`、`KC_EXLM` などを keyd の `S-1`、`C-S-tab` の形にした。\
利用者が Linux JIS の配列を組み替え、記号と ⌃Tab で必要になった。

ADR 0042 の展開規則に行を足すだけで、engine と適用の流れは変えていない。\
Mac で同じ範囲を扱うと決めた ADR 0043 に合わせ、入れ子の修飾は error のままにした。

## 確かめたこと

- keyd 2.6.0 の `keyd check` に、利用者の実際の設定から作った `keyd.conf` を通した。
- `KC_LCTRL` は `leftcontrol` と書くと `keyd check` が拒んだ。修飾 layer（`layer(control)`）に直した。

## 残したこと

- 実機の Linux では動かしていない。
