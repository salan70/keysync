{
  description = "KeySync — 複数のキーボードのキーマップを管理するツール";

  inputs = {
    # 更新すると kanata の path が変わり、Mac で入力監視とアクセシビリティの許可を与え直すことになる。
    # 上げるときは nix/kanata.nix の注意も読む。
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  # このフレークの責務はツールチェーンの固定と、端末への導入の入口（apps.install）だけ。
  # 導入は clone 前に動く必要があるため flake に置く（ADR 0051）。
  # それ以外のコマンドの定義元は justfile（`just --list` で一覧）。両者で重複させない。
  outputs = { self, nixpkgs, flake-utils, ... }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; };
        kanata = pkgs.callPackage ./nix/kanata.nix { };
        kokoronome = pkgs.callPackage ./nix/kokoronome.nix { };
      in
      {
        packages.kanata = kanata;

        # `nix run github:salan70/keysync#install` で、clone から OS ごとの準備までを行う。
        apps.install = {
          type = "app";
          program = pkgs.lib.getExe (pkgs.writeShellApplication {
            name = "keysync-install";
            runtimeInputs = [ pkgs.git ];
            text = builtins.readFile ./tools/install.sh;
          });
          meta.description = "KeySync を Mac / Omarchy へ導入する";
        };

        devShells.default = pkgs.mkShell {
          packages = [
            pkgs.nodejs_24
            pkgs.pnpm
            pkgs.just
            pkgs.direnv
            pkgs.pre-commit
            pkgs.oxlint
            pkgs.oxfmt
            pkgs.markdownlint-cli2
            kokoronome
          ] ++ pkgs.lib.optionals pkgs.stdenv.hostPlatform.isDarwin [
            kanata # Mac の engine（ADR 0049、0051）
          ];

          # tools/devshell.sh（hook 用の再入ラッパー）は KEYSYNC_QUIET=1 で出力を抑える。
          # KEYSYNC_DEVSHELL は「この flake の devShell 内」の目印。他プロジェクトの
          # nix shell（IN_NIX_SHELL）と区別し、ピン留めと違う版を使わないようにする。
          # Git フックがまだ無い clone（クラウドの新しいコンテナなど）では、ここで入れる。
          # 入れ忘れると、commit と push の検査が黙って飛ばされるため。
          shellHook = ''
            export KEYSYNC_DEVSHELL=1
            keysync_root="$(git rev-parse --show-toplevel 2>/dev/null)"
            if [ -f "$keysync_root/nix/kokoronome.nix" ] && [ -z "$(git config core.hooksPath)" ] &&
              { [ ! -e "$(git rev-parse --git-path hooks/pre-commit)" ] ||
                [ ! -e "$(git rev-parse --git-path hooks/pre-push)" ] ||
                [ ! -e "$(git rev-parse --git-path hooks/commit-msg)" ]; }; then
              (cd "$keysync_root" && just install-git-hooks) >&2 || echo "Git フックを入れられませんでした。just setup で入れ直してください。" >&2
            fi
            unset keysync_root
            if [ -z "''${KEYSYNC_QUIET:-}" ]; then
              echo "KeySync"
              echo "  Node.js: $(node --version 2>/dev/null || echo 'not available')"
              echo "  pnpm:    $(pnpm --version 2>/dev/null || echo 'not available')"
              echo "  コマンド一覧: just --list"
            fi
          '';
        };

        formatter = pkgs.nixfmt;
      });
}
