import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { KARABINER_POSITIONS } from "../mac-keymap/key-codes.ts";
import { diffKeydText, planLinuxApply, verifyLinuxApply } from "./apply.ts";
import { generateKeydConfig, keydDeviceId, linuxKeycodeSupport } from "./generate.ts";
import { KEYD_KEY_NAMES } from "./key-names.ts";
import { parseLinuxKeymapYaml } from "./parse.ts";
import { serializeLinuxKeymapYaml } from "./serialize.ts";
import { LinuxKeymapParseError, type LinuxKeymapDocument } from "./types.ts";
import { validateLinuxKeymap } from "./validate.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/linux-keyboard");
const readFixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

function documentOf(
  layers: Record<number, Record<string, string>>,
  terms: { tappingTermMs?: number; flowTapTermMs?: number } = {},
): LinuxKeymapDocument {
  return {
    layout: "jis",
    devices: [{ vendorId: 0x05ac, productId: 0x027e }],
    tappingTermMs: terms.tappingTermMs ?? 200,
    flowTapTermMs: terms.flowTapTermMs ?? 0,
    layers: new Map(
      Object.entries(layers).map(([layer, assignments]) => [
        Number(layer),
        new Map(Object.entries(assignments)),
      ]),
    ),
  };
}

const codes = (document: LinuxKeymapDocument) =>
  validateLinuxKeymap(document).diagnostics.map((diagnostic) => diagnostic.code);

test("desired.yaml は round-trip する", () => {
  const text = readFixture("desired.yaml");
  const document = parseLinuxKeymapYaml(text);
  strictEqual(serializeLinuxKeymapYaml(document), text);
  deepStrictEqual(document.devices, [{ vendorId: 1452, productId: 638 }]);
  strictEqual(document.tappingTermMs, 180);
  strictEqual(document.flowTapTermMs, 130);
});

test("閾値を省略した設定は Mac と同じ既定で読み、書き出すときは明示する", () => {
  const document = parseLinuxKeymapYaml(
    "schema: keysync/linux-keymap@1\nlayout: jis\nlayers:\n  0:\n",
  );
  strictEqual(document.tappingTermMs, 200);
  strictEqual(document.flowTapTermMs, 0);
  ok(serializeLinuxKeymapYaml(document).includes("tapping_term_ms: 200\nflow_tap_term_ms: 0\n"));
});

test("範囲外の閾値は読まない", () => {
  const withLine = (line: string) =>
    `schema: keysync/linux-keymap@1\nlayout: jis\n${line}\nlayers:\n  0:\n`;
  throws(() => parseLinuxKeymapYaml(withLine("tapping_term_ms: 49")), LinuxKeymapParseError);
  throws(() => parseLinuxKeymapYaml(withLine("tapping_term_ms: abc")), LinuxKeymapParseError);
  throws(() => parseLinuxKeymapYaml(withLine("flow_tap_term_ms: 1001")), LinuxKeymapParseError);
});

test("layout・schema を省略した設定は読まない。推測できないので明示させる", () => {
  throws(
    () => parseLinuxKeymapYaml("schema: keysync/linux-keymap@1\nlayers:\n  0:\n"),
    LinuxKeymapParseError,
  );
  throws(() => parseLinuxKeymapYaml("layout: jis\nlayers:\n  0:\n"), LinuxKeymapParseError);
  throws(
    () => parseLinuxKeymapYaml("schema: keysync/mac-keymap@1\nlayout: jis\nlayers:\n"),
    LinuxKeymapParseError,
  );
});

test("Mac の内蔵指定（built_in）は Linux の設定では読まない", () => {
  throws(
    () =>
      parseLinuxKeymapYaml(
        "schema: keysync/linux-keymap@1\nlayout: jis\ndevices:\n  - { built_in: true }\nlayers:\n",
      ),
    LinuxKeymapParseError,
  );
});

test("desired.yaml から keyd の設定を生成する", () => {
  const document = parseLinuxKeymapYaml(readFixture("desired.yaml"));
  const generated = generateKeydConfig(document, "linux-keyboard.jis.yaml");
  deepStrictEqual(generated.diagnostics, []);
  strictEqual(generated.text, readFixture("keysync.conf"));
});

test("device id は 16 進 4 桁で k: を付ける", () => {
  strictEqual(keydDeviceId({ vendorId: 0x05ac, productId: 0x27e }), "k:05ac:027e");
});

test("MO / TG が指す layer は割り当てが無くても空の section を出す", () => {
  const { sections } = generateKeydConfig(documentOf({ 0: { caps_lock: "MO(4)" } }));
  deepStrictEqual(
    sections.map((section) => section.name),
    ["main", "layer4"],
  );
});

test("KC_TRNS と layer 0 と同値のキーは書かない", () => {
  const { sections } = generateKeydConfig(
    documentOf({ 0: { a: "KC_B", caps_lock: "MO(1)" }, 1: { a: "KC_B", s: "KC_TRNS" } }),
  );
  deepStrictEqual(sections[1]?.bindings, []);
});

test("mod-tap の hold 側は keyd の修飾 layer へ落とし、tapping term で分ける", () => {
  const { sections } = generateKeydConfig(
    documentOf(
      { 0: { a: "RALT_T(KC_A)", s: "LGUI_T(KC_S)", d: "RCTL_T(KC_D)", f: "LSFT_T(KC_F)" } },
      { tappingTermMs: 180 },
    ),
  );
  deepStrictEqual(sections[0]?.bindings, [
    ["a", "overloadt2(altgr, a, 180)"],
    ["d", "overloadt2(control, d, 180)"],
    ["f", "overloadt2(shift, f, 180)"],
    ["s", "overloadt2(meta, s, 180)"],
  ]);
});

