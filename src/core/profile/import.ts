/** 機器ごとの設定から、配列セット 1 つと機器のファイルを作る。 */

import type { LinuxKeymapDocument } from "../linux-keymap/types.ts";
import type { MacKeymapDocument } from "../mac-keymap/types.ts";
import {
  type DeviceKeys,
  ensureLayers,
  type PlacedValues,
  placeValues,
  presentDevices,
} from "./assignments.ts";
import { absorbCornix, cornixKeys, type CornixState, createCornixDevice } from "./cornix.ts";
import { createLinuxDevice, createMacDevice, hostKeys } from "./host.ts";
import type { KeyValue } from "./key-value.ts";
import { defaultValue, type DeviceId, hasPosition } from "./positions.ts";
import type { Actions, DeviceFiles, Profile } from "./schema.ts";

export interface ImportSource {
  readonly cornix?: CornixState;
  readonly "mac-ansi"?: MacKeymapDocument;
  readonly "mac-jis"?: MacKeymapDocument;
  readonly "linux-ansi"?: LinuxKeymapDocument;
  readonly "linux-jis"?: LinuxKeymapDocument;
}

/**
 * すべての機器の割り当てを一度に見て、共通と違いに分ける。
 *
 * `layerNames` は番号順の名前で、足りない分は `layerN` で補う。
 */
export function importProfile(
  source: ImportSource,
  actions: Actions,
  layerNames: readonly string[],
): { profile: Profile; devices: DeviceFiles } {
  const hosts = {
    "mac-ansi": source["mac-ansi"],
    "mac-jis": source["mac-jis"],
    "linux-ansi": source["linux-ansi"],
    "linux-jis": source["linux-jis"],
  };
  const layerCount = Math.max(
    1,
    source.cornix?.document.layout.length ?? 0,
    ...Object.values(hosts).flatMap((host) =>
      host === undefined ? [] : [...host.layers.keys()].map((layer) => layer + 1),
    ),
  );
  const empty: Profile = ensureLayers(
    {
      schema: "keysync/profile@1",
      layers: layerNames.length === 0 ? ["base"] : layerNames.slice(0, layerCount),
      keys: {},
      devices: {},
    },
    layerCount,
  );

  const devices: DeviceFiles = {
    ...(source.cornix === undefined ? {} : { cornix: createCornixDevice(source.cornix) }),
    ...(source["mac-ansi"] === undefined
      ? {}
      : { "mac-ansi": createMacDevice(source["mac-ansi"]) }),
    ...(source["mac-jis"] === undefined ? {} : { "mac-jis": createMacDevice(source["mac-jis"]) }),
    ...(source["linux-ansi"] === undefined
      ? {}
      : { "linux-ansi": createLinuxDevice(source["linux-ansi"]) }),
    ...(source["linux-jis"] === undefined
      ? {}
      : { "linux-jis": createLinuxDevice(source["linux-jis"]) }),
  };

  const keys = new Map<DeviceId, DeviceKeys>();
  if (source.cornix !== undefined) {
    keys.set("cornix", cornixKeys(source.cornix.document, empty, actions));
  }
  for (const [id, host] of Object.entries(hosts)) {
    if (host !== undefined) keys.set(id as DeviceId, hostKeys(host, empty, actions));
  }

  const profile = placeValues(empty, actions, placeAll(empty, devices, keys));
  // Tap Dance の表などのうち、キーの値で表せない分を基準値と比べて残す。
  return source.cornix !== undefined && devices.cornix !== undefined
    ? {
        profile: absorbCornix(
          profile,
          actions,
          { ...devices, cornix: devices.cornix },
          source.cornix,
        ).profile,
        devices,
      }
    : { profile, devices };
}

function placeAll(
  profile: Profile,
  devices: DeviceFiles,
  keys: ReadonlyMap<DeviceId, DeviceKeys>,
): readonly PlacedValues[] {
  const present = presentDevices(devices);
  return profile.layers.flatMap((_, layer) => {
    const positions = new Set(
      present.flatMap((device) => [...(keys.get(device)?.get(layer)?.keys() ?? [])]),
    );
    return [...positions].map((position) => {
      const values = new Map<DeviceId, KeyValue | undefined>();
      for (const device of present) {
        const value = keys.get(device)?.get(layer)?.get(position);
        if (value === undefined && !hasPosition(device, position)) continue;
        values.set(device, value ?? defaultValue(device, layer, position));
      }
      return { layer, position, values };
    });
  });
}
