import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isVialKeycode } from "../keycode/wire.ts";
import { macKeycodeSupport } from "../mac-keymap/kanata/generate.ts";
import { parseVil } from "../vil/parse.ts";
import type { VilDocument } from "../vil/types.ts";
import {
  assignSlots,
  directKeycode,
  EMPTY_SLOTS,
  holdKeycode,
  pickKey,
  readPlace,
  readSlots,
  toggleHoldModifier,
  toggleKeyModifier,
  type CornixPlace,
  type KeySlots,
} from "./key-slots.ts";

const baseline = parseVil(
  readFileSync(join(import.meta.dirname, "../../../fixtures/cornix-lp/baseline.vil"), "utf8"),
);
const onMac = (keycode: string): boolean => macKeycodeSupport(keycode).ok;
const place: CornixPlace = { kind: "key", layer: 0, row: 0, col: 1 };

function assign(document: VilDocument, at: CornixPlace, slots: Partial<KeySlots>): VilDocument {
  const result = assignSlots(document, at, { ...EMPTY_SLOTS, ...slots }, isVialKeycode);
  if (result.kind !== "ok") throw new Error(result.reason);
  return result.document;
}

test("keycode を枠に分け、同じ keycode へ戻せる", () => {
  const cases: readonly (readonly [string, Partial<KeySlots>])[] = [
    ["KC_A", { tap: "KC_A" }],
    ["KC_NO", {}],
    ["KC_TRNS", { tap: "KC_TRNS" }],
    ["LSFT(KC_1)", { tap: "LSFT(KC_1)" }],
    ["SGUI_T(KC_S)", { tap: "KC_S", hold: { kind: "modifiers", wrapper: "SGUI" } }],
    ["RALT_T(KC_K)", { tap: "KC_K", hold: { kind: "modifiers", wrapper: "RALT" } }],
    ["LT1(KC_LANG2)", { tap: "KC_LANG2", hold: { kind: "layer", layer: 1 } }],
    ["MO(2)", { hold: { kind: "layer", layer: 2 } }],
    ["KC_LSHIFT", { hold: { kind: "modifiers", wrapper: "LSFT" } }],
    ["TG(3)", { tap: "TG(3)" }],
    ["0x1234", { tap: "0x1234" }],
  ];
  for (const [keycode, slots] of cases) {
    deepStrictEqual(readSlots(keycode), { ...EMPTY_SLOTS, ...slots }, keycode);
    strictEqual(
      directKeycode(readSlots(keycode), () => true),
      keycode,
    );
  }
});

test("fixture のすべてのキーは、枠を通しても割り当てが変わらない", () => {
  baseline.layout.forEach((rows, layer) =>
    rows.forEach((cols, row) =>
      cols.forEach((entry, col) => {
        if (typeof entry !== "string") return;
        const at: CornixPlace = { kind: "key", layer, row, col };
        const next = assign(baseline, at, readSlots(entry, baseline.tapDance));
        deepStrictEqual(next, baseline, `${layer} ${row} ${col} ${entry}`);
      }),
    ),
  );
});

test("Tap Dance の中身を枠として読み、複合 modifier の長押しも読み戻せる", () => {
  deepStrictEqual(readSlots("TD(1)", baseline.tapDance), {
    tap: "HYPR(KC_SPACE)",
    hold: undefined,
    doubleTap: "SGUI(KC_SPACE)",
    tapThenHold: undefined,
  });
  const hold = { kind: "modifiers", wrapper: "SGUI" } as const;
  strictEqual(holdKeycode(hold), "LSFT(KC_LGUI)");
  const next = assign(baseline, place, { tap: "KC_A", hold, doubleTap: "KC_B" });
  deepStrictEqual(readSlots(readPlace(next, place), next.tapDance).hold, hold);
});

test("2 回押しを足すと空いている Tap Dance を使い、外すと番号を空に戻す", () => {
  const added = assign(baseline, place, {
    tap: "KC_Q",
    hold: { kind: "layer", layer: 1 },
    doubleTap: "KC_TAB",
  });
  strictEqual(readPlace(added, place), "TD(3)");
  // 新しい番号の判定時間は settings の tapping term（180 ms）に合わせる。
  deepStrictEqual(added.tapDance[3], ["KC_Q", "MO(1)", "KC_TAB", "KC_NO", 180]);

  const changed = assign(added, place, { tap: "KC_Q", doubleTap: "KC_ENTER" });
  strictEqual(readPlace(changed, place), "TD(3)");
  strictEqual(changed.tapDance[3]?.[2], "KC_ENTER");

  const removed = assign(changed, place, { tap: "KC_Q" });
  strictEqual(readPlace(removed, place), "KC_Q");
  deepStrictEqual(removed.tapDance[3], ["KC_NO", "KC_NO", "KC_NO", "KC_NO", 180]);
});

