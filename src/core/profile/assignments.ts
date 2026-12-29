/**
 * 共通の割り当てと、機器ごとの違いの分け方。
 *
 * 1 台ぶんの割り当てを書き換えても、ほかの機器の動作は変えない。書き換えた位置について
 * 全機器の値を求め直し、共通にするものと違いにするものを改めて分けることで保証する（ADR 0060）。
 */

import { canonicalKeycode } from "../validation/keycode-vocabulary.ts";
import {
  type DecodeContext,
  type EncodeContext,
  encodeSend,
  type KeyValue,
  keyIdentity,
} from "./key-value.ts";
import { DEVICE_IDS, defaultValue, type DeviceId, hasPosition } from "./positions.ts";
import type { Actions, DeviceFiles, Profile, ProfileKeys } from "./schema.ts";

/** `layer 番号 → 位置 → 値`。1 台ぶんの割り当てを、共通と違いを重ねた後の形で持つ。 */
export type DeviceKeys = ReadonlyMap<number, ReadonlyMap<string, KeyValue>>;

export function presentDevices(devices: DeviceFiles): readonly DeviceId[] {
  return DEVICE_IDS.filter((device) => devices[device] !== undefined);
}

export function encodeContext(profile: Profile, actions: Actions): EncodeContext {
  return {
    layerIndex: (name) => {
      const index = profile.layers.indexOf(name);
      return index === -1 ? undefined : index;
    },
    action: (name) =>
      Object.hasOwn(actions.actions, name) ? actions.actions[name]?.send : undefined,
  };
}

/**
 * QMK 表記からショートカットの名前を引く表。
 *
 * 同じキーを送る定義が 2 つ以上あると、どちらのつもりか決められないので引かせない。
 */
export function actionNames(actions: Actions): NonNullable<DecodeContext["actionName"]> {
  const names = new Map<string, string | undefined>();
  for (const [name, action] of Object.entries(actions.actions)) {
    const qmk = canonicalKeycode(encodeSend(action.send));
    names.set(qmk, names.has(qmk) ? undefined : name);
  }
  return (qmk) => names.get(canonicalKeycode(qmk));
}

/** 1 台ぶんの割り当て。書かれていない位置は含めない。 */
export function deviceKeys(profile: Profile, device: DeviceId): DeviceKeys {
  const own = profile.devices[device]?.keys ?? {};
  return new Map(
    profile.layers.map((layer, index) => [
      index,
      new Map<string, KeyValue>([
        // 共通の割り当ては、その機器に無い位置を黙って読み飛ばす。
        ...entries(profile.keys, layer).filter(([position]) => hasPosition(device, position)),
        ...entries(own, layer),
      ]),
    ]),
  );
}

function entries(keys: ProfileKeys, layer: string): [string, KeyValue][] {
  return Object.entries(keys[layer] ?? {}).flatMap(([position, value]) =>
    value === undefined ? [] : [[position, value] as [string, KeyValue]],
  );
}

/** 1 つの位置について、機器ごとに望む値。`undefined` は値で表せない素通し。 */
export interface PlacedValues {
  readonly layer: number;
  readonly position: string;
  readonly values: ReadonlyMap<DeviceId, KeyValue | undefined>;
}

/**
 * 位置ごとの望む値を、共通の割り当てと機器ごとの違いへ分けて書き込む。
 *
 * 共通には、最も多くの機器が使う値を置く。同数なら今の共通の値を優先し、無ければ
 * `DEVICE_IDS` の先頭に近い機器の値にする。違いがあるときだけ機器の側へ書く。
 */
export function placeValues(
  profile: Profile,
  actions: Actions,
  placed: readonly PlacedValues[],
): Profile {
  const next = structuredClone(profile);
  const context = encodeContext(profile, actions);
  const identity = (value: KeyValue | undefined): string =>
    value === undefined ? "native" : keyIdentity(value, context);

  for (const { layer, position, values } of placed) {
    const name = profile.layers[layer];
    if (name === undefined) throw new Error(`layer ${layer} が配列セットに無い`);
    const fallback = (device: DeviceId): string => identity(defaultValue(device, layer, position));
    const sharers = [...values.keys()];
    const common = commonValue(values, next.keys[name]?.[position], identity);
    const commonIdentity = common === undefined ? undefined : identity(common);
    // 全員の既定と同じ値は書かなくてよい。書かないほうが、正規形が短くなる。
    const shared =
      common !== undefined && !sharers.every((device) => fallback(device) === commonIdentity)
        ? common
        : undefined;
    set(next.keys, name, position, shared);

    for (const device of sharers) {
      const value = values.get(device);
      const inherited =
        shared !== undefined && hasPosition(device, position) ? identity(shared) : fallback(device);
      const override = identity(value) === inherited ? undefined : value;
      const section = next.devices[device];
      if (section === undefined && override === undefined) continue;
      const target = section ?? {};
      target.keys ??= {};
      set(target.keys, name, position, override);
      next.devices[device] = target;
    }
  }
  return next;
}

