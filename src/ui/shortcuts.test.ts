import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Actions } from "../core/profile/schema.ts";
import { inheritedFrom, shortcutsOf } from "./shortcuts.ts";

const actions: Actions = {
  schema: "keysync/actions@1",
  actions: {
    clipboard_history: {
      label: "履歴",
      description: "クリップボードの履歴を開く",
      app: "Raycast",
      send: { key: "v", mods: ["cmd", "shift"] },
    },
    terminal: { label: "端末", description: "端末を前に出す", send: { key: "f13" } },
    terminal_again: { label: "Ghostty", description: "Ghostty を出す", send: { qmk: "KC_F13" } },
  },
};

test("ファイルの順に並べ、同じキーを送るものは 1 つにまとめる", () => {
  deepStrictEqual(shortcutsOf(actions), [
    { keycode: "SGUI(KC_V)", label: "履歴", description: "Raycast: クリップボードの履歴を開く" },
    {
      keycode: "KC_F13",
      label: "端末 / Ghostty",
      description: "端末を前に出す / Ghostty を出す",
    },
  ]);
});

test("ショートカットからは修飾キーを引き継がず、ほかのキーからは引き継ぐ", () => {
  const shortcuts = shortcutsOf(actions);
  strictEqual(inheritedFrom("SGUI(KC_V)", shortcuts), undefined);
  strictEqual(inheritedFrom("LGUI(KC_C)", shortcuts), "LGUI(KC_C)");
  strictEqual(inheritedFrom(undefined, shortcuts), undefined);
});
