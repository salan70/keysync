import type { Shortcut } from "./shortcuts.ts";

/** 編集欄に並べる 1 個の keycode。表示名は `keyText` に委譲する。 */
export interface PickerKey {
  readonly keycode: string;
  /** 行の中での幅。省略時は 1u。 */
  readonly u?: number;
  /** 名前で選ぶショートカット。無ければ単独のキー。 */
  readonly shortcut?: Shortcut;
}

/** keycode を置かない空き。 */
export interface Spacer {
  readonly kind: "spacer";
  readonly u: number;
}

export type PickerEntry = PickerKey | Spacer;

export interface PickerRow {
  /** 行の見出し。並びで意味が分かる行には付けない。 */
  readonly label?: string;
  readonly entries: readonly PickerEntry[];
}

/** 編集欄で切り替えるキーの種類。 */
export interface KeySet {
  readonly id: string;
  readonly label: string;
  readonly rows: readonly PickerRow[];
}

/** 種類ごとの行数の上限。編集欄の高さを固定し、種類を替えても盤面を動かさないため。 */
export const KEY_SET_MAX_ROWS = 5;

const key = (keycode: string, u = 1): PickerKey => (u === 1 ? { keycode } : { keycode, u });
const spacer = (u: number): Spacer => ({ kind: "spacer", u });
const keys = (...names: readonly string[]): readonly PickerKey[] =>
  names.map((name) => key(`KC_${name}`));
const range = (prefix: string, from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, offset) => `${prefix}${from + offset}`);

/** 手元のキーボードと同じ並び。修飾キーは「長押し」と組み合わせのボタンが受け持つので置かない。 */
const LETTER_ROWS: readonly PickerRow[] = [
  {
    entries: [
      ...keys("ESCAPE", ...range("", 1, 9), "0", "MINUS", "EQUAL", "INT3"),
      key("KC_BSPACE", 2),
    ],
  },
  {
    entries: [
      key("KC_TAB", 1.75),
      ...keys(..."QWERTYUIOP", "LBRACKET", "RBRACKET"),
      key("KC_ENTER", 2.25),
    ],
  },
  {
    entries: [
      key("KC_CAPSLOCK", 1.75),
      ...keys(..."ASDFGHJKL", "SCOLON", "QUOTE", "NONUS_HASH"),
      spacer(2.25),
    ],
  },
  {
    entries: [
      spacer(2.25),
      ...keys("NONUS_BSLASH", ..."ZXCVBNM", "COMMA", "DOT", "SLASH", "INT1"),
      spacer(1.75),
    ],
  },
  {
    entries: [
      spacer(2.25),
      key("KC_INT5", 1.25),
      key("KC_LANG2", 1.25),
      key("KC_SPACE", 4),
      key("KC_LANG1", 1.25),
      key("KC_INT4", 1.25),
      key("KC_INT2", 1.25),
      ...keys("GRAVE", "BSLASH"),
      spacer(1.5),
    ],
  },
];

const SYMBOL_ROWS: readonly PickerRow[] = [
  {
    entries: keys(
      ...["EXLM", "AT", "HASH", "DLR", "PERC", "CIRC", "AMPR", "ASTR", "LPRN", "RPRN", "UNDS"],
    ),
  },
  {
    entries: keys(
      ...["PLUS", "LCBR", "RCBR", "LT", "GT", "COLN", "PIPE", "QUES", "DQUO", "TILD", "GRAVE"],
    ),
  },
  { label: "テンキー", entries: keys(...range("KP_", 1, 9), "KP_0") },
  {
    label: "",
    entries: keys(
      ...["KP_PLUS", "KP_MINUS", "KP_ASTERISK", "KP_SLASH", "KP_DOT", "KP_COMMA", "KP_EQUAL"],
      ...["KP_ENTER", "NUMLOCK"],
    ),
  },
];

const FUNCTION_ROWS: readonly PickerRow[] = [
  { entries: keys(...range("F", 1, 12)) },
  { entries: keys(...range("F", 13, 24)) },
  {
    entries: keys(
      ...["LEFT", "DOWN", "UP", "RIGHT", "HOME", "END", "PGUP", "PGDOWN", "INSERT", "DELETE"],
    ),
  },
  { entries: keys("LANG2", "LANG1", "PSCREEN", "SCROLLLOCK", "PAUSE", "APPLICATION") },
];

const MEDIA_ROWS: readonly PickerRow[] = [
  {
    label: "音・画面",
    entries: keys(
      ...["MUTE", "VOLD", "VOLU", "BRID", "BRIU", "MISSION_CONTROL", "LAUNCHPAD", "ASSISTANT"],
    ),
  },
  {
    label: "再生",
    entries: keys("MPRV", "MPLY", "MNXT", "MSTP", "MRWD", "MFFD", "EJCT", "MSEL"),
  },
  {
    label: "アプリ・電源",
    entries: keys("CALC", "MAIL", "MYCM", "PWR", "SLEP", "WAKE"),
  },
  { label: "ブラウザ", entries: keys("WSCH", "WHOM", "WBAK", "WFWD", "WSTP", "WREF", "WFAV") },
];

