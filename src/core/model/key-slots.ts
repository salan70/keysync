/**
 * キー 1 個の割り当てを「押す」「長押し」「2 回押す」「押してから長押し」の枠で読み書きする。
 *
 * 状態は raw keycode と Tap Dance の表だけが持つ（ADR 0001）。枠はそこから読む見方で、
 * mod-tap、layer-tap、Tap Dance のどれで保存するかは書くときにここが選ぶ（ADR 0059）。
 */

import { shiftedOf } from "../keycode/shifted.ts";
import {
  modifierKeycode,
  modifiersOf,
  toggleWrapper,
  wrapperOfModifierKey,
  type Modifier,
} from "../keycode/modifiers.ts";
import { classifyKeycode } from "../validation/keycode-vocabulary.ts";
import { collectReferenceUsage } from "../validation/reference-usage.ts";
import type { VilDocument, VilTapDanceEntry } from "../vil/types.ts";
import { setEncoderAssignment, setKeyAssignment } from "./edit.ts";
import { readKeycode } from "./keymap-view.ts";

/** 押し続ける間の動作。 */
export type KeyHold =
  /** modifier の組。`wrapper` は括弧の名前（`SGUI` など）。 */
  | { readonly kind: "modifiers"; readonly wrapper: string }
  | { readonly kind: "layer"; readonly layer: number }
  /** 上の 2 つに当てはまらない Tap Dance の値。 */
  | { readonly kind: "other"; readonly keycode: string };

/** キー 1 個の割り当て。値の無い枠は `undefined`。 */
export interface KeySlots {
  readonly tap: string | undefined;
  readonly hold: KeyHold | undefined;
  readonly doubleTap: string | undefined;
  readonly tapThenHold: string | undefined;
}

export const EMPTY_SLOTS: KeySlots = {
  tap: undefined,
  hold: undefined,
  doubleTap: undefined,
  tapThenHold: undefined,
};

/** 新しい Tap Dance の判定時間（ms）。`settings` に tapping term があればそちらを使う。 */
const DEFAULT_TAP_DANCE_TERM_MS = 200;
const TAPPING_TERM_QSID = "7";

/** keycode を枠に分ける。`TD(n)` は表の中身を枠として読む。 */
export function readSlots(
  keycode: string | undefined,
  tapDances: readonly VilTapDanceEntry[] = [],
): KeySlots {
  if (keycode === undefined) return EMPTY_SLOTS;
  const lexeme = classifyKeycode(keycode);
  if (lexeme.kind === "tapDance") {
    const entry = tapDances[lexeme.index];
    if (entry === undefined) return { ...EMPTY_SLOTS, tap: keycode };
    return {
      tap: assigned(entry[0]),
      hold: readHold(assigned(entry[1])),
      doubleTap: assigned(entry[2]),
      tapThenHold: assigned(entry[3]),
    };
  }
  if (lexeme.kind === "modTap" && modifiersOf(lexeme.modifier).length > 0) {
    return {
      ...EMPTY_SLOTS,
      tap: assigned(lexeme.inner),
      hold: { kind: "modifiers", wrapper: lexeme.modifier },
    };
  }
  if (lexeme.kind === "layerSwitch" && lexeme.action === "layerTap") {
    return {
      ...EMPTY_SLOTS,
      tap: assigned(lexeme.inner),
      hold: { kind: "layer", layer: lexeme.layer },
    };
  }
  const hold = readHold(keycode);
  return hold === undefined || hold.kind === "other"
    ? { ...EMPTY_SLOTS, tap: assigned(keycode) }
    : { ...EMPTY_SLOTS, hold };
}

/** 押し続けるだけの keycode（`MO(n)`、`KC_LSHIFT`、`LSFT(KC_LGUI)`）を読む。 */
function readHold(keycode: string | undefined): KeyHold | undefined {
  if (keycode === undefined) return undefined;
  const lexeme = classifyKeycode(keycode);
  if (lexeme.kind === "layerSwitch" && lexeme.action === "momentary") {
    return { kind: "layer", layer: lexeme.layer };
  }
  const single = wrapperOfModifierKey(keycode);
  if (single !== undefined) return { kind: "modifiers", wrapper: single };
  if (lexeme.kind === "modified") {
    const inner = wrapperOfModifierKey(lexeme.inner);
    const held = modifiersOf(lexeme.modifier);
    const added = inner === undefined ? undefined : modifiersOf(inner)[0];
    if (added !== undefined && held.length > 0 && !held.includes(added)) {
      const wrapper = toggleWrapper(lexeme.modifier, added);
      if (typeof wrapper === "string") return { kind: "modifiers", wrapper };
    }
  }
  return { kind: "other", keycode };
}

