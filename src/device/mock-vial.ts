/** 実機の代わりに Vial の応答を返す偽の機器。test だけが使う。 */

import type { KeyboardDefinition } from "../core/definition/types.ts";
import { encodeVialKeycode } from "../core/keycode/wire.ts";
import type { VilDocument } from "../core/vil/types.ts";
import { MockHidDevice, type MockResponder } from "./mock.ts";
import { VIAL_REPORT_SIZE } from "./protocol.ts";

export interface VialMockOptions {
  readonly definitionBytes: Uint8Array;
  readonly baseline: VilDocument;
  readonly layers: number;
  readonly values: Uint8Array;
  readonly rows: number;
  readonly cols: number;
  readonly macroCount: number;
}

/** `.vil` の全 layer を持つ機器の設定。definition は渡した bytes のまま配る。 */
export function baselineMockOptions(
  baseline: VilDocument,
  definition: KeyboardDefinition,
  definitionBytes: Uint8Array,
): VialMockOptions {
  const layers = baseline.layout.length;
  const rows = definition.matrix.rows;
  const cols = definition.matrix.cols;
  const values = new Uint8Array(layers * rows * cols * 2);
  for (let layer = 0; layer < layers; layer++) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const keycode = baseline.layout[layer]?.[row]?.[col];
        if (typeof keycode !== "string") continue;
        writeBe16(
          values,
          keymapOffset(layers, rows, cols, layer, row, col),
          encodeVialKeycode(keycode, 6),
        );
      }
    }
  }
  return {
    definitionBytes,
    baseline,
    layers,
    values,
    rows,
    cols,
    macroCount: baseline.macro.length,
  };
}

/** baseline `.vil` と definition をそのまま配る Vial device の mock。 */
export function createVialMock(options: VialMockOptions): MockHidDevice {
  return new MockHidDevice(createVialResponder(options));
}

/** 応答だけを取り出したもの。通信の失敗を再現する test は、これを包んで使う。 */
export function createVialResponder(options: VialMockOptions): MockResponder {
  const { definitionBytes, baseline, layers, values, rows, cols, macroCount } = options;
  const settings = Object.entries(baseline.settings).map(
    ([qsid, value]) => [Number(qsid), value] as const,
  );
  const tapDance = baseline.tapDance.map((entry) => [
    ...entry.slice(0, 4).map((value) => encodeVialKeycode(String(value), 6)),
    entry[4],
  ]);
  return async (request) => {
    const response = new Uint8Array(VIAL_REPORT_SIZE);
    switch (request[0]) {
      case 0x01:
        writeBe16(response, 1, baseline.viaProtocol);
        break;
      case 0xfe:
        if (request[1] === 0x00) {
          writeLe32(response, 0, baseline.vialProtocol);
          writeLe64(response, 4, BigInt(baseline.uid));
        } else if (request[1] === 0x01) writeLe32(response, 0, definitionBytes.length);
        else if (request[1] === 0x02) {
          const offset = readLe32(request, 2) * VIAL_REPORT_SIZE;
          response.set(definitionBytes.slice(offset, offset + VIAL_REPORT_SIZE), 0);
        } else if (request[1] === 0x03) {
          const layer = request[2] ?? 0;
          const index = request[3] ?? 0;
          const encoder = baseline.encoderLayout[layer]?.[index] ?? ["KC_NO", "KC_NO"];
          writeBe16(response, 0, encodeVialKeycode(encoder[0] ?? "KC_NO", 6));
          writeBe16(response, 2, encodeVialKeycode(encoder[1] ?? "KC_NO", 6));
        } else if (request[1] === 0x09) {
          response.fill(0xff);
          const cursor = readLe16(request, 2);
          settings
            .filter(([qsid]) => qsid > cursor)
            .forEach(([qsid], index) => writeLe16(response, index * 2, qsid));
        } else if (request[1] === 0x0a) {
          const value = settings.find(([qsid]) => qsid === readLe16(request, 2))?.[1] ?? 0;
          writeLe16(response, 1, value);
        } else if (request[1] === 0x0d && request[2] === 0x00) {
          response[0] = baseline.tapDance.length;
          response[1] = baseline.combo.length;
        } else if (request[1] === 0x0d && request[2] === 0x01) {
          (tapDance[request[3] ?? 0] ?? []).forEach((value, index) =>
            writeLe16(response, 1 + index * 2, value),
          );
        } else if (request[1] === 0x0d && request[2] === 0x02) {
          tapDance[request[3] ?? 0] = [4, 6, 8, 10, 12].map((offset) => readLe16(request, offset));
        } else if (request[1] === 0x0d && request[2] === 0x03) {
          const entry = baseline.combo[request[3] ?? 0] ?? [
            "KC_NO",
            "KC_NO",
            "KC_NO",
            "KC_NO",
            "KC_NO",
          ];
          entry.forEach((value, index) =>
            writeLe16(response, 1 + index * 2, encodeVialKeycode(value, 6)),
          );
        }
        break;
      case 0x02:
        writeBe32(response, 2, baseline.layoutOptions);
        break;
      case 0x04:
        response.set(
          values.slice(
            keymapOffset(layers, rows, cols, request[1] ?? 0, request[2] ?? 0, request[3] ?? 0),
            keymapOffset(layers, rows, cols, request[1] ?? 0, request[2] ?? 0, request[3] ?? 0) + 2,
          ),
          4,
        );
        break;
      case 0x05: {
        // 実機と同じく、writeした値を同一entryの再readとfull readの双方へ反映する。
        const offset = keymapOffset(
          layers,
          rows,
          cols,
          request[1] ?? 0,
          request[2] ?? 0,
          request[3] ?? 0,
        );
        values[offset] = request[4] ?? 0;
        values[offset + 1] = request[5] ?? 0;
        break;
      }
      case 0x0c:
        response[1] = macroCount;
        break;
      case 0x0d:
        writeBe16(response, 1, 0);
        break;
      case 0x11:
        response[1] = layers;
        break;
      case 0x12: {
        const offset = readBe16(request, 1);
        response.set(values.slice(offset, offset + (request[3] ?? 0)), 4);
        break;
      }
      case 0x0e:
        break;
    }
    return response;
  };
}

export function keymapOffset(
  layers: number,
  rows: number,
  cols: number,
  layer: number,
  row: number,
  col: number,
): number {
  return (layer * rows * cols + row * cols + col) * 2;
}
export function writeBe16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >> 8) & 0xff;
  bytes[offset + 1] = value & 0xff;
}
function writeBe32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >> 24) & 0xff;
  bytes[offset + 1] = (value >> 16) & 0xff;
  bytes[offset + 2] = (value >> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}
function writeLe16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >> 8) & 0xff;
}
function writeLe32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >> 8) & 0xff;
  bytes[offset + 2] = (value >> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}
function writeLe64(bytes: Uint8Array, offset: number, value: bigint): void {
  for (let index = 0; index < 8; index++)
    bytes[offset + index] = Number((value >> BigInt(index * 8)) & 0xffn);
}
function readBe16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}
function readLe16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}
function readLe32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16) |
    ((bytes[offset + 3] ?? 0) << 24)
  );
}
