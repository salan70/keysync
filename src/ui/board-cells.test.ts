import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseDefinition } from "../core/definition/parse.ts";
import { createKeycodeTable } from "../core/keycode/table.ts";
import { parseMacKeymapYaml } from "../core/mac-keymap/parse.ts";
import { readSlots } from "../core/model/key-slots.ts";
import { buildKeymapView } from "../core/model/keymap-view.ts";
import { parseVil } from "../core/vil/parse.ts";
import { EMPTY_LABELS } from "../workspace/labels.ts";
import { cornixCells, describeSlots, layerEntrances, macCells } from "./board-cells.ts";

const fixture = (path: string): string =>
  readFileSync(join(import.meta.dirname, "../../fixtures", path), "utf8");
const definition = parseDefinition(fixture("cornix-lp/vial-definition-v1.12.json"));
const vil = parseVil(fixture("cornix-lp/baseline.vil"));
const view = buildKeymapView(vil, definition);
const table = createKeycodeTable(definition, view.capacities);
const mac = parseMacKeymapYaml(fixture("mac-keyboard/desired.yaml"));

const layer = (number: number) => cornixCells(view, vil, number, EMPTY_LABELS, table);

test("Cornix LP の盤面はキーとノブをすべて 1 度ずつ含む", () => {
  const cells = layer(0);
  const expected =
    view.keys.filter((key) => key.position.layer === 0).length +
    view.encoders.filter((encoder) => encoder.layer === 0).length;
  strictEqual(cells.length, expected);
  strictEqual(new Set(cells.map((cell) => cell.id)).size, expected);
});

test("長押しは複合 modifier を省かずに出す", () => {
  const cell = layer(0).find((candidate) => candidate.id === "1,2");
  strictEqual(cell?.main, "S");
  strictEqual(cell?.sub, "⇧⌘");
});

test("レイヤーへ移るキーから、そのレイヤーの入口の名前を引く", () => {
  const entrances = layerEntrances([layer(0), layer(1)]);
  deepStrictEqual([...entrances.keys()].sort(), [1, 2, 3, 4]);
  strictEqual(entrances.get(1), "英数");
});

test("Mac の割り当ての無いキーは、layer 0 では刻印、layer 1 以上では空にする", () => {
  const find = (number: number) =>
    macCells(mac, number, EMPTY_LABELS).find((cell) => cell.keycode === undefined);
  strictEqual(find(0)?.look, "original");
  ok(find(0)?.main !== "");
  strictEqual(find(1)?.look, "empty");
  strictEqual(find(1)?.main, "");
});

test("割り当てを 1 文で説明する", () => {
  strictEqual(describeSlots(readSlots("LGUI_T(KC_F)"), EMPTY_LABELS), "F、長押し ⌘");
  strictEqual(describeSlots(readSlots("LT1(KC_SPACE)"), EMPTY_LABELS), "Space、長押し レイヤー 1");
  strictEqual(describeSlots(readSlots("KC_NO"), EMPTY_LABELS), "なし");
});
