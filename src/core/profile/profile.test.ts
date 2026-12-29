import { deepStrictEqual, match, ok, strictEqual, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseLinuxKeymapYaml } from "../linux-keymap/parse.ts";
import type { MacKeymapDocument } from "../mac-keymap/types.ts";
import { parseVil } from "../vil/parse.ts";
import type { VilDocument, VilTapDanceEntry } from "../vil/types.ts";
import { listActionUses } from "./actions.ts";
import { deviceKeys } from "./assignments.ts";
import { absorbCornix, compileCornix, type CornixState } from "./cornix.ts";
import { absorbMac, compileLinux, compileMac } from "./host.ts";
import { importProfile } from "./import.ts";
import type { KeyValue } from "./key-value.ts";
import { CORNIX_ENCODERS, CORNIX_MATRIX } from "./positions.ts";
import { type Actions, type DeviceFiles, EMPTY_ACTIONS, profileSchema } from "./schema.ts";
import { parseProfileFile, serializeProfile } from "./yaml.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures");
const BINDING = {
  keyboardUid: "16882930253541522617",
  keyboardName: "Cornix LP",
  definitionPath: "keysync/definitions/0.json",
  definitionDigest: "0",
};

function cornixFixture(name: string): CornixState {
  return {
    document: parseVil(readFileSync(join(FIXTURES, "cornix-lp", name), "utf8")),
    binding: BINDING,
  };
}

const MAC: MacKeymapDocument = {
  layout: "ansi",
  devices: [{ builtIn: true }],
  tappingTermMs: 200,
  flowTapTermMs: 0,
  layers: new Map([
    [
      0,
      new Map([
        ["a", "LSFT_T(KC_A)"],
        ["fn", "KC_F13"],
        ["right_command", "MO(1)"],
      ]),
    ],
    [1, new Map([["h", "KC_LEFT"]])],
  ]),
};

const LINUX = parseLinuxKeymapYaml(
  [
    "schema: keysync/linux-keymap@1",
    "layout: jis",
    "devices:",
    "  - { vendor_id: 1452, product_id: 638 }",
    "layers:",
    "  0:",
    '    "a": "LSFT_T(KC_A)"',
    '    "caps_lock": "KC_ESCAPE"',
    "",
  ].join("\n"),
);

const ACTIONS: Actions = {
  schema: "keysync/actions@1",
  actions: {
    terminal: { label: "端末", description: "端末を出す", app: "Ghostty", send: { key: "f13" } },
  },
};

function imported(actions = EMPTY_ACTIONS) {
  const cornix = cornixFixture("baseline.vil");
  const result = importProfile({ cornix, "mac-ansi": MAC, "linux-jis": LINUX }, actions, []);
  ok(result.devices.cornix !== undefined);
  return { ...result, devices: { ...result.devices, cornix: result.devices.cornix }, cornix };
}

/** 全機器の設定を、比べられる形で 1 つにまとめる。 */
function compiled(profile: ReturnType<typeof imported>["profile"], devices: DeviceFiles) {
  ok(devices.cornix && devices["mac-ansi"] && devices["linux-jis"]);
  return {
    cornix: compileCornix(profile, EMPTY_ACTIONS, devices.cornix).document,
    mac: compileMac(profile, EMPTY_ACTIONS, "mac-ansi", devices["mac-ansi"]).document,
    linux: compileLinux(profile, EMPTY_ACTIONS, "linux-jis", devices["linux-jis"]).document,
  };
}

test("fixture の Cornix 設定は、取り込んで変換し直しても 1 か所も変わらない", () => {
  const cornix = cornixFixture("baseline.vil");
  const { profile, devices } = importProfile({ cornix }, EMPTY_ACTIONS, []);
  ok(devices.cornix !== undefined);
  deepStrictEqual(compileCornix(profile, EMPTY_ACTIONS, devices.cornix), cornix);
  // matrix の形が違うキーボードは、位置を取り違えないよう拒む。
  throws(
    () => importProfile({ cornix: cornixFixture("edge-cases.vil") }, EMPTY_ACTIONS, []),
    /matrix（8 行 7 列）と形が違う/,
  );
});

