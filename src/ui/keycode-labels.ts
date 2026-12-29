import { describeKeycode } from "../core/diff/describe.ts";
import { canonicalKeycode, classifyKeycode } from "../core/validation/keycode-vocabulary.ts";
import type { createKeycodeTable } from "../core/keycode/table.ts";
import { KARABINER_MODIFIERS } from "../core/mac-keymap/key-codes.ts";
import { shiftedOf } from "../core/keycode/shifted.ts";
import { keycodeLabel, layerLabel, type WorkspaceLabels } from "../workspace/labels.ts";

export interface KeycodeDisplay {
  readonly primary: string;
  readonly role?: string;
  /** 表示名が設定されている場合の表示名とraw式。 */
  readonly name?: string;
  readonly raw?: string;
}

/** keycap向けの表示option。`compact`はkeycapに収まる長さへ切り詰める。 */
export interface DisplayOptions {
  readonly compact?: boolean;
}

/** keycapに出すlayer名の上限。超えた分は`…`へ畳む。 */
const COMPACT_LABEL_LENGTH = 7;
const PURE_SHIFT_MODIFIERS = new Set(["LSFT", "RSFT"]);

export function keycodeDisplay(
  keycode: string,
  labels: WorkspaceLabels,
  table?: ReturnType<typeof createKeycodeTable>,
  options: DisplayOptions = {},
): KeycodeDisplay {
  const name = keycodeLabel(labels, keycode);
  if (name !== undefined) {
    return { primary: options.compact === true ? shorten(name) : name, name, raw: keycode };
  }
  const lexeme = classifyKeycode(keycode);
  const layerName = (layer: number): string =>
    options.compact === true ? shorten(layerLabel(labels, layer)) : layerLabel(labels, layer);
  switch (lexeme.kind) {
    case "none":
      return options.compact === true ? { primary: "—" } : { primary: "—", role: "No action" };
    case "transparent":
      return options.compact === true ? { primary: "↓" } : { primary: "↓", role: "Transparent" };
    case "basic":
      return { primary: basicLabel(lexeme.name) };
    case "modified":
      if (PURE_SHIFT_MODIFIERS.has(lexeme.modifier)) {
        return { primary: shiftedResultLabel(lexeme.inner, labels, table, options) };
      }
      return {
        primary: keycodeDisplay(lexeme.inner, labels, table, options).primary,
        role: modifierSymbol(lexeme.modifier),
      };
    case "modTap":
      return {
        primary: keycodeDisplay(lexeme.inner, labels, table, options).primary,
        role: modifierSymbol(lexeme.modifier),
      };
    case "oneShotMod":
      return { primary: modifierSymbol(lexeme.modifier), role: "次の 1 打" };
    case "layerSwitch": {
      const primary =
        lexeme.inner === undefined
          ? layerName(lexeme.layer)
          : keycodeDisplay(lexeme.inner, labels, table, options).primary;
      if (lexeme.inner === undefined && lexeme.action === "momentary") return { primary };
      return {
        primary,
        role:
          lexeme.inner === undefined ? layerActionLabel(lexeme.action) : layerName(lexeme.layer),
      };
    }
    case "tapDance":
      return { primary: `TD ${lexeme.index}`, role: "Tap Dance" };
    case "macro":
      return { primary: `M ${lexeme.index}`, role: "Macro" };
    case "custom": {
      if (table === undefined) return { primary: keycode };
      const resolved = table.resolve(keycode);
      return resolved.kind === "custom"
        ? { primary: shortLabel(resolved.shortName) }
        : { primary: keycode };
    }
    case "numeric":
      return { primary: keycode, role: "Numeric" };
    case "unknown":
      return { primary: keycode, role: "Unknown" };
  }
}

