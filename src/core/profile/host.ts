/** 配列セットと、Apple 製キーボードの設定（Mac と Linux）の相互変換。 */

import type { LinuxKeymapDocument } from "../linux-keymap/types.ts";
import type { MacKeymapDocument, MacLayerAssignments } from "../mac-keymap/types.ts";
import { classifyKeycode } from "../validation/keycode-vocabulary.ts";
import { createDiagnostic, type Diagnostic } from "../validation/types.ts";
import {
  actionNames,
  type DeviceKeys,
  deviceKeys,
  encodeContext,
  ensureLayers,
  replaceDeviceKeys,
} from "./assignments.ts";
import {
  decodeKey,
  type DecodeContext,
  encodeKey,
  type KeyValue,
  keyIdentity,
} from "./key-value.ts";
import { defaultValue, type HostDeviceId, hostLayout } from "./positions.ts";
import type { Actions, DeviceFiles, LinuxDevice, MacDevice, Profile } from "./schema.ts";

type HostBody = Pick<MacKeymapDocument, "layout" | "tappingTermMs" | "flowTapTermMs" | "layers">;

type HostSection = NonNullable<Profile["devices"]["mac-ansi"]>;

/** 変換した設定と、その機器で表せずに落とした動作の診断。 */
export interface HostState<T> {
  readonly document: T;
  readonly diagnostics: readonly Diagnostic[];
}

export function compileMac(
  profile: Profile,
  actions: Actions,
  id: HostDeviceId,
  device: MacDevice,
): HostState<MacKeymapDocument> {
  const { body, diagnostics } = compileHost(profile, actions, id, device.base);
  return {
    document: {
      ...body,
      devices: device.targets.map((target) =>
        "name" in target ? { name: target.name } : { builtIn: true },
      ),
    },
    diagnostics,
  };
}

export function compileLinux(
  profile: Profile,
  actions: Actions,
  id: HostDeviceId,
  device: LinuxDevice,
): HostState<LinuxKeymapDocument> {
  const { body, diagnostics } = compileHost(profile, actions, id, device.base);
  return {
    document: {
      ...body,
      devices: device.targets.map((target) => ({
        vendorId: target.vendor_id,
        productId: target.product_id,
      })),
    },
    diagnostics,
  };
}

function compileHost(
  profile: Profile,
  actions: Actions,
  id: HostDeviceId,
  base: MacDevice["base"],
): { body: HostBody; diagnostics: readonly Diagnostic[] } {
  const section = profile.devices[id];
  const context = encodeContext(profile, actions);
  const diagnostics: Diagnostic[] = [];
  const layers = new Map<number, MacLayerAssignments>();
  const referenced = new Set<number>([0]);
  for (const [layer, assignments] of deviceKeys(profile, id)) {
    const encoded = new Map<string, string>();
    for (const [position, value] of assignments) {
      const fallback = defaultValue(id, layer, position);
      if (
        fallback !== undefined &&
        keyIdentity(value, context) === keyIdentity(fallback, context)
      ) {
        continue;
      }
      const { qmk, lossy } = encodeKey(value, context);
      if (lossy) {
        diagnostics.push(
          createDiagnostic(
            "profile/unsupported-gesture",
            "warning",
            { kind: "macKey", layer, keyCode: position },
            `${profile.layers[layer]} の ${position} にある 2 回押しなどの動作は、${id} ではまだ使えない`,
            { keyCode: position, device: id, qmk },
          ),
        );
      }
      encoded.set(position, qmk);
      const lexeme = classifyKeycode(qmk);
      if (lexeme.kind === "layerSwitch") referenced.add(lexeme.layer);
    }
    layers.set(layer, encoded);
  }
  return {
    body: {
      layout: hostLayout(id),
      tappingTermMs: section?.tapping_term_ms ?? base.tapping_term_ms,
      flowTapTermMs: section?.flow_tap_term_ms ?? base.flow_tap_term_ms,
      // 割り当ても参照も無い layer は出さない。Cornix LP だけが使う layer まで並ぶのを避ける。
      layers: new Map(
        [...layers].filter(([layer, encoded]) => encoded.size > 0 || referenced.has(layer)),
      ),
    },
    diagnostics,
  };
}

