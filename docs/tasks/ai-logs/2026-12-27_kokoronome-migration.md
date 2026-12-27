# Kokoronome 0.19.0 への移行

[Issue #41](https://github.com/salan70/keysync/issues/41) に沿って、DocBridge 0.13.0（npm 版）を Kokoronome 0.19.0（単体の実行ファイル）に置き換えた。

## 変えたこと

- 文書の `@code <ファイル>#<シンボル>` 280 行を、`@code <ファイル>` 175 行にした。\
  コードの `@doc` 280 行は消した。
- 実行ファイルは `nix/kokoronome.nix` が版とチェックサムを固定し、devShell に入れる。\
  `.docbridge-version` と `tools/docbridge*.sh` は消した。
- `src/ui/components/index.ts` を消した。\
  `.tsx` の部品を DocBridge に見せるためだけの再 export で、どこからも import されていなかった。\
  28 本のリンクは、部品の本体の `.tsx` に付け替えた。
- `related-gate` の代わりの `kokoronome review` は、比較先を `origin/main` にした。\
  pre-commit は成功した hook の出力を隠すので、`verbose: true` を付けて報告を表示する。

## 確かめたこと

- 移行前の `docbridge graph --json` の 280 組をファイル単位にまとめると 175 組で、`kokoronome links --json` の 175 本と一致した。\
  違いは、節の ID の `write-commands` が `write_commands` になった 1 件の表記だけ。

## 失ったこと

- リンクからシンボルの名前が消えた。\
  280 組のうち 116 組は、節の本文にもシンボルの名前がない。\
  どのシンボルを指していたかは、この commit より前の履歴で分かる。

## 残したこと

- `tools/pstack/overlays/` の 3 か所は DocBridge の名前のまま。\
  上書きを直す前にユーザーの承認が要る。
