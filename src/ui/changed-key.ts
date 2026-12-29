import type { MacKeymapDocument } from "../core/mac-keymap/types.ts";
import type { VilDocument } from "../core/vil/types.ts";
import type { Selection } from "./types.ts";

type EditableDocument = VilDocument | MacKeymapDocument;

/**
 * 2 つの目標状態で割り当てが違う最初のキー。元に戻したときに、どこが変わったかを見せるために使う。
 * キー以外（2 回押しの中身、判定時間など）だけの違いなら `undefined`。
 */
export function firstChange(
  before: EditableDocument,
  after: EditableDocument,
): { readonly layer: number; readonly selection: Selection } | undefined {
  if (!("layout" in before) || !Array.isArray(before.layout)) {
    return firstMacChange(before as MacKeymapDocument, after as MacKeymapDocument);
  }
  return firstCornixChange(before as VilDocument, after as VilDocument);
}

function firstCornixChange(
  before: VilDocument,
  after: VilDocument,
): ReturnType<typeof firstChange> {
  for (const [layer, rows] of after.layout.entries()) {
    for (const [row, cols] of rows.entries())
      for (const [col, keycode] of cols.entries())
        if (before.layout[layer]?.[row]?.[col] !== keycode)
          return { layer, selection: { kind: "key", row, col } };
    for (const [index, turns] of (after.encoderLayout[layer] ?? []).entries())
      for (const [direction, keycode] of turns.entries())
        if (before.encoderLayout[layer]?.[index]?.[direction] !== keycode)
          return {
            layer,
            selection: { kind: "encoder", index, direction: direction === 0 ? "ccw" : "cw" },
          };
  }
  return undefined;
}

function firstMacChange(
  before: MacKeymapDocument,
  after: MacKeymapDocument,
): ReturnType<typeof firstChange> {
  for (const [layer, assignments] of after.layers) {
    const previous = before.layers.get(layer);
    for (const keyCode of new Set([...assignments.keys(), ...(previous?.keys() ?? [])]))
      if (previous?.get(keyCode) !== assignments.get(keyCode))
        return { layer, selection: { kind: "macKey", keyCode } };
  }
  return undefined;
}
