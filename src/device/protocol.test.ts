import { deepStrictEqual, strictEqual, rejects } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { NOT_IMPLEMENTED_COMMANDS, WRITE_COMMANDS } from "../core/apply/commands.ts";
import { parseDefinition, toPhysicalLayout } from "../core/definition/parse.ts";
import type { KeyboardDefinition } from "../core/definition/types.ts";
import { diffDocuments } from "../core/diff/diff.ts";
import type { WriteTarget } from "../core/apply/targets.ts";
import { encodeVialKeycode } from "../core/keycode/wire.ts";
import { parseVil } from "../core/vil/parse.ts";
import type { VilDocument } from "../core/vil/types.ts";
import {
  DeviceIoError,
  VialSession,
  encodeWriteCommand,
  readVialDevice,
  writeAndVerify,
} from "./protocol.ts";
import { MockHidDevice } from "./mock.ts";
import { baselineMockOptions, createVialMock, keymapOffset, writeBe16 } from "./mock-vial.ts";

test("single-entry write command は5種類だけを組み立てる", () => {
  const cases: readonly [WriteTarget, readonly number[], readonly number[]][] = [
    [{ kind: "key", layer: 1, row: 2, col: 3 }, [0x1234], [0x05, 1, 2, 3, 0x12, 0x34]],
    [
      { kind: "encoder", layer: 1, index: 2, direction: 1 },
      [0x1234],
      [0xfe, 0x04, 1, 2, 1, 0x12, 0x34],
    ],
    [
      { kind: "tapDance", index: 4 },
      [1, 2, 3, 4, 500],
      [0xfe, 0x0d, 0x02, 4, 1, 0, 2, 0, 3, 0, 4, 0, 0xf4, 0x01],
    ],
    [
      { kind: "combo", index: 4 },
      [1, 2, 3, 4, 5],
      [0xfe, 0x0d, 0x04, 4, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0],
    ],
    [{ kind: "setting", qsid: 7 }, [500], [0xfe, 0x0b, 7, 0, 0xf4, 0x01]],
  ];
  for (const [target, values, expected] of cases)
    deepStrictEqual(encodeWriteCommand(target, values), expected);
  strictEqual(WRITE_COMMANDS.key.id, 0x05);
  strictEqual(
    NOT_IMPLEMENTED_COMMANDS.some((command) => command.startsWith("0x13")),
    true,
  );
});

test("write後のackではなく同一entryの再read値を返す", async () => {
  const device = new MockHidDevice(async (request) => {
    const response = new Uint8Array(32);
    if (request[0] === 0x04) {
      response[4] = 0x12;
      response[5] = 0x34;
    }
    return response;
  });
  const session = new VialSession(device);
  const observed = await writeAndVerify(
    session,
    { kind: "key", layer: 0, row: 0, col: 0 },
    [0x1234],
  );
  session.close();
  deepStrictEqual(observed, [0x1234]);
});

test("responseが無い場合はtimeoutとしてabortできる", async () => {
  const device = new MockHidDevice(() => undefined);
  const session = new VialSession(device, { timeoutMs: 5 });
  await rejects(
    session.request([0x01], "timeout test"),
    (error: unknown) => error instanceof DeviceIoError && error.reason === "timeout",
  );
  session.close();
});

test("Vial input reportが32 byteでなければprotocol errorにする", async () => {
  const device = new MockHidDevice(() => new Uint8Array(31));
  const session = new VialSession(device, { timeoutMs: 100 });
  await rejects(
    session.request([0x01], "invalid report test"),
    (error: unknown) => error instanceof DeviceIoError && error.reason === "protocol",
  );
  session.close();
});

test("disconnectは古いrequestを再利用せず明示的に失敗させる", async () => {
  const device = new MockHidDevice(() => undefined);
  const session = new VialSession(device, { timeoutMs: 1000 });
  const pending = session.request([0x01], "disconnect test");
  await new Promise((resolve) => setTimeout(resolve, 0));
  device.disconnect();
  await rejects(
    pending,
    (error: unknown) => error instanceof DeviceIoError && error.reason === "disconnected",
  );
  session.close();
});