/** 枠の「長押し」を、押し続けるだけの keycode にする。 */
export function holdKeycode(hold: KeyHold): string | undefined {
  switch (hold.kind) {
    case "layer":
      return `MO(${hold.layer})`;
    case "modifiers":
      return modifierKeycode(hold.wrapper);
    case "other":
      return hold.keycode;
  }
}

/**
 * 枠を keycode 1 つで表す。Tap Dance が要る組み合わせと、`supports` が拒む表記は `undefined`。
 *
 * mod-tap と layer-tap に入れられるのは単独のキーだけなので、修飾キー付きや透過は包まない。
 */
export function directKeycode(
  slots: KeySlots,
  supports: (keycode: string) => boolean,
): string | undefined {
  const { tap, hold } = slots;
  if (slots.doubleTap !== undefined || slots.tapThenHold !== undefined) return undefined;
  const keycode =
    hold === undefined
      ? (tap ?? "KC_NO")
      : tap === undefined
        ? holdKeycode(hold)
        : classifyKeycode(tap).kind !== "basic"
          ? undefined
          : hold.kind === "layer"
            ? `LT${hold.layer}(${tap})`
            : hold.kind === "modifiers"
              ? `${hold.wrapper}_T(${tap})`
              : undefined;
  return keycode !== undefined && supports(keycode) ? keycode : undefined;
}

/** Cornix の割り当て先。 */
export type CornixPlace =
  | { readonly kind: "key"; readonly layer: number; readonly row: number; readonly col: number }
  | {
      readonly kind: "encoder";
      readonly layer: number;
      readonly index: number;
      readonly direction: "ccw" | "cw";
    };

export type SlotAssignment =
  | { readonly kind: "ok"; readonly document: VilDocument }
  /** 保存できない。`reason` は利用者に見せる文。 */
  | { readonly kind: "refused"; readonly reason: string };

export function readPlace(document: VilDocument, place: CornixPlace): string | undefined {
  return place.kind === "key"
    ? readKeycode(document, place)
    : document.encoderLayout[place.layer]?.[place.index]?.[place.direction === "ccw" ? 0 : 1];
}

export function writePlace(
  document: VilDocument,
  place: CornixPlace,
  keycode: string,
): VilDocument {
  return place.kind === "key"
    ? setKeyAssignment(document, place, keycode)
    : setEncoderAssignment(
        document,
        { layer: place.layer, index: place.index, direction: place.direction === "ccw" ? 0 : 1 },
        keycode,
      );
}

/**
 * 枠を Cornix の目標状態へ書く。keycode 1 つで表せなければ Tap Dance を使う。
 *
 * Tap Dance は、このキーだけが使っている番号ならそのまま書き換え、ほかのキーも使っていれば
 * 空いている番号へ分ける。要らなくなった番号は空に戻し、次に使えるようにする。
 */
export function assignSlots(
  document: VilDocument,
  place: CornixPlace,
  slots: KeySlots,
  supports: (keycode: string) => boolean,
): SlotAssignment {
  const before = readPlace(document, place);
  const lexeme = before === undefined ? undefined : classifyKeycode(before);
  const current = lexeme?.kind === "tapDance" ? lexeme.index : undefined;
  const usage = collectReferenceUsage(document).tapDance;
  const ownsCurrent = current !== undefined && usage.get(current) === 1;

  const direct = directKeycode(slots, supports);
  if (direct !== undefined) {
    const next = writePlace(document, place, direct);
    return { kind: "ok", document: ownsCurrent ? clearTapDance(next, current) : next };
  }

  const values = [slots.tap, holdValue(slots.hold), slots.doubleTap, slots.tapThenHold] as const;
  const refused = values.find((value) => value !== undefined && !supports(value));
  if (refused !== undefined || (slots.hold !== undefined && values[1] === undefined)) {
    return { kind: "refused", reason: "このキーボードでは使えない組み合わせです" };
  }
  const index = ownsCurrent
    ? current
    : document.tapDance.findIndex((entry, number) => !usage.has(number) && isEmpty(entry));
  if (index < 0) {
    return {
      kind: "refused",
      reason: `Tap Dance の ${document.tapDance.length} 個がすべて使用中のため、保存できません`,
    };
  }
  const term =
    (current === undefined ? undefined : document.tapDance[current]?.[4]) ??
    document.settings[TAPPING_TERM_QSID] ??
    DEFAULT_TAP_DANCE_TERM_MS;
  const [tap, hold, doubleTap, tapThenHold] = values.map((value) => value ?? "KC_NO");
  const entry: VilTapDanceEntry = [tap!, hold!, doubleTap!, tapThenHold!, term];
  return {
    kind: "ok",
    document: writePlace(replaceTapDance(document, index, entry), place, `TD(${index})`),
  };
}