test("ほかのキーと共有している Tap Dance は書き換えず、別の番号へ分ける", () => {
  const other: CornixPlace = { kind: "key", layer: 0, row: 0, col: 2 };
  const first = assign(baseline, place, { tap: "KC_Q", doubleTap: "KC_TAB" });
  const index = readPlace(first, place)!;
  const layout = first.layout.map((rows, layer) =>
    layer === 0
      ? rows.map((cols, row) => (row === 0 ? cols.map((c, i) => (i === 2 ? index : c)) : cols))
      : rows,
  );
  const shared = { ...first, layout };
  const next = assign(shared, other, { tap: "KC_W", doubleTap: "KC_TAB" });
  strictEqual(readPlace(next, place), index);
  deepStrictEqual(next.tapDance[3]?.[0], "KC_Q");
  strictEqual(readPlace(next, other), "TD(4)");
});

test("修飾キー付きのキーに長押しを足すときも Tap Dance にする", () => {
  const next = assign(baseline, place, {
    tap: "LGUI(KC_C)",
    hold: { kind: "modifiers", wrapper: "LSFT" },
  });
  deepStrictEqual(next.tapDance[3]?.slice(0, 4), ["LGUI(KC_C)", "KC_LSHIFT", "KC_NO", "KC_NO"]);
});

test("空きが無いときと使えない組み合わせは、理由を返して書かない", () => {
  const full = {
    ...baseline,
    tapDance: baseline.tapDance.map((entry) => ["KC_A", ...entry.slice(1)] as never),
  };
  const refused = assignSlots(
    full,
    place,
    { ...EMPTY_SLOTS, tap: "KC_A", doubleTap: "KC_B" },
    isVialKeycode,
  );
  strictEqual(refused.kind, "refused");
  const unknown = assignSlots(
    baseline,
    place,
    { ...EMPTY_SLOTS, tap: "CAPS_WORD", doubleTap: "KC_B" },
    isVialKeycode,
  );
  strictEqual(unknown.kind, "refused");
});

test("Mac では kanata で表せる枠だけを keycode にする", () => {
  const slots = { ...EMPTY_SLOTS, tap: "KC_A" };
  const shift = { kind: "modifiers", wrapper: "LSFT" } as const;
  strictEqual(directKeycode({ ...slots, hold: shift }, onMac), "LSFT_T(KC_A)");
  strictEqual(directKeycode({ ...EMPTY_SLOTS, hold: shift }, onMac), "KC_LSHIFT");
  strictEqual(directKeycode({ ...slots, doubleTap: "KC_B" }, onMac), undefined);
  strictEqual(directKeycode({ ...EMPTY_SLOTS, tap: "TG(1)" }, onMac), undefined);
});

test("キーを選び直すと、組み合わせた修飾キーは残り、記号の ⇧ は残らない", () => {
  strictEqual(pickKey("LGUI(KC_C)", "KC_V", isVialKeycode), "LGUI(KC_V)");
  strictEqual(pickKey("LSFT(KC_1)", "KC_A", isVialKeycode), "KC_A");
  strictEqual(pickKey("LGUI(KC_C)", "TG(1)", isVialKeycode), "TG(1)");
  strictEqual(pickKey("LGUI(KC_C)", "KC_QUES", isVialKeycode), "KC_QUES");
  strictEqual(pickKey(undefined, "KC_A", isVialKeycode), "KC_A");
});

test("修飾キーの組み合わせを 1 つずつ反転し、Vial に無い組は拒む", () => {
  strictEqual(toggleKeyModifier("KC_C", "command", isVialKeycode), "LGUI(KC_C)");
  strictEqual(toggleKeyModifier("LGUI(KC_C)", "shift", isVialKeycode), "SGUI(KC_C)");
  strictEqual(toggleKeyModifier("LGUI(KC_C)", "command", isVialKeycode), "KC_C");
  strictEqual(toggleKeyModifier("SGUI(KC_C)", "control", isVialKeycode), undefined);
  strictEqual(toggleKeyModifier("TG(1)", "control", isVialKeycode), undefined);
  deepStrictEqual(toggleHoldModifier({ kind: "modifiers", wrapper: "RGUI" }, "control"), {
    kind: "modifiers",
    wrapper: "RCG",
  });
  strictEqual(toggleHoldModifier({ kind: "modifiers", wrapper: "RGUI" }, "command"), null);
  deepStrictEqual(toggleHoldModifier({ kind: "layer", layer: 1 }, "shift"), {
    kind: "modifiers",
    wrapper: "LSFT",
  });
});