test("full readはdefinition pageからcapacities/keymap/behavior/settingsを復元する", async () => {
  const definitionText = await readFile(
    new URL("../../fixtures/cornix-lp/vial-definition-v1.12.json", import.meta.url),
    "utf8",
  );
  const baselineText = await readFile(
    new URL("../../fixtures/cornix-lp/baseline.vil", import.meta.url),
    "utf8",
  );
  const definition = parseDefinition(definitionText);
  const baseline = parseVil(baselineText);
  const physical = toPhysicalLayout(definition);
  const definitionBytes = new TextEncoder().encode(definitionText);
  const layers = 2;
  const values = new Uint8Array(layers * definition.matrix.rows * definition.matrix.cols * 2);
  const firstKey = physical.keys[0];
  if (firstKey === undefined) throw new Error("fixture definition has no physical key");
  writeBe16(
    values,
    keymapOffset(
      layers,
      definition.matrix.rows,
      definition.matrix.cols,
      0,
      firstKey.row,
      firstKey.col,
    ),
    encodeVialKeycode("KC_A", 6),
  );
  const device = createVialMock({
    definitionBytes,
    baseline,
    layers,
    values,
    rows: definition.matrix.rows,
    cols: definition.matrix.cols,
    macroCount: 0,
  });
  const session = new VialSession(device, { timeoutMs: 100 });
  const result = await readVialDevice(session, async (compressed) => {
    deepStrictEqual([...compressed], [...definitionBytes]);
    return definitionText;
  });
  session.close();
  strictEqual(result.keyboardUid, baseline.uid);
  strictEqual(result.capacities.layerCount, layers);
  strictEqual(result.capacities.tapDanceCount, baseline.tapDance.length);
  strictEqual(result.capacities.comboCount, baseline.combo.length);
  strictEqual(result.document.layout[0]?.[firstKey.row]?.[firstKey.col], "KC_A");
  strictEqual(result.document.layout[0]?.[0]?.[definition.matrix.cols - 1], -1);
  strictEqual(result.document.encoderLayout.length, layers);
  strictEqual(result.supportedQsids.length, Object.keys(baseline.settings).length);
});

test("baseline全layerのfull readはbaselineとの差分を1件も出さない", async () => {
  const { device, baseline, definition } = await createBaselineFixture();
  const session = new VialSession(device, { timeoutMs: 100 });
  const result = await readVialDevice(session, async () => definition.text);
  session.close();

  // `layouts.labels`があるCornix LPでは実機のlayout_optionsをreadする（R-003）。
  strictEqual(result.document.layoutOptions, baseline.layoutOptions);
  strictEqual(result.capacities.layerCount, baseline.layout.length);
  deepStrictEqual(diffDocuments(baseline, result.document, definition.parsed).entries, []);
});

test("write→再read verifyの後にfull readするとdiffが収束する", async () => {
  const { device, baseline, definition } = await createBaselineFixture();
  const target: WriteTarget = { kind: "key", layer: 0, row: 0, col: 0 };
  const desired: VilDocument = {
    ...baseline,
    layout: baseline.layout.map((layer, layerIndex) =>
      layerIndex !== 0
        ? layer
        : layer.map((row, rowIndex) =>
            rowIndex !== 0 ? row : row.map((key, colIndex) => (colIndex === 0 ? "KC_F13" : key)),
          ),
    ),
  };

  const session = new VialSession(device, { timeoutMs: 100 });
  const before = await readVialDevice(session, async () => definition.text);
  strictEqual(diffDocuments(before.document, desired, definition.parsed).entries.length, 1);

  const observed = await writeAndVerify(session, target, [encodeVialKeycode("KC_F13", 6)]);
  deepStrictEqual(observed, [encodeVialKeycode("KC_F13", 6)]);

  const after = await readVialDevice(session, async () => definition.text);
  session.close();
  deepStrictEqual(diffDocuments(after.document, desired, definition.parsed).entries, []);
});

/** baseline `.vil` をそのまま返す mock device 一式。 */
async function createBaselineFixture(): Promise<{
  readonly device: MockHidDevice;
  readonly baseline: VilDocument;
  readonly definition: { readonly text: string; readonly parsed: KeyboardDefinition };
}> {
  const definitionText = await readFile(
    new URL("../../fixtures/cornix-lp/vial-definition-v1.12.json", import.meta.url),
    "utf8",
  );
  const baseline = parseVil(
    await readFile(new URL("../../fixtures/cornix-lp/baseline.vil", import.meta.url), "utf8"),
  );
  const parsed = parseDefinition(definitionText);
  return {
    device: createVialMock(
      baselineMockOptions(baseline, parsed, new TextEncoder().encode(definitionText)),
    ),
    baseline,
    definition: { text: definitionText, parsed },
  };
}