export function createMacDevice(document: MacKeymapDocument): MacDevice {
  return {
    schema: "keysync/device-mac@1",
    targets: macTargets(document),
    base: hostBase(document),
  };
}

export function createLinuxDevice(document: LinuxKeymapDocument): LinuxDevice {
  return {
    schema: "keysync/device-linux@1",
    targets: linuxTargets(document),
    base: hostBase(document),
  };
}

function macTargets(document: MacKeymapDocument): MacDevice["targets"] {
  return document.devices.map((device) =>
    "name" in device ? { name: device.name } : { built_in: true },
  );
}

function linuxTargets(document: LinuxKeymapDocument): LinuxDevice["targets"] {
  return document.devices.map(({ vendorId, productId }) => ({
    vendor_id: vendorId,
    product_id: productId,
  }));
}

function hostBase(document: HostBody): MacDevice["base"] {
  return { tapping_term_ms: document.tappingTermMs, flow_tap_term_ms: document.flowTapTermMs };
}

/** 編集後の Mac の設定を書き戻す。適用先のキーボードは機器の側、割り当ては配列セットの側へ入る。 */
export function absorbMac(
  profile: Profile,
  actions: Actions,
  devices: DeviceFiles,
  id: "mac-ansi" | "mac-jis",
  document: MacKeymapDocument,
): { profile: Profile; device: MacDevice } {
  const device = devices[id] ?? createMacDevice(document);
  const before = (target: Profile): HostBody => compileMac(target, actions, id, device).document;
  return {
    profile: absorbHost(profile, actions, { ...devices, [id]: device }, id, {
      before,
      after: document,
      base: device.base,
    }),
    device: { ...device, targets: macTargets(document) },
  };
}

/** 編集後の Linux の設定を書き戻す。 */
export function absorbLinux(
  profile: Profile,
  actions: Actions,
  devices: DeviceFiles,
  id: "linux-ansi" | "linux-jis",
  document: LinuxKeymapDocument,
): { profile: Profile; device: LinuxDevice } {
  const device = devices[id] ?? createLinuxDevice(document);
  const before = (target: Profile): HostBody => compileLinux(target, actions, id, device).document;
  return {
    profile: absorbHost(profile, actions, { ...devices, [id]: device }, id, {
      before,
      after: document,
      base: device.base,
    }),
    device: { ...device, targets: linuxTargets(document) },
  };
}

function absorbHost(
  profile: Profile,
  actions: Actions,
  devices: DeviceFiles,
  id: HostDeviceId,
  change: {
    readonly before: (profile: Profile) => HostBody;
    readonly after: HostBody;
    readonly base: MacDevice["base"];
  },
): Profile {
  const extended = ensureLayers(profile, Math.max(0, ...change.after.layers.keys()) + 1);
  const replaced = replaceDeviceKeys(extended, actions, devices, id, {
    before: hostKeys(change.before(extended), extended),
    after: hostKeys(change.after, extended),
    named: hostKeys(change.after, extended, actions),
  });
  const next = structuredClone(replaced);
  const { tappingTermMs, flowTapTermMs } = change.after;
  const section: HostSection = {};
  const keys = next.devices[id]?.keys;
  if (keys !== undefined) section.keys = keys;
  if (tappingTermMs !== change.base.tapping_term_ms) section.tapping_term_ms = tappingTermMs;
  if (flowTapTermMs !== change.base.flow_tap_term_ms) section.flow_tap_term_ms = flowTapTermMs;
  next.devices[id] = section;
  return next;
}

/** Mac と Linux の設定から、位置ごとの値を取り出す。 */
export function hostKeys(body: HostBody, profile: Profile, actions?: Actions): DeviceKeys {
  const context: DecodeContext = {
    layerName: (index) => profile.layers[index],
    ...(actions === undefined ? {} : { actionName: actionNames(actions) }),
  };
  return new Map(
    [...body.layers].map(([layer, assignments]) => [
      layer,
      new Map<string, KeyValue>(
        [...assignments].map(([position, qmk]) => [position, decodeKey(qmk, context)]),
      ),
    ]),
  );
}
