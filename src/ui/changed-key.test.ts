import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setMacAssignment } from "../core/mac-keymap/edit.ts";
import { parseMacKeymapYaml } from "../core/mac-keymap/parse.ts";
import { setEncoderAssignment, setKeyAssignment } from "../core/model/edit.ts";
import { parseVil } from "../core/vil/parse.ts";
import { firstChange } from "./changed-key.ts";

const fixture = (path: string): string =>
  readFileSync(join(import.meta.dirname, "../../fixtures", path), "utf8");
const vil = parseVil(fixture("cornix-lp/baseline.vil"));
const mac = parseMacKeymapYaml(fixture("mac-keyboard/desired.yaml"));

test("割り当てが変わった Cornix LP のキーとノブを見つける", () => {
  deepStrictEqual(firstChange(setKeyAssignment(vil, { layer: 2, row: 1, col: 3 }, "KC_F20"), vil), {
    layer: 2,
    selection: { kind: "key", row: 1, col: 3 },
  });
  deepStrictEqual(
    firstChange(setEncoderAssignment(vil, { layer: 0, index: 1, direction: 1 }, "KC_F20"), vil),
    { layer: 0, selection: { kind: "encoder", index: 1, direction: "cw" } },
  );
  strictEqual(firstChange(vil, vil), undefined);
});

test("割り当てを足した Mac のキーを、元に戻した側から見つける", () => {
  deepStrictEqual(firstChange(setMacAssignment(mac, 0, "q", "KC_F20"), mac), {
    layer: 0,
    selection: { kind: "macKey", keyCode: "q" },
  });
});
