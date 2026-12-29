import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_LABELS,
  keycodeLabel,
  layerLabel,
  parseLabelsYaml,
  serializeLabelsYaml,
  updateLayerLabel,
  withActionLabels,
} from "./labels.ts";

test("labels@1はlayer名だけのlegacy形式として読み込める", () => {
  const labels = parseLabelsYaml(
    ["schema: cornix-bonsai/labels@1", "layers:", '  0: "Base"'].join("\n"),
  );

  strictEqual(layerLabel(labels, 0), "Base");
  deepStrictEqual([...labels.keycodes], []);
});

test("改名前のlabels@2も読み、書き出しは新しいschema IDにする", () => {
  // 旧 ID は読み込みだけ受け付ける。開いただけでは書き換えない（ADR 0036）。
  const labels = parseLabelsYaml(
    ["schema: cornix-bonsai/labels@2", "layers:", '  0: "Base"', "keycodes:", '  "KC_A": "A"'].join(
      "\n",
    ),
  );

  strictEqual(layerLabel(labels, 0), "Base");
  strictEqual(keycodeLabel(labels, "KC_A"), "A");
  strictEqual(serializeLabelsYaml(labels).startsWith("schema: keysync/labels@2\n"), true);
});

test("labels@2はkeycode式と日本語名をround-tripする", () => {
  const source = [
    "schema: keysync/labels@2",
    "layers:",
    '  0: "Base"',
    "keycodes:",
    '  "LCG(KC_Q)": "アプリ終了"',
    '  "SGUI(KC_2)": "画面切替: 左"',
  ].join("\n");
  const labels = parseLabelsYaml(source);

  strictEqual(keycodeLabel(labels, "LCG(KC_Q)"), "アプリ終了");
  strictEqual(keycodeLabel(labels, "LCG(KC_Q)") === keycodeLabel(labels, "KC_Q"), false);
  strictEqual(serializeLabelsYaml(labels), `${source}\n`);
});

test("表示名が空ならparseを拒否し、空のlabelsは安全な既定値になる", async () => {
  await rejects(
    async () => parseLabelsYaml('schema: keysync/labels@2\nkeycodes:\n  "KC_A": "  "'),
    /名前が空/,
  );
  strictEqual(keycodeLabel(EMPTY_LABELS, "KC_A"), undefined);
});

test("serializeはkeycodeを安定した辞書順で出力する", () => {
  const labels = parseLabelsYaml(
    [
      "schema: keysync/labels@2",
      "layers:",
      "keycodes:",
      '  "SGUI(KC_2)": "画面切替"',
      '  "LCG(KC_Q)": "アプリ終了"',
    ].join("\n"),
  );

  strictEqual(
    serializeLabelsYaml(labels),
    [
      "schema: keysync/labels@2",
      "layers:",
      "keycodes:",
      '  "LCG(KC_Q)": "アプリ終了"',
      '  "SGUI(KC_2)": "画面切替"',
      "",
    ].join("\n"),
  );
});

test("layer名更新はtrimし、空文字で名前を削除する", () => {
  const named = updateLayerLabel(EMPTY_LABELS, 2, "  Nav  ");
  strictEqual(layerLabel(named, 2), "Nav");
  strictEqual(layerLabel(updateLayerLabel(named, 2, "   "), 2), "layer 2");
});

test("layer名は重複を許し、他の表示名を変更しない", () => {
  const first = updateLayerLabel(EMPTY_LABELS, 0, "Base");
  const both = updateLayerLabel(first, 1, "Base");
  deepStrictEqual(
    [...both.layers.entries()],
    [
      [0, "Base"],
      [1, "Base"],
    ],
  );
});

test("ショートカットの名前は、同じ keycode の表示名より優先し、layer 名は変えない", () => {
  const labels = {
    layers: new Map([[0, "基本"]]),
    keycodes: new Map([
      ["KC_F13", "古い名前"],
      ["KC_A", "あ"],
    ]),
  };
  const named = withActionLabels(labels, {
    schema: "keysync/actions@1",
    actions: { terminal: { label: "端末", description: "端末を出す", send: { key: "f13" } } },
  });
  deepStrictEqual(
    [...named.keycodes],
    [
      ["KC_F13", "端末"],
      ["KC_A", "あ"],
    ],
  );
  deepStrictEqual(named.layers, labels.layers);
});
