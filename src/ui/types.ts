import type { MacKeyboardLayout } from "../core/mac-keymap/types.ts";

/** header の radiogroup が選ぶ編集対象。 */
export type EditTarget =
  | { readonly kind: "cornix" }
  | { readonly kind: "mac"; readonly layout: MacKeyboardLayout };

/** 編集対象ごとに現在地（layer、選択）を持つための鍵。 */
export type TargetKey = "cornix" | MacKeyboardLayout;

export function targetKeyOf(target: EditTarget): TargetKey {
  return target.kind === "cornix" ? "cornix" : target.layout;
}

/** 「⋯」から画面中央のパネルで開く作業。割り当てと「反映」はパネルではなく常設する。 */
export type PanelId = "overview" | "behaviors" | "validation" | "device" | "typing" | "files";

export type Selection =
  | { readonly kind: "key"; readonly row: number; readonly col: number }
  | { readonly kind: "encoder"; readonly index: number; readonly direction: "ccw" | "cw" }
  /** Mac盤面のキー。位置はKarabinerの`key_code`名（ADR 0025）。 */
  | { readonly kind: "macKey"; readonly keyCode: string };

/** 編集欄の左側で変える枠。長押しは右側に常に出すので含めない。 */
export type SlotId = "tap" | "doubleTap" | "tapThenHold";
