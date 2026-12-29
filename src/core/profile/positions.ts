/**
 * 配列セットの「位置」と、機器ごとの対応。
 *
 * 位置の名前は Apple 製キーボードの `key_code` 名を使い、Cornix LP の主な英数字キーにも同じ名前を
 * 当てる。同じ名前の位置は 1 つの割り当てを共有できる（ADR 0059）。
 * Cornix LP にだけある位置は `thumb_l1` のように別の名前にする。左右とも、番号は左から数える。
 */

import {
  KARABINER_POSITIONS,
  LAYOUT_MISSING_POSITIONS,
  passthroughKeycode,
} from "../mac-keymap/key-codes.ts";
import type { MacKeyboardLayout } from "../mac-keymap/types.ts";
import { decodeSend, type KeyValue, NONE } from "./key-value.ts";

/** 配列セットを適用できる機器。並び順は、共通の割り当てを選ぶときの優先順でもある。 */
export const DEVICE_IDS = ["cornix", "mac-ansi", "mac-jis", "linux-ansi", "linux-jis"] as const;

export type DeviceId = (typeof DEVICE_IDS)[number];
export type HostDeviceId = Exclude<DeviceId, "cornix">;

export function hostDeviceId(os: "mac" | "linux", layout: MacKeyboardLayout): HostDeviceId {
  return `${os}-${layout}`;
}

export function hostLayout(device: HostDeviceId): MacKeyboardLayout {
  return device.endsWith("-jis") ? "jis" : "ansi";
}

/**
 * Cornix LP の matrix（row ごと、col 順）と位置の対応。`undefined` は物理キーが無い位置。
 * 右手側の row は、配線の都合で外側から内側へ並ぶ。
 */
export const CORNIX_MATRIX: readonly (readonly (string | undefined)[])[] = [
  ["tab", "q", "w", "e", "r", "t", undefined],
  ["caps_lock", "a", "s", "d", "f", "g", undefined],
  ["left_shift", "z", "x", "c", "v", "b", "dial_left"],
  ["bottom_l1", "bottom_l2", "bottom_l3", "thumb_l1", "thumb_l2", "thumb_l3", undefined],
  ["open_bracket", "p", "o", "i", "u", "y", undefined],
  ["quote", "semicolon", "l", "k", "j", "h", "dial_right"],
  ["right_shift", "slash", "period", "comma", "m", "n", undefined],
  ["bottom_r3", "bottom_r2", "bottom_r1", "thumb_r3", "thumb_r2", "thumb_r1", undefined],
];

/** ダイヤルの回転。`[反時計回り, 時計回り]` の順で、`encoder_layout` の並びと同じ。 */
export const CORNIX_ENCODERS: readonly (readonly [string, string])[] = [
  ["dial_left_ccw", "dial_left_cw"],
  ["dial_right_ccw", "dial_right_cw"],
];

const CORNIX_POSITIONS: ReadonlySet<string> = new Set([
  ...CORNIX_MATRIX.flat().filter((position) => position !== undefined),
  ...CORNIX_ENCODERS.flat(),
]);

/** 配列セットに書ける位置の一覧。並び順は、書き出すときの順序でもある。 */
export const POSITIONS: readonly string[] = [
  ...CORNIX_POSITIONS,
  ...[...KARABINER_POSITIONS].filter((position) => !CORNIX_POSITIONS.has(position)).sort(),
];

/** その機器で押せる位置か。 */
export function hasPosition(device: DeviceId, position: string): boolean {
  if (device === "cornix") return CORNIX_POSITIONS.has(position);
  return (
    KARABINER_POSITIONS.has(position) &&
    LAYOUT_MISSING_POSITIONS.get(hostLayout(device))?.has(position) !== true
  );
}

/**
 * 何も書かれていない位置の動作。
 *
 * Apple 製キーボードの layer 0 は刻印どおりの素通しで（ADR 0022）、ほかは割り当てなし。
 * `fn` のように QMK の表記が無い素通しは値で表せないので `undefined` を返す。
 */
export function defaultValue(
  device: DeviceId,
  layer: number,
  position: string,
): KeyValue | undefined {
  if (device === "cornix" || layer > 0) return NONE;
  const native = passthroughKeycode(position);
  return native === undefined ? undefined : decodeSend(native);
}