test("Mac と Linux の設定も、取り込んで変換し直すと元に戻る", () => {
  const { profile, devices } = imported();
  const { mac, linux } = compiled(profile, devices);
  deepStrictEqual(mac, MAC);
  deepStrictEqual(linux, LINUX);
  // 2 台が同じ値なら共通に置き、違う 1 台だけが上書きを持つ。
  deepStrictEqual(profile.keys["base"]?.["a"], {
    tap: { key: "a" },
    hold: { mods: ["shift"] },
  });
  deepStrictEqual(profile.devices.cornix?.keys?.["base"]?.["a"], { key: "a" });
});

test("書き出した配列セットを読み直すと同じ内容になり、書き出しは 1 通りに決まる", () => {
  const { profile } = imported();
  const text = serializeProfile(profile);
  const read = parseProfileFile("profiles/main.yaml", text, profileSchema);
  strictEqual(serializeProfile(read), text);
  ok(!/[&*]a\d/.test(text), "参照を書いてはいけない");
});

test("1 台のどの位置を書き換えても、ほかの機器の設定は変わらない", () => {
  const { profile, devices, cornix } = imported();
  const original = compiled(profile, devices);
  let edited: VilDocument = cornix.document;
  let current = profile;
  CORNIX_MATRIX.forEach((positions, row) =>
    positions.forEach((position, col) => {
      if (position === undefined) return;
      edited = {
        ...edited,
        layout: edited.layout.map((rows, layer) =>
          layer > 1
            ? rows
            : rows.map((entries, r) =>
                r === row ? entries.map((entry, c) => (c === col ? "KC_F20" : entry)) : entries,
              ),
        ),
      };
    }),
  );
  current = absorbCornix(current, EMPTY_ACTIONS, devices, {
    document: edited,
    binding: BINDING,
  }).profile;
  const after = compiled(current, devices);
  deepStrictEqual(after.cornix, edited);
  deepStrictEqual(after.mac, original.mac);
  deepStrictEqual(after.linux, original.linux);

  const mac = { ...MAC, layers: new Map([[0, new Map([["caps_lock", "MO(1)"]])]]) };
  const next = absorbMac(current, EMPTY_ACTIONS, devices, "mac-ansi", mac).profile;
  const last = compiled(next, devices);
  deepStrictEqual(
    [...last.mac.layers.entries()].filter(([, keys]) => keys.size > 0),
    [...mac.layers],
  );
  deepStrictEqual(last.cornix, edited);
  deepStrictEqual(last.linux, original.linux);
});

test("書き換えて元へ戻すと、配列セットも元に戻る", () => {
  const { profile, devices, cornix } = imported();
  const document = {
    ...cornix.document,
    encoderLayout: cornix.document.encoderLayout.map((layer) =>
      layer.map((): readonly string[] => ["KC_A", "KC_B"]),
    ),
  };
  const edited = absorbCornix(profile, EMPTY_ACTIONS, devices, { document, binding: BINDING });
  strictEqual(CORNIX_ENCODERS.length, 2);
  ok(serializeProfile(edited.profile) !== serializeProfile(profile));
  const restored = absorbCornix(edited.profile, EMPTY_ACTIONS, devices, cornix);
  strictEqual(serializeProfile(restored.profile), serializeProfile(profile));
});