function commonValue(
  values: ReadonlyMap<DeviceId, KeyValue | undefined>,
  current: KeyValue | undefined,
  identity: (value: KeyValue | undefined) => string,
): KeyValue | undefined {
  // 1 台にしか無い位置は、共通にする意味が無い。素通しが混ざると、共通の値で上書きしてしまう。
  if (values.size < 2) return undefined;
  const groups = new Map<string, { value: KeyValue; count: number }>();
  for (const value of values.values()) {
    if (value === undefined) return undefined;
    const key = identity(value);
    const group = groups.get(key);
    groups.set(key, { value: group?.value ?? value, count: (group?.count ?? 0) + 1 });
  }
  const most = Math.max(...[...groups.values()].map((group) => group.count));
  const candidates = [...groups].filter(([, group]) => group.count === most);
  const kept =
    current === undefined ? undefined : candidates.find(([key]) => key === identity(current));
  return (kept ?? candidates[0])?.[1].value;
}

function set(
  keys: ProfileKeys,
  layer: string,
  position: string,
  value: KeyValue | undefined,
): void {
  if (value === undefined) {
    const assignments = keys[layer];
    if (assignments === undefined) return;
    delete assignments[position];
    if (Object.keys(assignments).length === 0) delete keys[layer];
    return;
  }
  keys[layer] = { ...keys[layer], [position]: value };
}

/**
 * 1 台ぶんの割り当てを `before` から `after` へ書き換える。変わっていない位置には触れない。
 *
 * `named` は書き込む値で、`after` と同じ動作をショートカットの名前などで表したもの。
 */
export function replaceDeviceKeys(
  profile: Profile,
  actions: Actions,
  devices: DeviceFiles,
  device: DeviceId,
  keys: { readonly before: DeviceKeys; readonly after: DeviceKeys; readonly named: DeviceKeys },
): Profile {
  const context = encodeContext(profile, actions);
  const others = presentDevices(devices).filter((other) => other !== device);
  const current = new Map(others.map((other) => [other, deviceKeys(profile, other)]));
  const placed: PlacedValues[] = [];
  profile.layers.forEach((_, layer) => {
    const before = keys.before.get(layer);
    const after = keys.after.get(layer);
    const positions = new Set([...(before?.keys() ?? []), ...(after?.keys() ?? [])]);
    for (const position of positions) {
      const fallback = defaultValue(device, layer, position);
      const from = before?.get(position) ?? fallback;
      const to = after?.get(position) ?? fallback;
      const same =
        from === undefined || to === undefined
          ? from === to
          : keyIdentity(from, context) === keyIdentity(to, context);
      if (same) continue;
      const values = new Map<DeviceId, KeyValue | undefined>();
      for (const candidate of DEVICE_IDS) {
        if (candidate === device) {
          values.set(device, keys.named.get(layer)?.get(position) ?? fallback);
        } else if (current.has(candidate) && hasPosition(candidate, position)) {
          values.set(
            candidate,
            current.get(candidate)?.get(layer)?.get(position) ??
              defaultValue(candidate, layer, position),
          );
        }
      }
      placed.push({ layer, position, values });
    }
  });
  return placeValues(profile, actions, placed);
}

/** 1 台ぶんの割り当てに現れる layer の数まで、配列セットの layer を増やす。 */
export function ensureLayers(profile: Profile, count: number): Profile {
  if (profile.layers.length >= count) return profile;
  const layers = [...profile.layers];
  while (layers.length < count) {
    let name = `layer${layers.length}`;
    while (layers.includes(name)) name = `${name}_`;
    layers.push(name);
  }
  return { ...profile, layers };
}
