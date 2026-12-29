/**
 * 盤面 1 枚に並べるキーの表示値。React に依存しない純関数。
 *
 * Cornix LP のキーとノブ、Mac のキーを同じ `BoardCell` にそろえ、大きい盤面とレイヤーの縮小図が同じ値を描く。
 */

import { createKeycodeTable } from "../core/keycode/table.ts";
import { passthroughKeycode } from "../core/mac-keymap/key-codes.ts";
import type { MacKeymapDocument } from "../core/mac-keymap/types.ts";
import type { buildKeymapView } from "../core/model/keymap-view.ts";
import { EMPTY_SLOTS, readSlots, type KeyHold, type KeySlots } from "../core/model/key-slots.ts";
import { classifyKeycode } from "../core/validation/keycode-vocabulary.ts";
import type { VilDocument } from "../core/vil/types.ts";
import type { KeyShape } from "../render/geometry.ts";
import { keycodeLabel, type WorkspaceLabels } from "../workspace/labels.ts";
import { boardSubjectKey } from "./diagnostics.ts";
import { keyText, modifierSymbol } from "./keycode-labels.ts";
import { macBoardEntries } from "./mac-board.ts";
import { macKeycapLabel } from "./mac-keycap-labels.ts";
import { cornixPlaceName, cornixPlaceShortName, knobName, selectionId } from "./place-names.ts";
import type { Selection } from "./types.ts";

type KeymapView = ReturnType<typeof buildKeymapView>;
type KeycodeTable = ReturnType<typeof createKeycodeTable>;

/** 割り当ての有無による見え方。 */
export type CellLook =
  | "assigned"
  /** 何も出さない。 */
  | "empty"
  /** 下のレイヤーの割り当てを使う。 */
  | "transparent"
  /** Mac の割り当ての無いキー。刻印どおりに動く。 */
  | "original";

export interface BoardCell {
  readonly id: string;
  readonly selection: Selection;
  readonly shape: KeyShape;
  /** ノブを回す向き。押すキーは `undefined`。 */
  readonly turn: "ccw" | "cw" | undefined;
  readonly look: CellLook;
  readonly slots: KeySlots;
  /** 保存している keycode。Mac の割り当ての無いキーは `undefined`。 */
  readonly keycode: string | undefined;
  readonly main: string;
  readonly sub: string | undefined;
  /** 押すと移るレイヤー。色を付ける。 */
  readonly layer: number | undefined;
  /** 位置の呼び名。 */
  readonly place: string;
  /** レイヤーへの入口として呼ぶときの短い名前。 */
  readonly shortName: string;
  /** 読み上げに使う、位置と割り当ての全文。 */
  readonly description: string;
}

/** ノブ index ごとの、押す側のキー。回す 2 方向はこのキーの真上に置く。 */
const KNOB_PRESS_KEYS: readonly (readonly [number, number])[] = [
  [2, 6],
  [5, 6],
];
const KNOB_HEIGHT = 0.72;

/** 長押しの文字。`long` は編集欄と読み上げ、短い方は keycap に使う。 */
export function holdText(hold: KeyHold, labels: WorkspaceLabels, long = false): string {
  switch (hold.kind) {
    case "modifiers":
      return modifierSymbol(hold.wrapper);
    case "layer": {
      const name = labels.layers.get(hold.layer);
      if (long) return `レイヤー ${hold.layer}${name === undefined ? "" : `（${name}）`}`;
      return name ?? `L${hold.layer}`;
    }
    case "other":
      return keyText(hold.keycode, labels).main;
  }
}

