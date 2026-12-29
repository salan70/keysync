import type { CellLook } from "../board-cells.ts";

/** レイヤーの色の数。5 つ目からは色を付けない。同じ色を使い回すと、別のレイヤーを同じものに見せるためである。 */
const COLORS = ["layer-1", "layer-2", "layer-3", "layer-4"] as const;

/**
 * レイヤーの色の class。起点のレイヤー 0 には色を付けない。
 *
 * 縮小図と、そのレイヤーへ移るキーに同じ色を付けて対応を見せる。番号も必ず併記する。
 */
export function layerColor(layer: number | undefined): string {
  return layer === undefined ? "" : (COLORS[layer - 1] ?? "");
}

/** 割り当ての有無による見え方の class。盤面、縮小図、一覧で同じものを使う。 */
export const LOOK_CLASS: Readonly<Record<CellLook, string>> = {
  assigned: "is-assigned",
  empty: "is-empty",
  transparent: "is-transparent",
  original: "is-original",
};
