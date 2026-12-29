import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { typedKeycode } from "./typed-key.ts";

const press = (code: string, held: Partial<Parameters<typeof typedKeycode>[0]> = {}) =>
  typedKeycode({ code, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...held });

test("押した位置から keycode を決め、⇧ は組み合わせる", () => {
  strictEqual(press("KeyA"), "KC_A");
  strictEqual(press("Digit1"), "KC_1");
  strictEqual(press("Digit1", { shiftKey: true }), "LSFT(KC_1)");
  strictEqual(press("F13"), "KC_F13");
  strictEqual(press("IntlRo"), "KC_INT1");
});

test("画面の操作に使うキーと、ブラウザのショートカットは割り当てない", () => {
  for (const code of ["Enter", "Escape", "Tab", "ArrowLeft", "ShiftLeft"])
    strictEqual(press(code), undefined, code);
  strictEqual(press("KeyZ", { metaKey: true }), undefined);
});