test("Flow Tap が有効なら、tap 側が文字キーの mod-tap と LT だけを lettermod にする", () => {
  const { sections } = generateKeydConfig(
    documentOf(
      {
        0: {
          f: "LGUI_T(KC_F)",
          spacebar: "LT1(KC_SPC)",
          left_shift: "LSFT_T(KC_LANG1)",
          return_or_enter: "RGUI_T(KC_ENT)",
          caps_lock: "LCTL_T(KC_ESC)",
        },
      },
      { tappingTermMs: 180, flowTapTermMs: 130 },
    ),
  );
  deepStrictEqual(sections[0]?.bindings, [
    ["capslock", "overloadt2(control, esc, 180)"],
    ["f", "lettermod(meta, f, 130, 180)"],
    ["leftshift", "overloadt2(shift, hangeul, 180)"],
    ["enter", "overloadt2(meta, enter, 180)"],
    ["space", "lettermod(layer1, space, 130, 180)"],
  ]);
});

test("Linux で同じキーになる位置を同じ layer に書くと error", () => {
  deepStrictEqual(
    codes(documentOf({ 0: { backslash: "KC_A", non_us_pound: "KC_B" } })).filter((code) =>
      code.endsWith("collision"),
    ),
    ["linux-keymap/position-collision"],
  );
});

test("Linux に無い位置は error、語彙に無い位置は unknown-position だけを出す", () => {
  deepStrictEqual(codes(documentOf({ 0: { international7: "KC_A" } })), [
    "linux-keymap/unsupported-position",
  ]);
  deepStrictEqual(codes(documentOf({ 0: { nonsense: "KC_A" } })), [
    "linux-keymap/unknown-position",
  ]);
});

test("devices が空なら error", () => {
  ok(codes({ ...documentOf({ 0: {} }), devices: [] }).includes("linux-keymap/no-target-device"));
});

test("layer 0 への切り替え・複合 mod-tap は keyd へ落とせない", () => {
  strictEqual(linuxKeycodeSupport("MO(0)").ok, false);
  strictEqual(linuxKeycodeSupport("SGUI_T(KC_S)").ok, false);
  strictEqual(linuxKeycodeSupport("LCTL(LSFT(KC_A))").ok, false);
  strictEqual(linuxKeycodeSupport("LT2(KC_SPC)").ok, true);
  strictEqual(linuxKeycodeSupport("KC_LANG2").ok, true);
});

test("修飾付きの keycode は keyd の接頭辞にし、shift 済みの記号と同じ結果にする", () => {
  const { sections, diagnostics } = generateKeydConfig(
    documentOf(
      {
        0: {
          a: "LSFT(KC_1)",
          b: "KC_EXLM",
          c: "C_S(KC_TAB)",
          d: "RALT(KC_E)",
          e: "HYPR(KC_F1)",
          f: "LSFT(KC_EXLM)",
          g: "LCTL_T(KC_EXLM)",
        },
      },
      { flowTapTermMs: 130 },
    ),
  );
  deepStrictEqual(diagnostics, []);
  deepStrictEqual(Object.fromEntries(sections[0]?.bindings ?? []), {
    a: "S-1",
    b: "S-1",
    c: "C-S-tab",
    d: "G-e",
    e: "C-S-A-M-f1",
    f: "S-1",
    g: "overloadt2(control, S-1, 200)",
  });
});

test("修飾キー単独は keyd の修飾 layer にし、tap 側には置けない", () => {
  const { sections, diagnostics } = generateKeydConfig(
    documentOf({ 0: { a: "KC_LCTL", b: "KC_RALT", c: "KC_RGUI" } }),
  );
  deepStrictEqual(diagnostics, []);
  deepStrictEqual(sections[0]?.bindings, [
    ["a", "layer(control)"],
    ["b", "layer(altgr)"],
    ["c", "layer(meta)"],
  ]);
  strictEqual(linuxKeycodeSupport("LT1(KC_LCTL)").ok, false);
  strictEqual(linuxKeycodeSupport("LSFT(KC_LCTL)").ok, false);
});

test("international7〜9 を除く Karabiner の位置はすべて keyd の名前を持つ", () => {
  const missing = [...KARABINER_POSITIONS].filter((name) => !KEYD_KEY_NAMES.has(name)).sort();
  deepStrictEqual(missing, ["international7", "international8", "international9"]);
});

test("計画は section とキーの単位で差分を出し、同じ内容なら変更なし", () => {
  const document = parseLinuxKeymapYaml(readFixture("desired.yaml"));
  const fresh = planLinuxApply(undefined, document, "linux-keyboard.jis.yaml");
  strictEqual(fresh.present, false);
  strictEqual(fresh.changed, true);
  ok(fresh.entries.some((entry) => entry.section === "ids" && entry.key === "k:05ac:027e"));

  const same = planLinuxApply(fresh.text, document, "linux-keyboard.jis.yaml");
  strictEqual(same.changed, false);
  deepStrictEqual(same.entries, []);
  strictEqual(same.fingerprint, fresh.fingerprint);
  ok(verifyLinuxApply(fresh.text, same.text));
});

test("diffKeydText は変更・追加・削除を分ける", () => {
  deepStrictEqual(diffKeydText("[main]\na = b\nc = d\n", "[main]\na = x\ne = f\n"), [
    { section: "main", key: "a", change: "changed", before: "b", after: "x" },
    { section: "main", key: "c", change: "removed", before: "d" },
    { section: "main", key: "e", change: "added", after: "f" },
  ]);
});