const MOUSE_ROWS: readonly PickerRow[] = [
  { label: "クリック", entries: keys(...range("BTN", 1, 5)) },
  { label: "移動", entries: keys("MS_LEFT", "MS_DOWN", "MS_UP", "MS_RIGHT") },
  { label: "スクロール", entries: keys("WH_L", "WH_D", "WH_U", "WH_R") },
  { label: "速さ", entries: keys(...range("ACL", 0, 2)) },
];

/** 「長押しでレイヤー」以外の layer 操作。押している間の `MO` は「長押し」が受け持つ。 */
const LAYER_WRAPPERS = [
  ["OSL", "次の 1 打だけ"],
  ["TG", "オン・オフ"],
  ["TO", "移ったまま"],
  ["TT", "押す間・連打で固定"],
  ["DF", "起点にする"],
] as const;

/**
 * 特殊なキー。`RESET` / `QK_BOOT` / `EE_CLR` / `DEBUG` は置かない。
 * 押すだけで bootloader 移行や EEPROM 消去が起きるため、選ぶなら詳細の raw keycode で明示させる（ADR 0041）。
 */
const SPECIAL_ROWS: readonly PickerRow[] = [
  { label: "右の修飾キー", entries: keys("RCTRL", "RALT", "RSHIFT", "RGUI") },
  {
    label: "機能",
    entries: [
      ...keys("GESC", "LEAD", "LOCK", "REPEAT", "ALT_REPEAT"),
      key("CAPS_WORD"),
      ...keys("SFTENT"),
    ],
  },
  { label: "括弧つき修飾", entries: keys("LSPO", "RSPC", "LCPO", "RCPC", "LAPO", "RAPC") },
  { label: "言語・国際", entries: keys(...range("LANG", 3, 9), ...range("INT", 6, 9)) },
];

/** ショートカットを 1 行に並べる数。行数の上限を超えるときだけ増やす。 */
const SHORTCUTS_PER_ROW = 4;

/** 名前の長さで幅が変わらないよう、最後の行も空きで埋めてそろえる。 */
function shortcutRows(shortcuts: readonly Shortcut[]): readonly PickerRow[] {
  const perRow = Math.max(SHORTCUTS_PER_ROW, Math.ceil(shortcuts.length / KEY_SET_MAX_ROWS));
  return Array.from({ length: Math.ceil(shortcuts.length / perRow) }, (_, index) => {
    const row = shortcuts.slice(index * perRow, (index + 1) * perRow);
    return {
      entries: [
        ...row.map((shortcut) => ({ keycode: shortcut.keycode, shortcut })),
        ...Array.from({ length: perRow - row.length }, () => spacer(1)),
      ],
    };
  });
}

/**
 * 編集欄に出すキーの種類。`supports` が拒む keycode は出さず、何も残らない行と種類も出さない。
 *
 * 物理配列の行では、消したキーの場所を空けて並びを保つ。
 */
export function keySets(
  layers: readonly number[],
  supports: (keycode: string) => boolean,
  shortcuts: readonly Shortcut[] = [],
): readonly KeySet[] {
  const all: readonly KeySet[] = [
    { id: "letters", label: "文字", rows: LETTER_ROWS },
    {
      id: "shortcuts",
      label: "ショートカット",
      rows: shortcutRows(shortcuts.filter(({ keycode }) => supports(keycode))),
    },
    { id: "symbols", label: "記号・数字", rows: SYMBOL_ROWS },
    { id: "functions", label: "F キー・移動", rows: FUNCTION_ROWS },
    { id: "media", label: "メディア", rows: MEDIA_ROWS },
    { id: "mouse", label: "マウス", rows: MOUSE_ROWS },
    {
      id: "layers",
      label: "レイヤー",
      rows: LAYER_WRAPPERS.map(([wrapper, label]) => ({
        label,
        entries: layers.map((layer) => key(`${wrapper}(${layer})`)),
      })),
    },
    { id: "special", label: "特殊", rows: SPECIAL_ROWS },
  ];
  return all.flatMap((set) => {
    const rows = set.rows
      .map((row) => ({
        ...row,
        entries: row.entries.flatMap((entry): PickerEntry[] => {
          if (!("keycode" in entry) || supports(entry.keycode)) return [entry];
          return set.id === "letters" ? [spacer(entry.u ?? 1)] : [];
        }),
      }))
      .filter((row) => row.entries.some((entry) => "keycode" in entry));
    return rows.length === 0 ? [] : [{ ...set, rows }];
  });
}
