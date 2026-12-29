# 配列のルール

`rules.ts` と `keysync lint` を足し、違反を CLI、Web UI、反映の手順に出した。\
判断は [ADR 0062](../../decisions/0062-keymap-rules.md)、仕様は [配列のルール](../../specs/rules.md) にある。

## 確かめたこと

- 利用者の実際の設定の複製で 4 つのルールを動かし、違反の場所が合うことを見た。\
  型の検査を含む初回は約 0.3 秒、2 回目からは約 0.15 秒だった。
- ルールからファイル、通信、`process` に届かないこと、終わらないルールが止まることを test で確かめた。\
  Node.js の `--permission` だけでは `fetch` が動いた。
  - 偽の kanata で Web UI を開き、キーを変えて保存すると違反の件数が増えることを見た。\
    `rules.ts` を壊すと、検査できないことが error で出た。

## 残したこと

- macOS と Cornix LP の実機では動かしていない。
- エディタで `rules.ts` を開くと、`keysync/rules` の型を見つけられない。\
  `keysync lint` は自分で型を渡すので動く。
