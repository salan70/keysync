/**
 * キー 1 つに割り当てる値の型と、QMK 表記との相互変換。
 *
 * 値は「押したら何が起きるか」を構造で持ち、機器ごとの表し方（`LT1(...)`、`TD(n)` など）は
 * 持たない。構造で表せない表記だけ `{ qmk: "..." }` で逐語保持する（ADR 0060）。
 *
 * すべて純粋関数で、layer 番号、ショートカット、Tap Dance の表は引数の文脈から引く。
 */

import { z } from "zod";
import { baseOf } from "../keycode/shifted.ts";
import { KARABINER_MODIFIERS } from "../mac-keymap/key-codes.ts";
import {
  BASIC_KEYCODES,
  canonicalKeycode,
  classifyKeycode,
  KEYCODE_ALIASES,
  type LayerAction,
} from "../validation/keycode-vocabulary.ts";
import type { VilTapDanceEntry } from "../vil/types.ts";

/** layer とショートカットの名前。YAML の key にも使うので、記号と空白を許さない。 */
export const NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

const nameSchema = z
  .string()
  .regex(NAME_PATTERN, "名前は小文字で始まる英小文字、数字、_ だけ（64 文字まで）");

/** Tap Dance の判定時間の既定（ms）。`double` などを書いて `term_ms` を省いたときに使う。 */
export const DEFAULT_TAP_DANCE_TERM_MS = 200;

const KEY_PREFIX = "KC_";

/** `KC_A` → `a`。別名と shift 済みの keycode は、同じ意味を 2 通りに書けないよう除く。 */
export const KEY_NAMES: readonly string[] = [...BASIC_KEYCODES]
  .filter(
    (keycode) =>
      keycode.startsWith(KEY_PREFIX) &&
      !KEYCODE_ALIASES.has(keycode) &&
      baseOf(keycode) === undefined,
  )
  .map((keycode) => keycode.slice(KEY_PREFIX.length).toLowerCase());

const KEY_NAME_SET: ReadonlySet<string> = new Set(KEY_NAMES);

/** 修飾キーの名前。左右は区別する（`RCG` と `LCG` は別の入力になる）。並びが正規の順序。 */
export const MODIFIER_NAMES = [
  "ctrl",
  "shift",
  "opt",
  "cmd",
  "rctrl",
  "rshift",
  "ropt",
  "rcmd",
] as const;

export type ModifierName = (typeof MODIFIER_NAMES)[number];

const MODIFIER_BY_POSITION: Readonly<Record<string, ModifierName>> = {
  left_control: "ctrl",
  left_shift: "shift",
  left_option: "opt",
  left_command: "cmd",
  right_control: "rctrl",
  right_shift: "rshift",
  right_option: "ropt",
  right_command: "rcmd",
};

/** 修飾キー単体の keycode。Tap Dance の欄は keycode しか持てないので、hold をこれで表す。 */
const MODIFIER_KEYCODES: Readonly<Record<ModifierName, string>> = {
  ctrl: "KC_LCTRL",
  shift: "KC_LSHIFT",
  opt: "KC_LALT",
  cmd: "KC_LGUI",
  rctrl: "KC_RCTRL",
  rshift: "KC_RSHIFT",
  ropt: "KC_RALT",
  rcmd: "KC_RGUI",
};

/** 同じ組み合わせに複数の表記があるときに選ばないほう。残りは `core/keycode/wire.ts` の代表と同じ。 */
const ALTERNATE_WRAPPERS: ReadonlySet<string> = new Set(["ALL", "SCMD", "SWIN", "LCS"]);

const MODIFIERS_BY_WRAPPER: ReadonlyMap<string, readonly ModifierName[]> = new Map(
  [...KARABINER_MODIFIERS]
    .filter(([wrapper]) => !ALTERNATE_WRAPPERS.has(wrapper))
    .map(([wrapper, positions]) => [
      wrapper,
      sortModifiers(positions.flatMap((position) => MODIFIER_BY_POSITION[position] ?? [])),
    ]),
);

const WRAPPER_BY_MODIFIERS: ReadonlyMap<string, string> = new Map(
  [...MODIFIERS_BY_WRAPPER].map(([wrapper, modifiers]) => [modifiers.join("+"), wrapper]),
);

function sortModifiers(modifiers: readonly ModifierName[]): readonly ModifierName[] {
  return MODIFIER_NAMES.filter((name) => modifiers.includes(name));
}