/** 枠のキーから外した modifier と、残りの keycode。記号（`LSFT(KC_1)` の「!」）は 1 つのキーとみなす。 */
export function keyModifiers(keycode: string | undefined): readonly Modifier[] {
  if (keycode === undefined) return [];
  const lexeme = classifyKeycode(keycode);
  return lexeme.kind === "modified" ? modifiersOf(lexeme.modifier) : [];
}

/** 枠のキーを選び直す。組み合わせ済みの修飾キーは引き継ぐが、記号の ⇧ は引き継がない。 */
export function pickKey(
  current: string | undefined,
  picked: string,
  supports: (keycode: string) => boolean,
): string {
  const lexeme = current === undefined ? undefined : classifyKeycode(current);
  if (lexeme?.kind !== "modified" || isSymbol(lexeme.modifier, lexeme.inner)) return picked;
  const next = `${lexeme.modifier}(${picked})`;
  return classifyKeycode(picked).kind === "basic" && supports(next) ? next : picked;
}

/** 枠のキーに組み合わせる修飾キーを 1 つ反転する。表せない組なら `undefined`。 */
export function toggleKeyModifier(
  keycode: string,
  modifier: Modifier,
  supports: (keycode: string) => boolean,
): string | undefined {
  const lexeme = classifyKeycode(keycode);
  const inner =
    lexeme.kind === "modified" ? lexeme.inner : lexeme.kind === "basic" ? keycode : undefined;
  if (inner === undefined) return undefined;
  const wrapper = toggleWrapper(lexeme.kind === "modified" ? lexeme.modifier : undefined, modifier);
  if (wrapper === undefined) return undefined;
  const next = wrapper === null ? inner : `${wrapper}(${inner})`;
  return supports(next) ? next : undefined;
}

/** 「長押し」の修飾キーを 1 つ反転する。空になったら `null`、表せない組なら `undefined`。 */
export function toggleHoldModifier(
  hold: KeyHold | undefined,
  modifier: Modifier,
): KeyHold | null | undefined {
  const wrapper = toggleWrapper(hold?.kind === "modifiers" ? hold.wrapper : undefined, modifier);
  return typeof wrapper === "string" ? { kind: "modifiers", wrapper } : wrapper;
}

function isSymbol(wrapper: string, inner: string): boolean {
  const held = modifiersOf(wrapper);
  return held.length === 1 && held[0] === "shift" && shiftedOf(inner) !== undefined;
}

function assigned(keycode: string | undefined): string | undefined {
  return keycode === "KC_NO" ? undefined : keycode;
}

function holdValue(hold: KeyHold | undefined): string | undefined {
  return hold === undefined ? undefined : holdKeycode(hold);
}

function isEmpty(entry: VilTapDanceEntry): boolean {
  return entry.slice(0, 4).every((value) => value === "KC_NO");
}

function clearTapDance(document: VilDocument, index: number): VilDocument {
  const term = document.tapDance[index]?.[4] ?? DEFAULT_TAP_DANCE_TERM_MS;
  return replaceTapDance(document, index, ["KC_NO", "KC_NO", "KC_NO", "KC_NO", term]);
}

function replaceTapDance(
  document: VilDocument,
  index: number,
  entry: VilTapDanceEntry,
): VilDocument {
  return {
    ...document,
    tapDance: document.tapDance.map((current, number) => (number === index ? entry : current)),
  };
}
