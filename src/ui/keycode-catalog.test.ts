import assert from "node:assert/strict";
import test from "node:test";
import { isVialKeycode } from "../core/keycode/wire.ts";
import { macKeycodeSupport } from "../core/mac-keymap/kanata/generate.ts";
import { isKnownKeycode } from "../core/validation/keycode-vocabulary.ts";
import { KEY_SET_MAX_ROWS, keySets, type KeySet } from "./keycode-catalog.ts";

const onMac = (keycode: string): boolean => macKeycodeSupport(keycode).ok;
const everything = keySets([0, 1, 2], () => true);

function keycodesOf(sets: readonly KeySet[]): string[] {
  return sets.flatMap((set) =>
    set.rows.flatMap((row) =>
      row.entries.flatMap((entry) => ("keycode" in entry ? [entry.keycode] : [])),
    ),
  );
}

test("どの種類も、既知で重複の無い keycode だけを決まった行数に収める", () => {
  for (const set of everything) {
    const keycodes = keycodesOf([set]);
    assert.equal(new Set(keycodes).size, keycodes.length, set.id);
    for (const keycode of keycodes) assert.equal(isKnownKeycode(keycode), true, keycode);
    assert.ok(set.rows.length <= KEY_SET_MAX_ROWS, set.id);
  }
});

test("文字の行はどれも同じ幅で、使えないキーの場所は空けて並びを保つ", () => {
  for (const supports of [() => true, onMac, isVialKeycode]) {
    const letters = keySets([], supports)[0]!;
    for (const row of letters.rows) {
      assert.equal(
        row.entries.reduce((total, entry) => total + (entry.u ?? 1), 0),
        16,
      );
    }
  }
});

test("保存先で使えない keycode と、何も残らない種類は出さない", () => {
  const mac = keySets([0, 1], onMac);
  assert.ok(keycodesOf(mac).every(onMac));
  assert.ok(!mac.some((set) => set.id === "layers"));
  const cornix = keySets([0, 1], isVialKeycode);
  assert.ok(keycodesOf(cornix).every(isVialKeycode));
  assert.ok(cornix.some((set) => set.id === "layers"));
});

test("bootloader 移行や EEPROM 消去を起こす keycode を置かない", () => {
  const all = keycodesOf(everything);
  for (const dangerous of ["RESET", "QK_BOOT", "EE_CLR", "DEBUG", "DB_TOGG"]) {
    assert.ok(!all.includes(dangerous), dangerous);
  }
});

test("レイヤーの種類は、渡された layer 番号を操作ごとに並べる", () => {
  const layers = everything.find((set) => set.id === "layers")!;
  assert.deepEqual(keycodesOf([{ ...layers, rows: layers.rows.slice(0, 1) }]), [
    "OSL(0)",
    "OSL(1)",
    "OSL(2)",
  ]);
});