test("Tap Dance、Combo、設定値の編集は配列セットだけに入り、機器の基準値を変えない", () => {
  const { profile, devices, cornix } = imported();
  const { document } = cornix;
  const entry: VilTapDanceEntry = ["KC_A", "KC_B", "KC_C", "MO(2)", 150];
  const replaced = <T>(items: readonly T[], index: number, value: T): readonly T[] =>
    items.map((item, i) => (i === index ? value : item));
  const [qsid] = Object.keys(document.settings);
  ok(qsid !== undefined);
  const edited: VilDocument = {
    ...document,
    // 使っている枠（baseline の TD(1)）の中身と、使っていない枠の両方を変える。
    tapDance: replaced(replaced(document.tapDance, 1, entry), 5, entry.with(0, "KC_Z") as never),
    combo: replaced(document.combo, 2, ["KC_A", "KC_B", "KC_NO", "KC_NO", "KC_ESCAPE"]),
    settings: { ...document.settings, [qsid]: 123 },
  };
  const result = absorbCornix(profile, EMPTY_ACTIONS, devices, {
    document: edited,
    binding: BINDING,
  });
  deepStrictEqual(result.device, devices.cornix);
  deepStrictEqual(compileCornix(result.profile, EMPTY_ACTIONS, result.device).document, edited);
  // 編集前の配列セットは、機器のファイルを共有していても元のまま。
  deepStrictEqual(compileCornix(profile, EMPTY_ACTIONS, result.device).document, document);
});

test("GUI が書いた keycode は、一致するショートカットの名前になる", () => {
  const { profile, devices } = imported(ACTIONS);
  deepStrictEqual(profile.devices["mac-ansi"]?.keys?.["base"]?.["fn"], { action: "terminal" });
  const uses = listActionUses(profile, ACTIONS, devices);
  ok(uses.some((use) => use.device === "mac-ansi" && use.position === "fn"));
  ok(uses.some((use) => use.device === "cornix" && use.position === "left_shift"));
});

test("2 回押しは Mac で落とし、警告を出す。無関係な編集でその値を消さない", () => {
  const { profile, devices } = imported();
  const value: KeyValue = { tap: { key: "a" }, double: { key: "b" } };
  const next = structuredClone(profile);
  next.keys["base"] = { ...next.keys["base"], a: value };
  ok(devices["mac-ansi"] !== undefined);
  const { document, diagnostics } = compileMac(
    next,
    EMPTY_ACTIONS,
    "mac-ansi",
    devices["mac-ansi"],
  );
  deepStrictEqual(
    diagnostics.map(({ code, severity }) => [code, severity]),
    [["profile/unsupported-gesture", "warning"]],
  );
  const again = absorbMac(next, EMPTY_ACTIONS, devices, "mac-ansi", {
    ...document,
    tappingTermMs: 170,
  }).profile;
  deepStrictEqual(deviceKeys(again, "mac-ansi").get(0)?.get("a"), value);
  strictEqual(again.devices["mac-ansi"]?.tapping_term_ms, 170);
});

test("読めないファイルは、場所と理由を添えて拒む", () => {
  const parse = (body: string): unknown =>
    parseProfileFile(
      "profiles/x.yaml",
      `schema: keysync/profile@1\nlayers: [base]\nkeys:\n  base:\n${body}\ndevices: {}\n`,
      profileSchema,
    );
  ok(parse("    a: { key: b }"));
  const rejected: [string, RegExp][] = [
    ["    a: { kye: b }", /keys\.base\.a: 知らない項目がある: kye/],
    ["    a: { key: nothing }", /keys\.base\.a\.key: 使えない名前/],
    ["    nowhere: { key: a }", /keys\.base: 知らない項目がある: nowhere/],
    ["    a: { layer: missing }", /keys\.base\.a: layer missing が layers に無い/],
    ["    a: { key: a }\n    a: { key: b }", /unique/i],
    ["    a: &x { key: a }\n    b: *x", /[Aa]lias/],
  ];
  for (const [body, expected] of rejected) {
    throws(
      () => parse(body),
      (error: Error) => {
        match(error.message, /^profiles\/x\.yaml: /);
        match(error.message, expected);
        return true;
      },
    );
  }
});
