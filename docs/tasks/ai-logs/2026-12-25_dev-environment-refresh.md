# 開発環境の整備

再開にあたり、開発環境をほかの自分のリポジトリの運用にそろえた。\
AI の基盤の判断は [ADR 0057](../../decisions/0057-ai-foundation-refresh.md) にある。

## 変えたこと

- 依存パッケージを上げた（Vite 7 → 8、`@vitejs/plugin-react` 5 → 6、TypeScript 5.9 → 7.1、React 19.2 → 19.3）。\
  `pnpm audit` の 8 件（critical 1、high 2 を含む）が 0 件になった。\
  `@types/node` は実行環境の Node.js 24 に合わせて 24 系に留めた。
- flake の nixpkgs を 2 つから 1 つにした。\
  これまでの `nixos-unstable` の commit をそのまま使うので、kanata の store path は変わらず、Mac の入力監視の許可を与え直す必要はない（`aarch64-darwin` の path を前後で比べた）。
- CI の 3 つの workflow を `check` にまとめ、`just build` を足した。
- `just setup` で `pnpm install` まで済むようにした。
- 汎用の `code-reviewer` agent を消した。\
  レビューは pstack の `interrogate` と `/code-review` で足り、指示の「良い点を必ず認める」が `AGENTS.md` の対話原則と食い違っていた。

## 残したこと

- DocBridge は 0.13.0 のまま。\
  0.17.0 は npm を離れて単体の実行ファイルになり、設定の書式とリンクの書き方も変わった。\
  コードと仕様の 280 組のリンクの移行になるので、別の作業にする。
- `spikes/` は ADR とコードが根拠として参照しているので残した。
