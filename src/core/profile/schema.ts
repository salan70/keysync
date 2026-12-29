/**
 * 配列セットの各ファイルの形。型、読み込みの検査、JSON Schema は、すべてここから導く（ADR 0060）。
 *
 * どのファイルも、知らない項目があれば拒む。書き間違いを黙って捨てないためである。
 */

import { z } from "zod";
import {
  isMacDeviceName,
  MAC_FLOW_TAP_TERM_RANGE,
  MAC_TAPPING_TERM_RANGE,
} from "../mac-keymap/types.ts";
import { keyValueSchema, NAME_PATTERN, sendSchema } from "./key-value.ts";
import { DEVICE_IDS, POSITIONS } from "./positions.ts";

/** 配列セットの名前。ファイル名になる。規則は保持したキーマップ（ADR 0053）と同じ。 */
export const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

const layerName = z
  .string()
  .regex(NAME_PATTERN, "layer の名前は小文字で始まる英小文字、数字、_ だけ（64 文字まで）");

/** `layer → 位置 → 値`。書かれていない位置は、機器ごとの既定の動作になる。 */
const keysSchema = z.record(layerName, z.partialRecord(z.enum(POSITIONS), keyValueSchema));

const indexKey = z.string().regex(/^(0|[1-9][0-9]*)$/, "番号は 0 以上の整数");
const tapDanceEntry = z.tuple([z.string(), z.string(), z.string(), z.string(), z.number()]);
const comboEntry = z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]);

/** 機器の基準値から変えた分だけを、番号ごとに持つ。 */
const cornixOverrides = z.strictObject({
  keys: keysSchema.optional(),
  /** どのキーからも使っていない Tap Dance の枠。使っているものはキーの値が持つ。 */
  tap_dance: z.record(indexKey, tapDanceEntry).optional(),
  combo: z.record(indexKey, comboEntry).optional(),
  macro: z.record(indexKey, z.json()).optional(),
  key_override: z.record(indexKey, z.json()).optional(),
  alt_repeat_key: z.record(indexKey, z.json()).optional(),
  settings: z.record(indexKey, z.number()).optional(),
});

const tappingTerm = z.int().min(MAC_TAPPING_TERM_RANGE.min).max(MAC_TAPPING_TERM_RANGE.max);
const flowTapTerm = z.int().min(MAC_FLOW_TAP_TERM_RANGE.min).max(MAC_FLOW_TAP_TERM_RANGE.max);

const hostOverrides = z.strictObject({
  keys: keysSchema.optional(),
  tapping_term_ms: tappingTerm.optional(),
  flow_tap_term_ms: flowTapTerm.optional(),
});

/** `profiles/<name>.yaml`。layer の並び順が layer 番号になる。 */
export const profileSchema = z
  .strictObject({
    schema: z.literal("keysync/profile@1"),
    description: z.string().optional(),
    layers: z.array(layerName).min(1).max(32),
    /** 同じ名前の位置を持つ機器すべてに効く割り当て。 */
    keys: keysSchema,
    /** 機器ごとの違い。 */
    devices: z.strictObject({
      cornix: cornixOverrides.optional(),
      "mac-ansi": hostOverrides.optional(),
      "mac-jis": hostOverrides.optional(),
      "linux-ansi": hostOverrides.optional(),
      "linux-jis": hostOverrides.optional(),
    }),
  })
  .superRefine((profile, context) => {
    const layers = new Set(profile.layers);
    if (layers.size !== profile.layers.length) {
      context.addIssue({ code: "custom", path: ["layers"], message: "layer の名前が重複している" });
    }
    const sections = [
      { path: ["keys"], keys: profile.keys },
      ...DEVICE_IDS.map((device) => ({
        path: ["devices", device, "keys"],
        keys: profile.devices[device]?.keys ?? {},
      })),
    ];
    for (const { path, keys } of sections) {
      for (const [layer, assignments] of Object.entries(keys)) {
        if (!layers.has(layer)) {
          context.addIssue({
            code: "custom",
            path: [...path, layer],
            message: `layer ${layer} が layers に無い`,
          });
        }
        for (const [position, value] of Object.entries(assignments)) {
          for (const target of referencedLayers(value ?? {})) {
            if (layers.has(target)) continue;
            context.addIssue({
              code: "custom",
              path: [...path, layer, position],
              message: `layer ${target} が layers に無い`,
            });
          }
        }
      }
    }
  });

/** 値の中に現れる layer の名前。`tap` などの欄の中も見る。 */
function referencedLayers(value: object): readonly string[] {
  return Object.entries(value).flatMap(([field, child]) => {
    if (field === "layer" && typeof child === "string") return [child];
    return typeof child === "object" && child !== null ? referencedLayers(child) : [];
  });
}

