# コードと docs/specs/ のリンクを検証する Kokoronome（旧 DocBridge）。
#
# 版とチェックサムの定義元はこのファイルだけ。配布元の実行ファイルをそのまま入れる。
# 上げるときは version と、リリースの SHA256SUMS の 4 つの値を書き換え、
# `kokoronome init --yes --claude --force` で Skill を更新する。
{ stdenvNoCC, fetchurl }:

let
  version = "0.19.0";

  assets = {
    aarch64-darwin = {
      target = "aarch64-apple-darwin";
      sha256 = "988cf6dba682bbda2f67f133bbfbcead9d2e3361881ab4420a61eb526635b4f3";
    };
    x86_64-darwin = {
      target = "x86_64-apple-darwin";
      sha256 = "5b52c923c3f78712a1c282047bb0cc6ce5019f2362c0d7e7c76f32110d3fd785";
    };
    aarch64-linux = {
      target = "aarch64-unknown-linux-musl";
      sha256 = "ce58990081d1899dfbdf4c17901b4d78e276ab10ad50fedd84f6215690cb1cc9";
    };
    x86_64-linux = {
      target = "x86_64-unknown-linux-musl";
      sha256 = "74f4c367c915be25c24529daaccf472e08ffc59b6702f94ada2f0f4cab888742";
    };
  };

  asset = assets.${stdenvNoCC.hostPlatform.system};
in
stdenvNoCC.mkDerivation {
  pname = "kokoronome";
  inherit version;

  src = fetchurl {
    url = "https://github.com/salan70/kokoronome/releases/download/v${version}/kokoronome-${asset.target}";
    inherit (asset) sha256;
  };

  dontUnpack = true;
  # macOS の実行ファイルは署名済みなので、strip などで書き換えない。
  dontFixup = true;

  installPhase = ''
    install -Dm755 $src $out/bin/kokoronome
  '';

  meta.mainProgram = "kokoronome";
}
