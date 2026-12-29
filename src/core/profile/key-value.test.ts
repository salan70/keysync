import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import {
  BASIC_KEYCODES,
  canonicalKeycode,
  classifyKeycode,
} from "../validation/keycode-vocabulary.ts";
import type { VilTapDanceEntry } from "../vil/types.ts";
import {
  type DecodeContext,
  decodeKey,
  type EncodeContext,
  encodeKey,
  keyIdentity,
  keyValueSchema,
} from "./key-value.ts";

const LAYERS = ["base", "nav", "sym"];
const TABLE: readonly VilTapDanceEntry[] = [
  ["LCTL(KC_SPACE)", "MO(1)", "SGUI(KC_SPACE)", "KC_LSHIFT", 180],
  ["KC_NO", "KC_NO", "KC_NO", "KC_NO", 200],
];
const decodeWith: DecodeContext = {
  layerName: (index) => LAYERS[index],
  tapDance: (index) => TABLE[index],
};
const encodeWith: EncodeContext = {
  layerIndex: (name) => (LAYERS.includes(name) ? LAYERS.indexOf(name) : undefined),
  action: (name) => (name === "clipboard" ? { key: "v", mods: ["shift", "cmd"] } : undefined),
  tapDance: (entry) => TABLE.findIndex((known) => JSON.stringify(known) === JSON.stringify(entry)),
};

test("どの QMK 表記も、値へ変えて戻すと同じ意味になる", () => {
  const written = [
    ...BASIC_KEYCODES,
    "KC_NO",
    "KC_TRNS",
    "KC_BSPC",
    "MO(1)",
    "TG(2)",
    "TO(0)",
    "DF(1)",
    "OSL(2)",
    "TT(1)",
    "LT1(KC_SPC)",
    "LT(1, KC_A)",
    "LT9(KC_A)",
    "LT1(LSFT(KC_A))",
    "LM(1, MOD_LSFT)",
    "MO(12)",
    "SGUI(KC_2)",
    "SCMD(KC_2)",
    "HYPR(KC_SPACE)",
    "ALL(KC_SPACE)",
    "C_S(KC_TAB)",
    "RCG(KC_A)",
    "LCS(KC_TAB)",
    "LSFT_T(KC_F)",
    "MT(MOD_LSFT, KC_A)",
    "ALL_T(KC_A)",
    "OSM(MOD_LSFT)",
    "TD(0)",
    "TD(1)",
    "TD(9)",
    "M(3)",
    "USER00",
    "0x1234",
    "KC_EXLM",
    "壊れた表記",
  ];
  for (const qmk of written) {
    const value = decodeKey(qmk, decodeWith);
    ok(keyValueSchema.safeParse(value).success, `${qmk} の値が形に合わない`);
    const back = encodeKey(value, encodeWith);
    strictEqual(back.lossy, false);
    const meaning = (text: string) =>
      canonicalKeycode(text).replace(/^LT\((\d+), (.+)\)$/, "LT$1($2)");
    strictEqual(meaning(back.qmk), meaning(qmk));
  }
});

test("押し方で分けるキーは、欄ごとの値に開く", () => {
  deepStrictEqual(decodeKey("TD(0)", decodeWith), {
    tap: { key: "space", mods: ["ctrl"] },
    hold: { layer: "nav" },
    double: { key: "space", mods: ["shift", "cmd"] },
    tap_hold: { key: "lshift" },
    term_ms: 180,
  });
  deepStrictEqual(decodeKey("TD(1)", decodeWith), { qmk: "TD(1)" });
});

test("Tap Dance の無い機器では、表せる動作だけを残して lossy を立てる", () => {
  const { tapDance: _, ...host } = encodeWith;
  deepStrictEqual(
    encodeKey({ tap: { key: "a" }, hold: { layer: "nav" }, double: { key: "b" } }, host),
    { qmk: "LT1(KC_A)", lossy: true },
  );
  deepStrictEqual(encodeKey({ tap: { key: "a" }, double: { key: "b" } }, host), {
    qmk: "KC_A",
    lossy: true,
  });
});

test("名前で書いた値と、同じキーを直接書いた値は同じ動作とみなす", () => {
  strictEqual(
    keyIdentity({ action: "clipboard" }, encodeWith),
    keyIdentity({ key: "v", mods: ["cmd", "shift"] }, encodeWith),
  );
  throws(() => encodeKey({ action: "unknown" }, encodeWith), /actions\.yaml に無い/);
  throws(() => encodeKey({ layer: "unknown" }, encodeWith), /layers に無い/);
});

test("同じ意味を 2 通りに書ける名前と、QMK に無い修飾キーの組は拒む", () => {
  for (const value of [
    { key: "bspc" },
    { key: "exlm" },
    { key: "A" },
    { key: "a", mods: [] },
    { key: "a", mods: ["ctrl", "rshift"] },
    { key: "a", mods: ["ctrl", "ctrl"] },
    { layer: "nav", mode: "momentary" },
    { tap: { key: "a" } },
    { key: "a", hold: { layer: "nav" } },
    { none: false },
  ]) {
    strictEqual(keyValueSchema.safeParse(value).success, false, JSON.stringify(value));
  }
  strictEqual(classifyKeycode("KC_EXLM").kind, "basic");
});
