/** 手元のキーボードで押したキーを keycode にする。押した位置（`code`）で決め、OS の配列には依らない。 */

const CODES: Readonly<Record<string, string>> = {
  Backspace: "KC_BSPACE",
  Delete: "KC_DELETE",
  Minus: "KC_MINUS",
  Equal: "KC_EQUAL",
  BracketLeft: "KC_LBRACKET",
  BracketRight: "KC_RBRACKET",
  Backslash: "KC_BSLASH",
  Semicolon: "KC_SCOLON",
  Quote: "KC_QUOTE",
  Backquote: "KC_GRAVE",
  Comma: "KC_COMMA",
  Period: "KC_DOT",
  Slash: "KC_SLASH",
  Space: "KC_SPACE",
  IntlYen: "KC_INT3",
  IntlRo: "KC_INT1",
};

/**
 * 割り当てに使うキーなら keycode を返す。
 *
 * ブラウザの操作（⌘ などとの同時押し、Tab、Enter、Esc、矢印）には使わない。
 * ⇧ と一緒に押したときは、⇧ を組み合わせた keycode にする。
 */
export function typedKeycode(event: {
  readonly code: string;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
}): string | undefined {
  if (event.metaKey || event.ctrlKey || event.altKey) return undefined;
  const plain = /^(?:Key([A-Z])|Digit(\d)|(F\d{1,2}))$/.exec(event.code);
  const name = plain?.[1] ?? plain?.[2] ?? plain?.[3];
  const keycode = name === undefined ? CODES[event.code] : `KC_${name}`;
  return keycode !== undefined && event.shiftKey ? `LSFT(${keycode})` : keycode;
}
