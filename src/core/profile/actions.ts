/** 名前を付けたショートカットが、どのキーに割り当たっているか。 */

import { canonicalKeycode } from "../validation/keycode-vocabulary.ts";
import { deviceKeys, presentDevices } from "./assignments.ts";
import { encodeSend, type Hold, isDual, type KeyValue } from "./key-value.ts";
import type { DeviceId } from "./positions.ts";
import type { Actions, DeviceFiles, Profile } from "./schema.ts";

/** 押し方。`press` は、押し方で動作を分けないキー。 */
export type Gesture = "press" | "tap" | "hold" | "double" | "tap_hold";

export interface ActionUse {
  readonly action: string;
  readonly device: DeviceId;
  readonly layer: string;
  readonly position: string;
  readonly gesture: Gesture;
}

/**
 * すべての機器について、ショートカットの割り当て先を集める。
 *
 * 名前で割り当てたキーだけでなく、同じキー入力を直接書いたキーも数える。
 */
export function listActionUses(
  profile: Profile,
  actions: Actions,
  devices: DeviceFiles,
): readonly ActionUse[] {
  const sends = Object.entries(actions.actions).map(
    ([name, action]) => [name, canonicalKeycode(encodeSend(action.send))] as const,
  );
  return presentDevices(devices).flatMap((device) =>
    [...deviceKeys(profile, device)].flatMap(([index, assignments]) =>
      [...assignments].flatMap(([position, value]) =>
        gestures(value).flatMap(([gesture, slot]) =>
          sends
            .filter(([name, qmk]) => matches(slot, name, qmk))
            .map(([action]) => ({
              action,
              device,
              layer: profile.layers[index] ?? String(index),
              position,
              gesture,
            })),
        ),
      ),
    ),
  );
}

function gestures(value: KeyValue): readonly (readonly [Gesture, Hold])[] {
  if ("none" in value || "transparent" in value) return [];
  if (!isDual(value)) return [["press", value]];
  return (["tap", "hold", "double", "tap_hold"] as const).flatMap((gesture) => {
    const slot = value[gesture];
    return slot === undefined ? [] : [[gesture, slot] as const];
  });
}

function matches(slot: Hold, name: string, qmk: string): boolean {
  if ("action" in slot) return slot.action === name;
  if ("key" in slot || "qmk" in slot) return canonicalKeycode(encodeSend(slot)) === qmk;
  return false;
}
