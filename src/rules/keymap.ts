/** 配列セットを、ルールが受け取る形（`kit.ts` の `Keymap`）へ変える純関数。 */

import { LEFT_HAND, RIGHT_HAND } from "../core/mac-keymap/kanata/generate.ts";
import { deviceKeys } from "../core/profile/assignments.ts";
import {
  decodeSend,
  type Hold,
  isDual,
  KEY_NAMES,
  type KeyValue,
  type ModifierName,
  type Send,
} from "../core/profile/key-value.ts";
import {
  CORNIX_ENCODERS,
  CORNIX_MATRIX,
  defaultValue,
  type DeviceId,
  hasPosition,
  POSITIONS,
} from "../core/profile/positions.ts";
import type { Actions, Profile } from "../core/profile/schema.ts";
import type { DiagnosticSubject } from "../core/validation/types.ts";
import type { Finger, Gesture, Hand, Key, Keymap, Modifier } from "./kit.ts";

/** CORNIX_MATRIX の先頭 4 行が左手（ADR 0002）。 */
const CORNIX_LEFT_ROWS = 4;
const HOST_THUMBS: ReadonlySet<string> = new Set([
  "spacebar",
  "left_command",
  "right_command",
  "japanese_eisuu",
  "japanese_kana",
]);
const HOST_LEFT: ReadonlySet<string> = new Set(LEFT_HAND);
const HOST_RIGHT: ReadonlySet<string> = new Set(RIGHT_HAND);

export function ruleKeymap(profile: Profile, actions: Actions, device: DeviceId): Keymap {
  const own = deviceKeys(profile, device);
  const keys = profile.layers.flatMap((layer, index) =>
    POSITIONS.filter((position) => hasPosition(device, position)).flatMap((position) => {
      const value = own.get(index)?.get(position) ?? defaultValue(device, index, position);
      if (value === undefined) return [];
      const place = { layer, position, ...reach(device, position) };
      return gestures(value).map(
        ([gesture, slot]): Key => ({
          ...place,
          gesture,
          ...effect(slot, actions),
        }),
      );
    }),
  );
  return {
    device,
    layers: profile.layers,
    keys,
    keyNames: KEY_NAMES,
    actions: Object.fromEntries(
      Object.entries(actions.actions).map(([name, { send }]) => [name, sent(send)]),
    ),
  };
}

/** どの手のどの指で押すか。Apple 製キーボードの手の分け方は、長押しの判定と同じ表を使う。 */
function reach(
  device: DeviceId,
  position: string,
): { readonly hand?: Hand; readonly finger: Finger } {
  if (device !== "cornix") {
    return {
      ...(HOST_LEFT.has(position) ? { hand: "left" } : {}),
      ...(HOST_RIGHT.has(position) ? { hand: "right" } : {}),
      finger: HOST_THUMBS.has(position) ? "thumb" : "other",
    };
  }
  if (position.startsWith("dial_")) {
    return { hand: position.startsWith("dial_left") ? "left" : "right", finger: "dial" };
  }
  const row = CORNIX_MATRIX.findIndex((positions) => positions.includes(position));
  return {
    hand: row < CORNIX_LEFT_ROWS ? "left" : "right",
    finger: position.startsWith("thumb_") ? "thumb" : "other",
  };
}

function gestures(value: KeyValue): readonly (readonly [Gesture, Hold])[] {
  if ("none" in value || "transparent" in value) return [];
  if (!isDual(value)) return [["press", value]];
  return (["tap", "hold", "double", "tap_hold"] as const).flatMap((gesture) => {
    const slot = value[gesture];
    return slot === undefined ? [] : [[gesture, slot] as const];
  });
}

function effect(slot: Hold, actions: Actions): Pick<Key, "key" | "mods" | "action" | "toLayer"> {
  if ("action" in slot) {
    const action = actions.actions[slot.action];
    return { ...(action === undefined ? { mods: [] } : sent(action.send)), action: slot.action };
  }
  if ("layer" in slot) return { toLayer: slot.layer, mods: [] };
  if ("key" in slot || "qmk" in slot) return sent(slot);
  return { mods: sideless(slot.mods) };
}

function sent(send: Send): { readonly key?: string; readonly mods: readonly Modifier[] } {
  const value = "qmk" in send ? decodeSend(send.qmk) : send;
  return "qmk" in value ? { mods: [] } : { key: value.key, mods: sideless(value.mods ?? []) };
}

function sideless(mods: readonly ModifierName[]): readonly Modifier[] {
  return [...new Set(mods.map((mod) => SIDELESS[mod]))];
}

const SIDELESS: Readonly<Record<ModifierName, Modifier>> = {
  ctrl: "ctrl",
  shift: "shift",
  opt: "opt",
  cmd: "cmd",
  rctrl: "ctrl",
  rshift: "shift",
  ropt: "opt",
  rcmd: "cmd",
};

/** 違反した場所を、画面と CLI が使う診断の対象へ変える。 */
export function ruleSubject(
  device: DeviceId,
  layers: readonly string[],
  at: { readonly layer: string; readonly position: string } | undefined,
): DiagnosticSubject {
  const layer = at === undefined ? -1 : layers.indexOf(at.layer);
  if (at === undefined || layer === -1) return { kind: "document" };
  if (device !== "cornix") return { kind: "macKey", layer, keyCode: at.position };
  const index = CORNIX_ENCODERS.findIndex((positions) => positions.includes(at.position));
  if (index !== -1) {
    const direction = CORNIX_ENCODERS[index]?.[0] === at.position ? "ccw" : "cw";
    return { kind: "encoder", layer, index, direction };
  }
  const row = CORNIX_MATRIX.findIndex((positions) => positions.includes(at.position));
  if (row === -1) return { kind: "layer", layer };
  return { kind: "key", layer, row, col: CORNIX_MATRIX[row]?.indexOf(at.position) ?? 0 };
}
