# CLI から Cornix LP への書き込み

`keysync cornix` を足した。\
判断は [ADR 0064](../../decisions/0064-cornix-write-from-cli.md)、仕様は [Cornix LP の CLI](../../specs/cornix-cli.md) にある。

## 確かめたこと

- 偽の機器で、差分、確認、書き込み、読み直し、中断、やり直し、元へ戻す操作を通した。\
  definition は、fixture を xz で圧縮したものを偽の機器から配り、Node で開いた。
- 利用者のルールの error で書き込みが止まることも、偽の機器で通した。
- `node-hid` 3.5.0 の binding は、クラウドの devShell では libudev が無く読み込めなかった。\
  macOS 用の binding は、読み込みを試していない。

## 残したこと

- 実機では動かしていない。確かめる項目は ADR 0064 の Open Question にある。
- Linux からの接続は対象にしていない。