/** `actions.yaml`。ショートカットの名前と意味。 */
export const actionsSchema = z.strictObject({
  schema: z.literal("keysync/actions@1"),
  actions: z.record(
    z.string().regex(NAME_PATTERN),
    z.strictObject({
      /** 画面と画像に出す短い名前。 */
      label: z.string().min(1),
      /** 何が起きるか。AI が選ぶときの手がかりにもなる。 */
      description: z.string().min(1),
      /** 受け取るアプリ。 */
      app: z.string().min(1).optional(),
      send: sendSchema,
    }),
  ),
});

/** `keysync image` が作る画像の見せ方。省いた項目は既定の値になる。 */
export const imageSettingsSchema = z.strictObject({
  theme: z.enum(["light", "dark"]).default("light"),
  /** `overview` は全 layer を 1 枚に重ね、`layers` は layer ごとの盤面を並べる。 */
  views: z
    .array(z.enum(["overview", "layers"]))
    .min(1)
    .default(["overview", "layers"]),
  formats: z
    .array(z.enum(["png", "svg"]))
    .min(1)
    .default(["png"]),
  /** 描く機器。省くと、設定のある機器すべて。 */
  devices: z.array(z.enum(DEVICE_IDS)).min(1).optional(),
});

/** `keysync.yaml`。この workspace が使う配列セットと、画像の見せ方。 */
export const workspaceSchema = z.strictObject({
  schema: z.literal("keysync/workspace@1"),
  profile: z.string().regex(PROFILE_NAME, "配列セットの名前は英小文字、数字、- だけ"),
  images: imageSettingsSchema.optional(),
});

/**
 * `devices/cornix.yaml`。どの配列セットにも共通の、機器側の情報と基準値。
 *
 * `base` は取り込んだ時点の値で、配列セットの編集では書き換えない。
 */
export const cornixDeviceSchema = z.strictObject({
  schema: z.literal("keysync/device-cornix@1"),
  keyboard: z.strictObject({ uid: z.string(), name: z.string() }),
  definition: z.strictObject({ path: z.string(), digest: z.string() }),
  vial: z.strictObject({
    version: z.number(),
    vial_protocol: z.number(),
    via_protocol: z.number(),
    layout_options: z.number(),
    key_order: z.array(z.string()),
    unknown: z.record(z.string(), z.json()),
  }),
  layer_count: z.int().min(1).max(32),
  base: z.strictObject({
    tap_dance: z.array(tapDanceEntry),
    combo: z.array(comboEntry),
    macro: z.array(z.json()),
    key_override: z.array(z.json()),
    alt_repeat_key: z.array(z.json()),
    settings: z.record(z.string(), z.number()),
  }),
});

const hostBase = z.strictObject({ tapping_term_ms: tappingTerm, flow_tap_term_ms: flowTapTerm });

/** `devices/mac-<layout>.yaml`。適用先のキーボードと、判定時間の基準値。 */
export const macDeviceSchema = z.strictObject({
  schema: z.literal("keysync/device-mac@1"),
  targets: z.array(
    z.union([
      z.strictObject({ built_in: z.literal(true) }),
      z.strictObject({ name: z.string().refine(isMacDeviceName, "製品名に使えない文字がある") }),
    ]),
  ),
  base: hostBase,
});

const hardwareId = z.int().min(0).max(0xffff);

/** `devices/linux-<layout>.yaml`。 */
export const linuxDeviceSchema = z.strictObject({
  schema: z.literal("keysync/device-linux@1"),
  targets: z.array(z.strictObject({ vendor_id: hardwareId, product_id: hardwareId })),
  base: hostBase,
});

export type Profile = z.infer<typeof profileSchema>;
export type ProfileKeys = Profile["keys"];
export type Actions = z.infer<typeof actionsSchema>;
export type Workspace = z.infer<typeof workspaceSchema>;
export type ImageSettings = z.infer<typeof imageSettingsSchema>;
export type CornixDevice = z.infer<typeof cornixDeviceSchema>;
export type MacDevice = z.infer<typeof macDeviceSchema>;
export type LinuxDevice = z.infer<typeof linuxDeviceSchema>;

export const EMPTY_ACTIONS: Actions = { schema: "keysync/actions@1", actions: {} };

/** 書かれている機器だけを持つ。無い機器は、配列セットの対象にならない。 */
export interface DeviceFiles {
  readonly cornix?: CornixDevice;
  readonly "mac-ansi"?: MacDevice;
  readonly "mac-jis"?: MacDevice;
  readonly "linux-ansi"?: LinuxDevice;
  readonly "linux-jis"?: LinuxDevice;
}

/** JSON Schema の書き出しに使う、ファイルの種類と形の対応。 */
export const PROFILE_FILE_SCHEMAS = {
  workspace: workspaceSchema,
  profile: profileSchema,
  actions: actionsSchema,
  "device-cornix": cornixDeviceSchema,
  "device-mac": macDeviceSchema,
  "device-linux": linuxDeviceSchema,
} as const;
