/** 配列セットと `VilDocument` の相互変換。 */

import type { DefinitionBinding } from "../keymap-yaml/types.ts";
import { classifyKeycode } from "../validation/keycode-vocabulary.ts";
import type { VilDocument, VilTapDanceEntry } from "../vil/types.ts";
import {
  actionNames,
  type DeviceKeys,
  deviceKeys,
  encodeContext,
  ensureLayers,
  replaceDeviceKeys,
} from "./assignments.ts";
import { decodeKey, type DecodeContext, encodeKey, type KeyValue, NONE } from "./key-value.ts";
import { CORNIX_ENCODERS, CORNIX_MATRIX } from "./positions.ts";
import type { Actions, CornixDevice, DeviceFiles, Profile } from "./schema.ts";
import { applySparse, diffSparse } from "./sparse.ts";

type Json = CornixDevice["base"]["macro"][number];

/** この配列セットを Cornix LP へ変換できない。 */
export class CornixProfileError extends Error {}

export interface CornixState {
  readonly document: VilDocument;
  readonly binding: DefinitionBinding;
}

/** 配列セットから Cornix LP の設定を作る。 */
export function compileCornix(
  profile: Profile,
  actions: Actions,
  device: CornixDevice,
): CornixState {
  const section = profile.devices.cornix ?? {};
  const keys = deviceKeys(profile, "cornix");
  const used = [...keys].filter(([, assignments]) => assignments.size > 0).map(([layer]) => layer);
  if (used.some((layer) => layer >= device.layer_count)) {
    throw new CornixProfileError(
      `Cornix LP の layer は ${device.layer_count} 枚までだが、それを超える layer に割り当てがある`,
    );
  }

  const combo = applySparse(device.base.combo, section.combo);
  const macro = applySparse(device.base.macro, section.macro);
  const keyOverride = applySparse(device.base.key_override, section.key_override);
  const altRepeatKey = applySparse(device.base.alt_repeat_key, section.alt_repeat_key);
  const table = applySparse(device.base.tap_dance, section.tap_dance);
  const tapDance = assignTapDances(profile, actions, keys, table, [
    combo,
    macro,
    keyOverride,
    altRepeatKey,
  ]);

  const context = encodeContext(profile, actions);
  const encode = (layer: number, position: string): string => {
    const value = keys.get(layer)?.get(position) ?? NONE;
    return encodeKey(value, { ...context, tapDance: tapDance.indexOf }).qmk;
  };
  const layers = Array.from({ length: device.layer_count }, (_, layer) => layer);
  const document: VilDocument = {
    version: device.vial.version,
    uid: device.keyboard.uid,
    layout: layers.map((layer) =>
      CORNIX_MATRIX.map((row) =>
        row.map((position) => (position === undefined ? -1 : encode(layer, position))),
      ),
    ),
    encoderLayout: layers.map((layer) =>
      CORNIX_ENCODERS.map((directions) => directions.map((position) => encode(layer, position))),
    ),
    layoutOptions: device.vial.layout_options,
    macro,
    vialProtocol: device.vial.vial_protocol,
    viaProtocol: device.vial.via_protocol,
    tapDance: tapDance.table,
    combo,
    keyOverride,
    altRepeatKey,
    settings: { ...device.base.settings, ...section.settings },
    raw: { keyOrder: device.vial.key_order, unknown: device.vial.unknown },
  };
  return {
    document,
    binding: {
      keyboardUid: device.keyboard.uid,
      keyboardName: device.keyboard.name,
      definitionPath: device.definition.path,
      definitionDigest: device.definition.digest,
    },
  };
}

/**
 * キーの値が求める Tap Dance に、表の番号を割り当てる。
 *
 * 中身が同じ枠があればその番号を使い、無ければ空いている枠、使われていない枠の順に若い番号を使う。
 * 同じ入力からは必ず同じ番号になる。
 */
