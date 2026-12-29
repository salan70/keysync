/**
 * modifier 括弧（`LSFT(kc)` や `SGUI_T(kc)` の `SGUI`）と、押す modifier の組の対応。
 *
 * 括弧の名前が何を押すかは `KARABINER_MODIFIERS` を正とし、ここでは組から名前を引く向きだけを持つ。
 */

import { KARABINER_MODIFIERS } from "../mac-keymap/key-codes.ts";

/** Apple の表記順（⌃⌥⇧⌘）。 */
export const MODIFIERS = ["control", "option", "shift", "command"] as const;
export type Modifier = (typeof MODIFIERS)[number];

/** 組から引く括弧の名前。Vial が実機から読み戻すときの表記（`wire.ts`）に合わせる。 */
const WRAPPERS = [
  ...["LCTL", "LALT", "LSFT", "LGUI", "LCA", "C_S", "LCG", "LSA", "LAG", "SGUI"],
  ...["MEH", "LCAG", "HYPR", "RCTL", "RALT", "RSFT", "RGUI", "RCG", "RCAG"],
] as const;

/** 単独の modifier のキーと、同じ意味の括弧。 */
const MODIFIER_KEYS: ReadonlyMap<string, string> = new Map([
  ["KC_LCTRL", "LCTL"],
  ["KC_LSHIFT", "LSFT"],
  ["KC_LALT", "LALT"],
  ["KC_LGUI", "LGUI"],
  ["KC_RCTRL", "RCTL"],
  ["KC_RSHIFT", "RSFT"],
  ["KC_RALT", "RALT"],
  ["KC_RGUI", "RGUI"],
]);

/** 括弧の名前が押す modifier。知らない名前は空。左右は区別しない。 */
export function modifiersOf(wrapper: string): readonly Modifier[] {
  const keys = KARABINER_MODIFIERS.get(wrapper) ?? [];
  return MODIFIERS.filter((modifier) => keys.some((key) => key.endsWith(`_${modifier}`)));
}

/**
 * 組を押す括弧の名前。Vial の表記に無い組（⌃⇧⌘ と ⌥⇧⌘）は `undefined`。
 *
 * `like` が右側の括弧なら、右側に同じ組があるときだけ右側を返す。
 */
export function wrapperOf(modifiers: readonly Modifier[], like?: string): string | undefined {
  const matches = WRAPPERS.filter((wrapper) => {
    const held = modifiersOf(wrapper);
    return held.length === modifiers.length && held.every((item) => modifiers.includes(item));
  });
  return isRight(like) ? (matches.find(isRight) ?? matches[0]) : matches[0];
}

/** `modifier` の有無を反転した括弧。空になったら `null`、表せない組なら `undefined`。 */
export function toggleWrapper(
  wrapper: string | undefined,
  modifier: Modifier,
): string | null | undefined {
  const held = wrapper === undefined ? [] : modifiersOf(wrapper);
  const next = held.includes(modifier)
    ? held.filter((item) => item !== modifier)
    : [...held, modifier];
  return next.length === 0 ? null : wrapperOf(next, wrapper);
}

/** 単独の modifier のキー（`KC_LSHIFT` など）を括弧の名前にする。それ以外は `undefined`。 */
export function wrapperOfModifierKey(keycode: string): string | undefined {
  return MODIFIER_KEYS.get(keycode);
}

/** 組を押し続けるだけの keycode。`SGUI` は `LSFT(KC_LGUI)` になる。 */
export function modifierKeycode(wrapper: string): string | undefined {
  const held = modifiersOf(wrapper);
  const last = held.at(-1);
  if (last === undefined) return undefined;
  const lastWrapper = wrapperOf([last], wrapper);
  const key = [...MODIFIER_KEYS].find(([, name]) => name === lastWrapper)?.[0];
  if (key === undefined || held.length === 1) return key;
  const rest = wrapperOf(held.slice(0, -1), wrapper);
  return rest === undefined ? undefined : `${rest}(${key})`;
}

function isRight(wrapper: string | undefined): boolean {
  return (KARABINER_MODIFIERS.get(wrapper ?? "") ?? []).some((key) => key.startsWith("right_"));
}