/** keycapへ出す短い表記。keycodeの綴りではなく、刻印に近い表記を優先する。 */
const SHORT_LABELS: Readonly<Record<string, string>> = {
  BSPACE: "⌫",
  DELETE: "Del",
  ENTER: "⏎",
  ESCAPE: "Esc",
  ESC: "Esc",
  GESC: "Esc",
  SPACE: "Space",
  TAB: "⇥",
  CAPSLOCK: "⇪",
  LCTRL: "⌃",
  LSHIFT: "⇧",
  LALT: "⌥",
  LGUI: "⌘",
  RCTRL: "⌃",
  RSHIFT: "⇧",
  RALT: "⌥",
  RGUI: "⌘",
  MUTE: "消音",
  PSCREEN: "Print\nScreen",
  SCROLLLOCK: "Scroll\nLock",
  PAUSE: "Pause",
  NUMLOCK: "Num\nLock",
  INSERT: "Insert",
  APPLICATION: "Menu",
  MINUS: "-",
  EQUAL: "=",
  LBRACKET: "[",
  RBRACKET: "]",
  BSLASH: "\\",
  SCOLON: ";",
  QUOTE: "'",
  GRAVE: "`",
  COMMA: ",",
  DOT: ".",
  SLASH: "/",
  LEFT: "←",
  RIGHT: "→",
  UP: "↑",
  DOWN: "↓",
  HOME: "Home",
  END: "End",
  PGUP: "Page\nUp",
  PGDOWN: "Page\nDown",
  KP_0: "0",
  KP_1: "1",
  KP_2: "2",
  KP_3: "3",
  KP_4: "4",
  KP_5: "5",
  KP_6: "6",
  KP_7: "7",
  KP_8: "8",
  KP_9: "9",
  KP_SLASH: "/",
  KP_ASTERISK: "*",
  KP_MINUS: "-",
  KP_PLUS: "+",
  KP_DOT: ".",
  KP_COMMA: ",",
  KP_EQUAL: "=",
  KP_ENTER: "Num\nEnter",
  TILD: "~",
  EXLM: "!",
  AT: "@",
  HASH: "#",
  DLR: "$",
  PERC: "%",
  CIRC: "^",
  AMPR: "&",
  ASTR: "*",
  LPRN: "(",
  RPRN: ")",
  UNDS: "_",
  PLUS: "+",
  LCBR: "{",
  RCBR: "}",
  PIPE: "|",
  COLN: ":",
  DQUO: '"',
  LT: "<",
  GT: ">",
  QUES: "?",
  LANG1: "かな",
  LANG2: "英数",
  INT1: "_",
  INT2: "カナ",
  INT3: "¥",
  INT4: "変換",
  INT5: "無変換",
  NONUS_HASH: "#",
  NONUS_BSLASH: "\\",
  VOLD: "音量−",
  VOLU: "音量＋",
  MPRV: "前の曲",
  MPLY: "再生",
  MNXT: "次の曲",
  MSTP: "停止",
  MRWD: "巻戻し",
  MFFD: "早送り",
  EJCT: "取出し",
  MSEL: "Media\nSelect",
  BRID: "輝度−",
  BRIU: "輝度＋",
  MISSION_CONTROL: "Mission\nControl",
  LAUNCHPAD: "Launch\npad",
  ASSISTANT: "Assist",
  PWR: "電源",
  SLEP: "スリープ",
  WAKE: "復帰",
  CALC: "電卓",
  MAIL: "メール",
  MYCM: "PC",
  WSCH: "検索",
  WHOM: "ホーム",
  WBAK: "戻る",
  WFWD: "進む",
  WSTP: "中止",
  WREF: "再読込",
  WFAV: "お気に入り",
  MS_UP: "マウス↑",
  MS_DOWN: "マウス↓",
  MS_LEFT: "マウス←",
  MS_RIGHT: "マウス→",
  BTN1: "左クリック",
  BTN2: "右クリック",
  BTN3: "中クリック",
  BTN4: "ボタン4",
  BTN5: "ボタン5",
  WH_U: "スクロール↑",
  WH_D: "スクロール↓",
  WH_L: "スクロール←",
  WH_R: "スクロール→",
  ACL0: "速さ1",
  ACL1: "速さ2",
  ACL2: "速さ3",
  CAPS_WORD: "Caps\nWord",
  LEAD: "Leader",
  LOCK: "Lock",
  REPEAT: "Repeat",
  ALT_REPEAT: "Alt\nRepeat",
  LSPO: "⇧ (",
  RSPC: "⇧ )",
  LCPO: "⌃ (",
  RCPC: "⌃ )",
  LAPO: "⌥ (",
  RAPC: "⌥ )",
  SFTENT: "⇧ ⏎",
};