function assignTapDances(
  profile: Profile,
  actions: Actions,
  keys: DeviceKeys,
  base: readonly VilTapDanceEntry[],
  references: readonly unknown[],
): { table: VilTapDanceEntry[]; indexOf: (entry: VilTapDanceEntry) => number } {
  const wanted = new Map<string, VilTapDanceEntry>();
  const context = encodeContext(profile, actions);
  const pinned = tapDanceReferences(references);
  for (const assignments of keys.values()) {
    for (const value of assignments.values()) {
      const { qmk } = encodeKey(value, {
        ...context,
        tapDance: (entry) => {
          wanted.set(JSON.stringify(entry), entry);
          return 0;
        },
      });
      // 番号を直接書いた値（空の枠など）は、その枠を動かさない。
      if ("qmk" in value) for (const index of tapDanceReferences(qmk)) pinned.add(index);
    }
  }

  const table = [...base];
  const assigned = new Map<string, number>();
  const taken = new Set(pinned);
  for (const [key] of wanted) {
    const index = table.findIndex((entry) => JSON.stringify(entry) === key);
    if (index === -1) continue;
    assigned.set(key, index);
    taken.add(index);
  }
  for (const [key, entry] of wanted) {
    if (assigned.has(key)) continue;
    const open = table.map((_, index) => index).filter((index) => !taken.has(index));
    const index = open.find((candidate) => isBlank(table[candidate])) ?? open[0];
    if (index === undefined) {
      throw new CornixProfileError(
        `Tap Dance が ${table.length} 個を超える。押し方で分けるキーを減らす`,
      );
    }
    table[index] = entry;
    assigned.set(key, index);
    taken.add(index);
  }
  return {
    table,
    indexOf: (entry) => {
      const index = assigned.get(JSON.stringify(entry));
      if (index === undefined) throw new CornixProfileError("Tap Dance の番号が決まっていない");
      return index;
    },
  };
}

function tapDanceReferences(value: unknown): Set<number> {
  return new Set(
    [...JSON.stringify(value).matchAll(/\bTD\((\d+)\)/g)].map((match) => Number(match[1])),
  );
}

function isBlank(entry: VilTapDanceEntry | undefined): boolean {
  return entry !== undefined && entry.slice(0, 4).every((qmk) => qmk === "KC_NO");
}

/** 取り込んだ設定から、機器の情報と基準値を作る。 */
export function createCornixDevice({ document, binding }: CornixState): CornixDevice {
  return {
    schema: "keysync/device-cornix@1",
    ...hardwareOf({ document, binding }),
    base: {
      tap_dance: document.tapDance.map((entry) => [...entry]),
      combo: document.combo.map((entry) => [...entry]),
      macro: [...document.macro] as Json[],
      key_override: [...document.keyOverride] as Json[],
      alt_repeat_key: [...document.altRepeatKey] as Json[],
      settings: { ...document.settings },
    },
  };
}

function hardwareOf({ document, binding }: CornixState): Omit<CornixDevice, "schema" | "base"> {
  return {
    keyboard: { uid: binding.keyboardUid, name: binding.keyboardName },
    definition: { path: binding.definitionPath, digest: binding.definitionDigest },
    vial: {
      version: document.version,
      vial_protocol: document.vialProtocol,
      via_protocol: document.viaProtocol,
      layout_options: document.layoutOptions,
      key_order: [...document.raw.keyOrder],
      unknown: { ...document.raw.unknown } as Record<string, Json>,
    },
    layer_count: document.layout.length,
  };
}

/**
 * 編集後の Cornix LP の設定を、配列セットへ書き戻す。
 *
 * `device` の基準値は変えない。基準との違いは配列セットが持つ。
 */