const modsSchema = z
  .array(z.enum(MODIFIER_NAMES))
  .min(1)
  .refine((mods) => new Set(mods).size === mods.length, "同じ修飾キーが重複している")
  .refine(
    (mods) => WRAPPER_BY_MODIFIERS.has(sortModifiers(mods).join("+")),
    "この修飾キーの組み合わせは QMK の表記に無い",
  );

/** 送るキー 1 つ。 */
const sendKeySchema = z.strictObject({ key: z.enum(KEY_NAMES), mods: modsSchema.optional() });
const qmkSchema = z.strictObject({ qmk: z.string().min(1) });

/** ショートカットの定義が送る値。ほかのショートカットは参照できない。 */
export const sendSchema = z.union([sendKeySchema, qmkSchema]);

const LAYER_MODES = ["toggle", "to", "default", "one_shot", "tap_toggle"] as const;

const pressOptions = [
  sendKeySchema,
  z.strictObject({ action: nameSchema }),
  /** `mode` を省くと、押している間だけ有効になる。 */
  z.strictObject({ layer: nameSchema, mode: z.enum(LAYER_MODES).optional() }),
  qmkSchema,
] as const;

const pressSchema = z.union(pressOptions);
const holdSchema = z.union([...pressOptions, z.strictObject({ mods: modsSchema })]);

/** 押し方で動作を分けるキー。4 つの欄は Vial の Tap Dance と同じ。 */
const dualSchema = z
  .strictObject({
    tap: pressSchema.optional(),
    hold: holdSchema.optional(),
    double: pressSchema.optional(),
    /** 1 回押してから長押し。 */
    tap_hold: holdSchema.optional(),
    term_ms: z.int().min(0).max(65535).optional(),
  })
  .refine(
    (value) =>
      value.hold !== undefined || value.double !== undefined || value.tap_hold !== undefined,
    // `abort` が無いと、別の形の書き間違いまでこの形の誤りとして報告される。
    { error: "hold、double、tap_hold のどれかが要る", abort: true },
  );

export const keyValueSchema = z.union([
  ...pressOptions,
  z.strictObject({ none: z.literal(true) }),
  z.strictObject({ transparent: z.literal(true) }),
  dualSchema,
]);

export type Send = z.infer<typeof sendSchema>;
export type Press = z.infer<typeof pressSchema>;
export type Hold = z.infer<typeof holdSchema>;
export type DualValue = z.infer<typeof dualSchema>;
export type KeyValue = z.infer<typeof keyValueSchema>;

export const NONE: KeyValue = { none: true };

/** QMK 表記へ変換できない値。 */
export class KeyValueError extends Error {}

/** 変換が引く表。 */
export interface EncodeContext {
  readonly layerIndex: (name: string) => number | undefined;
  readonly action: (name: string) => Send | undefined;
  /**
   * Tap Dance の番号を割り当てる。Tap Dance を持たない機器では省き、そのとき `encodeKey` は
   * 表せる範囲（1 回押しと長押し）だけを返して `lossy` を立てる。
   */
  readonly tapDance?: (entry: VilTapDanceEntry) => number;
}

/** 変換結果。`lossy` は、機器で表せずに落とした動作があることを示す。 */
export interface EncodedKey {
  readonly qmk: string;
  readonly lossy: boolean;
}

export function isDual(value: KeyValue): value is DualValue {
  return "tap" in value || "hold" in value || "double" in value || "tap_hold" in value;
}

/** 値を QMK 表記へ変換する。 */
export function encodeKey(value: KeyValue, context: EncodeContext): EncodedKey {
  if ("none" in value) return { qmk: "KC_NO", lossy: false };
  if ("transparent" in value) return { qmk: "KC_TRNS", lossy: false };
  if (!isDual(value)) return { qmk: encodePress(value, context), lossy: false };

  const simple = encodeTapHold(value, context);
  const needsTapDance =
    value.double !== undefined || value.tap_hold !== undefined || value.term_ms !== undefined;
  if (simple !== undefined && !needsTapDance) return { qmk: simple, lossy: false };
  if (context.tapDance === undefined) {
    const tap = value.tap === undefined ? "KC_NO" : encodePress(value.tap, context);
    return { qmk: simple ?? tap, lossy: true };
  }
  const index = context.tapDance([
    value.tap === undefined ? "KC_NO" : encodePress(value.tap, context),
    value.hold === undefined ? "KC_NO" : encodeHold(value.hold, context),
    value.double === undefined ? "KC_NO" : encodePress(value.double, context),
    value.tap_hold === undefined ? "KC_NO" : encodeHold(value.tap_hold, context),
    value.term_ms ?? DEFAULT_TAP_DANCE_TERM_MS,
  ]);
  return { qmk: `TD(${index})`, lossy: false };
}