/** 割り当てを「A、長押し ⌘、2 回押す B」の 1 文にする。差分の表と読み上げで使う。 */
export function describeSlots(
  slots: KeySlots,
  labels: WorkspaceLabels,
  table?: KeycodeTable,
): string {
  const text = (keycode: string): string => {
    const { main, sub } = keyText(keycode, labels, table);
    return keycode === "KC_TRNS"
      ? "下のレイヤーと同じ"
      : sub === undefined
        ? main
        : `${main} ${sub}`;
  };
  const parts = [
    slots.tap === undefined ? undefined : text(slots.tap),
    slots.hold === undefined ? undefined : `長押し ${holdText(slots.hold, labels, true)}`,
    slots.doubleTap === undefined ? undefined : `2 回押す ${text(slots.doubleTap)}`,
    slots.tapThenHold === undefined ? undefined : `押してから長押し ${text(slots.tapThenHold)}`,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? "なし" : parts.join("、");
}

function cellText(
  slots: KeySlots,
  name: string | undefined,
  labels: WorkspaceLabels,
  table: KeycodeTable | undefined,
): { readonly main: string; readonly sub: string | undefined; readonly layer: number | undefined } {
  const tap = slots.tap === undefined ? undefined : keyText(slots.tap, labels, table);
  const hold = slots.hold === undefined ? undefined : holdText(slots.hold, labels);
  const lexeme = slots.tap === undefined ? undefined : classifyKeycode(slots.tap);
  const main = name ?? tap?.main ?? hold ?? "";
  const sub = [
    main === hold ? undefined : (hold ?? tap?.sub),
    slots.doubleTap === undefined && slots.tapThenHold === undefined ? undefined : "2 回",
  ].filter((part) => part !== undefined);
  return {
    main,
    sub: sub.length === 0 ? undefined : sub.join(" "),
    layer:
      slots.hold?.kind === "layer"
        ? slots.hold.layer
        : lexeme?.kind === "layerSwitch"
          ? lexeme.layer
          : undefined,
  };
}

function lookOf(slots: KeySlots): CellLook {
  if (slots.tap === "KC_TRNS" && slots.hold === undefined) return "transparent";
  return Object.values(slots).every((slot) => slot === undefined) ? "empty" : "assigned";
}

/** Cornix LP の 1 レイヤー。ノブの回す方向も、押すキーの上に並べて含める。 */
export function cornixCells(
  view: KeymapView,
  document: VilDocument,
  layer: number,
  labels: WorkspaceLabels,
  table: KeycodeTable,
): readonly BoardCell[] {
  const build = (
    keycode: string,
    base: Pick<BoardCell, "selection" | "shape" | "turn" | "place" | "shortName">,
  ): BoardCell => {
    const slots = readSlots(keycode, document.tapDance);
    return {
      ...base,
      id: selectionId(base.selection),
      look: lookOf(slots),
      slots,
      keycode,
      ...cellText(slots, keycodeLabel(labels, keycode), labels, table),
      description: `${base.place}: ${describeSlots(slots, labels, table)}`,
    };
  };
  const keys = view.keys.filter((key) => key.position.layer === layer);
  const cells = keys.map(({ position: { row, col }, physical, keycode }) =>
    build(keycode, {
      selection: { kind: "key", row, col },
      shape: physical,
      turn: undefined,
      place: cornixPlaceName(row, col),
      shortName: cornixPlaceShortName(row, col),
    }),
  );
  const bottom = Math.max(0, ...keys.map(({ physical }) => physical.y + physical.height));
  const knobs = view.encoders
    .filter((encoder) => encoder.layer === layer)
    .map(({ index, direction, keycode }) => {
      const at = KNOB_PRESS_KEYS[index];
      const press = keys.find(
        ({ position }) => position.row === at?.[0] && position.col === at?.[1],
      )?.physical;
      // 押すキーが分からないノブは、盤面の下に 1 列で並べて必ず見せる。
      const x = press?.x ?? index;
      const top = press === undefined ? bottom + 0.4 : press.y - 2 * (KNOB_HEIGHT + 0.08);
      return build(keycode, {
        selection: { kind: "encoder", index, direction },
        shape: {
          x,
          y: top + (direction === "ccw" ? 0 : KNOB_HEIGHT + 0.04),
          width: 1,
          height: KNOB_HEIGHT,
          rotationAngle: 0,
          rotationX: 0,
          rotationY: 0,
        },
        turn: direction,
        place: knobName(index, direction),
        shortName: `${index === 0 ? "左" : "右"}ノブ`,
      });
    });
  return [...cells, ...knobs];
}

/** Mac の 1 レイヤー。layer 0 の割り当ての無いキーは、刻印どおりに動くキーとして出す（ADR 0050）。 */
export function macCells(
  document: Pick<MacKeymapDocument, "layout" | "layers">,
  layer: number,
  labels: WorkspaceLabels,
): readonly BoardCell[] {
  return macBoardEntries(document, layer).map(({ keyCode, physical, keycode }) => {
    const cap = macKeycapLabel(keyCode, document.layout);
    const original = keycode === undefined && layer === 0;
    const slots = original
      ? readSlots(passthroughKeycode(keyCode))
      : keycode === undefined
        ? EMPTY_SLOTS
        : readSlots(keycode);
    const selection: Selection = { kind: "macKey", keyCode };
    const text = cellText(slots, undefined, labels, undefined);
    return {
      id: selectionId(selection),
      selection,
      shape: physical,
      turn: undefined,
      look: original ? "original" : lookOf(slots),
      slots,
      keycode,
      ...text,
      ...(original ? { main: cap, sub: undefined } : {}),
      place: `${cap} のキー`,
      shortName: cap,
      description: `${cap} のキー: ${original ? "刻印どおり" : describeSlots(slots, labels)}`,
    };
  });
}

/** 診断と差分の鍵（`boardSubjectKey`）を、このレイヤーのキーから作る。 */
export function cellSubjectKey(cell: BoardCell, layer: number): string | undefined {
  return boardSubjectKey({ ...cell.selection, layer });
}

/** レイヤー番号から、そこへ移るキーの短い名前を引く。最初に見つかった 1 つだけを返す。 */
export function layerEntrances(
  boards: readonly (readonly BoardCell[])[],
): ReadonlyMap<number, string> {
  const entrances = new Map<number, string>();
  for (const cells of boards)
    for (const cell of cells) {
      if (cell.layer === undefined || entrances.has(cell.layer)) continue;
      const tap = cell.slots.tap !== undefined && cell.slots.hold !== undefined;
      entrances.set(cell.layer, tap ? cell.main : cell.shortName);
    }
  return entrances;
}