export function absorbCornix(
  profile: Profile,
  actions: Actions,
  devices: DeviceFiles & { readonly cornix: CornixDevice },
  state: CornixState,
): { profile: Profile; device: CornixDevice } {
  const { document } = state;
  const { base } = devices.cornix;
  const extended = ensureLayers(profile, document.layout.length);
  const before = compileCornix(extended, actions, devices.cornix).document;
  const replaced = replaceDeviceKeys(extended, actions, devices, "cornix", {
    before: cornixKeys(before, extended),
    after: cornixKeys(document, extended),
    named: cornixKeys(document, extended, actions),
  });

  const referenced = tapDanceReferences([document.layout, document.encoderLayout]);
  const spare = document.tapDance.map((entry, index): VilTapDanceEntry => {
    const original = base.tap_dance[index];
    if (!referenced.has(index) || isBlank(entry)) return entry;
    // 使っている枠の中身はキーの値が持つ。基準と違うときは空けておき、同じ番号へ戻れるようにする。
    if (JSON.stringify(original) === JSON.stringify(entry)) return entry;
    return original !== undefined && isBlank(original)
      ? original
      : ["KC_NO", "KC_NO", "KC_NO", "KC_NO", entry[4]];
  });
  for (const qsid of Object.keys(base.settings)) {
    if (document.settings[qsid] === undefined) {
      throw new CornixProfileError(`settings から基準の項目 ${qsid} が消えている`);
    }
  }
  const settings = Object.fromEntries(
    Object.entries(document.settings).filter(([qsid, value]) => base.settings[qsid] !== value),
  );
  const keys = replaced.devices.cornix?.keys;
  const next = structuredClone(replaced);
  next.devices.cornix = defined({
    keys,
    tap_dance: diffSparse("Tap Dance", base.tap_dance, spare),
    combo: diffSparse("Combo", base.combo, document.combo),
    macro: diffSparse("Macro", base.macro, document.macro as readonly Json[]),
    key_override: diffSparse("Key Override", base.key_override, document.keyOverride as Json[]),
    alt_repeat_key: diffSparse(
      "Alt Repeat Key",
      base.alt_repeat_key,
      document.altRepeatKey as Json[],
    ),
    settings: Object.keys(settings).length === 0 ? undefined : settings,
  }) as NonNullable<Profile["devices"]["cornix"]>;
  return { profile: next, device: { ...devices.cornix, ...hardwareOf(state) } };
}

/** `undefined` の項目を落とす。YAML に `null` として書かないため。 */
function defined(value: object): object {
  return Object.fromEntries(Object.entries(value).filter(([, child]) => child !== undefined));
}

/** Cornix LP の設定から、位置ごとの値を取り出す。`actions` を渡すとショートカットの名前へ置き換える。 */
export function cornixKeys(document: VilDocument, profile: Profile, actions?: Actions): DeviceKeys {
  const context: DecodeContext = {
    layerName: (index) => profile.layers[index],
    tapDance: (index) => document.tapDance[index],
    ...(actions === undefined ? {} : { actionName: actionNames(actions) }),
  };
  return new Map(
    document.layout.map((rows, layer) => {
      const values = new Map<string, KeyValue>();
      const put = (position: string, qmk: string): void => {
        if (classifyKeycode(qmk).kind !== "none") values.set(position, decodeKey(qmk, context));
      };
      if (
        rows.length !== CORNIX_MATRIX.length ||
        rows.some((row, index) => row.length !== CORNIX_MATRIX[index]?.length)
      ) {
        throw new CornixProfileError("Cornix LP の matrix（8 行 7 列）と形が違う");
      }
      CORNIX_MATRIX.forEach((positions, row) =>
        positions.forEach((position, col) => {
          const entry = rows[row]?.[col];
          if ((position === undefined) !== (typeof entry === "number")) {
            throw new CornixProfileError(
              `row ${row} col ${col} の物理キーの有無が Cornix LP と違う`,
            );
          }
          if (position !== undefined && typeof entry === "string") put(position, entry);
        }),
      );
      const encoders = document.encoderLayout[layer] ?? [];
      if (encoders.length !== CORNIX_ENCODERS.length) {
        throw new CornixProfileError(`ダイヤルの数が Cornix LP と違う: ${encoders.length}`);
      }
      CORNIX_ENCODERS.forEach((directions, index) =>
        directions.forEach((position, direction) =>
          put(position, encoders[index]?.[direction] ?? "KC_NO"),
        ),
      );
      return [layer, values];
    }),
  );
}