export function basicLabel(keycode: string): string {
  const canonical = keycode.startsWith("KC_") ? keycode : `KC_${keycode}`;
  const name = canonical.replace(/^KC_/, "");
  const explicit = SHORT_LABELS[name];
  if (explicit !== undefined) return explicit;
  return shortLabel(name);
}

function shiftedResultLabel(
  inner: string,
  labels: WorkspaceLabels,
  table: ReturnType<typeof createKeycodeTable> | undefined,
  options: DisplayOptions,
): string {
  const shifted = shiftedOf(canonicalKeycode(inner));
  return shifted === undefined
    ? keycodeDisplay(inner, labels, table, options).primary
    : shortLabel(shifted);
}

/** `KC_`を外した名前、またはcustom keycodeのshort nameを短い表記へ寄せる。 */
export function shortLabel(name: string): string {
  const normalized = name.replace(/^KC_/, "");
  return SHORT_LABELS[normalized] ?? normalized;
}

function shorten(label: string): string {
  return label.length <= COMPACT_LABEL_LENGTH ? label : `${label.slice(0, COMPACT_LABEL_LENGTH)}…`;
}

/** Apple の表記順（⌃⌥⇧⌘）。左右は区別しない。 */
const MODIFIER_SYMBOLS = [
  ["control", "⌃"],
  ["option", "⌥"],
  ["shift", "⇧"],
  ["command", "⌘"],
] as const;

/** modifier 括弧の名前を記号にする。`SGUI` のような複合は、含む modifier をすべて並べる。 */
export function modifierSymbol(modifier: string): string {
  const keys = KARABINER_MODIFIERS.get(modifier);
  if (keys === undefined) return modifier;
  return MODIFIER_SYMBOLS.filter(([name]) => keys.some((key) => key.endsWith(`_${name}`)))
    .map(([, symbol]) => symbol)
    .join("");
}

/** `keyText` の結果。keycap の主の文字と、添える短い語。 */
export interface KeyText {
  readonly main: string;
  readonly sub?: string;
}

/** キー 1 つ分の keycode を 1 行の文字にする。組み合わせの修飾キーは「⌘C」のように前へ付ける。 */
export function keyText(
  keycode: string,
  labels: WorkspaceLabels,
  table?: ReturnType<typeof createKeycodeTable>,
): KeyText {
  const display = keycodeDisplay(keycode, labels, table, { compact: true });
  const main = display.primary.replace(/\n/g, " ");
  if (display.role === undefined) {
    const lexeme = classifyKeycode(keycode);
    const shiftedLetter =
      display.name === undefined &&
      lexeme.kind === "modified" &&
      PURE_SHIFT_MODIFIERS.has(lexeme.modifier) &&
      shiftedOf(canonicalKeycode(lexeme.inner)) === undefined;
    return { main: shiftedLetter ? `⇧${main}` : main };
  }
  return classifyKeycode(keycode).kind === "modified"
    ? { main: `${display.role}${main}` }
    : { main, sub: display.role };
}

export function layerActionLabel(action: string): string {
  switch (action) {
    case "momentary":
    case "layerTap":
    case "layerMod":
      return "hold";
    case "toggle":
      return "切替";
    case "to":
      return "移る";
    case "tapToggle":
      return "押す・固定";
    case "default":
      return "既定";
    case "oneShot":
      return "次の 1 打";
    default:
      return action;
  }
}
