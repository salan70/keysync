# 配列セットの切り替え

`keysync use <name>` を足した。判断は [ADR 0063](../../decisions/0063-switch-keymap-profile.md) にある。

## 確かめたこと

- 偽の kanata、keyd、Cornix LP で、切り替え、失敗したときの復元、確認後の変化の検出を test した。
- クラウドの Linux で CLI を起動し、keyd が無いときに指定を変えずに止まることを確かめた。

## 確かめていないこと

- Mac の実機での反映と復元。
- 実機の Cornix LP への書き込み（ADR 0064 の Open Question と同じ）。