/** `LT1(kc)` か `LSFT_T(kc)` で表せる組み合わせだけを変換する。内側は修飾なしのキーに限られる。 */
function encodeTapHold(value: DualValue, context: EncodeContext): string | undefined {
  if (value.tap === undefined || value.hold === undefined) return undefined;
  const tap = encodePress(value.tap, context);
  if (classifyKeycode(tap).kind !== "basic") return undefined;
  if ("layer" in value.hold && value.hold.mode === undefined) {
    return `LT${requireLayer(value.hold.layer, context)}(${tap})`;
  }
  if ("mods" in value.hold && !("key" in value.hold)) {
    return `${wrapperOf(value.hold.mods)}_T(${tap})`;
  }
  return undefined;
}

const LAYER_FUNCTIONS: Readonly<Record<(typeof LAYER_MODES)[number] | "momentary", string>> = {
  momentary: "MO",
  toggle: "TG",
  to: "TO",
  default: "DF",
  one_shot: "OSL",
  tap_toggle: "TT",
};

function encodePress(value: Press, context: EncodeContext): string {
  if ("qmk" in value) return value.qmk;
  if ("key" in value) return encodeSend(value);
  if ("action" in value) {
    const send = context.action(value.action);
    if (send === undefined) {
      throw new KeyValueError(`ショートカット ${value.action} が actions.yaml に無い`);
    }
    return encodeSend(send);
  }
  const layer = requireLayer(value.layer, context);
  return `${LAYER_FUNCTIONS[value.mode ?? "momentary"]}(${layer})`;
}

/** ショートカットが送る値を QMK 表記へ変換する。 */
export function encodeSend(value: Send): string {
  if ("qmk" in value) return value.qmk;
  const keycode = `${KEY_PREFIX}${value.key.toUpperCase()}`;
  return value.mods === undefined ? keycode : `${wrapperOf(value.mods)}(${keycode})`;
}

function encodeHold(value: Hold, context: EncodeContext): string {
  if (!("mods" in value) || "key" in value) return encodePress(value, context);
  const modifiers = sortModifiers(value.mods);
  const last = modifiers.at(-1);
  if (last === undefined) throw new KeyValueError("修飾キーが空");
  const rest = modifiers.slice(0, -1);
  const keycode = MODIFIER_KEYCODES[last];
  return rest.length === 0 ? keycode : `${wrapperOf(rest)}(${keycode})`;
}

function requireLayer(name: string, context: EncodeContext): number {
  const index = context.layerIndex(name);
  if (index === undefined) throw new KeyValueError(`layer ${name} が layers に無い`);
  return index;
}

function wrapperOf(modifiers: readonly ModifierName[]): string {
  const wrapper = WRAPPER_BY_MODIFIERS.get(sortModifiers(modifiers).join("+"));
  if (wrapper === undefined) {
    throw new KeyValueError(`修飾キーの組み合わせが QMK の表記に無い: ${modifiers.join("+")}`);
  }
  return wrapper;
}

export interface DecodeContext {
  readonly layerName: (index: number) => string | undefined;
  readonly tapDance?: (index: number) => VilTapDanceEntry | undefined;
  /** QMK 表記に一致するショートカットの名前。省くと、名前へ置き換えない。 */
  readonly actionName?: (qmk: string) => string | undefined;
}

/**
 * QMK 表記を値へ変換する。
 *
 * 構造で表せない表記は `{ qmk }` で逐語保持するので、どんな表記を渡しても動作は落ちない。
 */
export function decodeKey(qmk: string, context: DecodeContext): KeyValue {
  const lexeme = classifyKeycode(qmk);
  if (lexeme.kind === "none") return NONE;
  if (lexeme.kind === "transparent") return { transparent: true };
  if (lexeme.kind === "tapDance") return decodeTapDance(lexeme.index, context) ?? { qmk };
  if (lexeme.kind === "layerSwitch" && lexeme.action === "layerTap") {
    const layer = context.layerName(lexeme.layer);
    const tap = decodePlainKey(lexeme.inner ?? "");
    return layer === undefined || tap === undefined
      ? { qmk }
      : { tap: named(tap, context), hold: { layer } };
  }
  if (lexeme.kind === "modTap") {
    const mods = MODIFIERS_BY_WRAPPER.get(lexeme.modifier);
    const tap = decodePlainKey(lexeme.inner);
    return mods === undefined || tap === undefined
      ? { qmk }
      : { tap: named(tap, context), hold: { mods: [...mods] } };
  }
  return decodePress(qmk, context);
}

const MODES_BY_ACTION: Readonly<Partial<Record<LayerAction, (typeof LAYER_MODES)[number]>>> = {
  toggle: "toggle",
  to: "to",
  default: "default",
  oneShot: "one_shot",
  tapToggle: "tap_toggle",
};

function decodePress(qmk: string, context: DecodeContext): Press {
  const lexeme = classifyKeycode(qmk);
  if (lexeme.kind === "layerSwitch" && lexeme.inner === undefined) {
    const layer = context.layerName(lexeme.layer);
    if (layer === undefined) return { qmk };
    if (lexeme.action === "momentary") return { layer };
    const mode = MODES_BY_ACTION[lexeme.action];
    return mode === undefined ? { qmk } : { layer, mode };
  }
  return named(decodeSend(qmk), context);
}

/** QMK 表記を、キーと修飾キーへ分ける。分けられなければ逐語保持する。 */
export function decodeSend(qmk: string): Send {
  const lexeme = classifyKeycode(qmk);
  if (lexeme.kind === "modified") {
    const mods = MODIFIERS_BY_WRAPPER.get(lexeme.modifier);
    const inner = decodePlainKey(lexeme.inner);
    if (mods !== undefined && inner !== undefined) return { key: inner.key, mods: [...mods] };
  }
  return decodePlainKey(qmk) ?? { qmk };
}

function decodePlainKey(qmk: string): { key: string } | undefined {
  const canonical = canonicalKeycode(qmk);
  if (!canonical.startsWith(KEY_PREFIX)) return undefined;
  const key = canonical.slice(KEY_PREFIX.length).toLowerCase();
  return KEY_NAME_SET.has(key) ? { key } : undefined;
}

function named(value: Send, context: DecodeContext): Press {
  const action = context.actionName?.(encodeSend(value));
  return action === undefined ? value : { action };
}

function decodeTapDance(index: number, context: DecodeContext): DualValue | undefined {
  const entry = context.tapDance?.(index);
  if (entry === undefined) return undefined;
  const [tap, hold, double, tapHold, term] = entry;
  const slot = (qmk: string): Press | undefined =>
    qmk === "KC_NO" ? undefined : decodePress(qmk, context);
  const value = {
    tap: slot(tap),
    hold: slot(hold),
    double: slot(double),
    tap_hold: slot(tapHold),
  };
  if (value.hold === undefined && value.double === undefined && value.tap_hold === undefined) {
    return undefined;
  }
  return {
    ...(value.tap === undefined ? {} : { tap: value.tap }),
    ...(value.hold === undefined ? {} : { hold: value.hold }),
    ...(value.double === undefined ? {} : { double: value.double }),
    ...(value.tap_hold === undefined ? {} : { tap_hold: value.tap_hold }),
    term_ms: term,
  };
}

/**
 * 値の同一性を表す文字列。ショートカットを展開し、表記の違いを畳んで比べる。
 *
 * 機器に依存しないので、共通の割り当てと機器ごとの違いを分けるときに使う。
 */
export function keyIdentity(value: KeyValue, context: EncodeContext): string {
  let entry: VilTapDanceEntry | undefined;
  const encoded = encodeKey(value, {
    ...context,
    // 番号は機器の都合で決まるので、番号の代わりに中身で比べる。
    tapDance: (requested) => {
      entry = requested;
      return 0;
    },
  });
  return entry === undefined
    ? canonicalKeycode(encoded.qmk)
    : JSON.stringify((entry as VilTapDanceEntry).map(foldAlias));
}

function foldAlias(value: string | number): string | number {
  return typeof value === "string" ? canonicalKeycode(value) : value;
}
