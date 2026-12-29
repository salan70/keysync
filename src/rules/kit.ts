/**
 * `rules.ts` が `keysync/rules` として import する型と部品。
 *
 * 隔離した実行環境へこのファイルだけを渡すので、ほかのファイルを import しない（ADR 0062）。
 * ルールは、1 台ぶんの配列を受け取って違反の一覧を返す純粋関数で書く。
 */

export type Device = "cornix" | "mac-ansi" | "mac-jis" | "linux-ansi" | "linux-jis";
export type Hand = "left" | "right";
/** `dial` は、ダイヤルを押すか回すとき。 */
export type Finger = "thumb" | "other" | "dial";
/** `press` は、押し方で動作を分けないキー。 */
export type Gesture = "press" | "tap" | "hold" | "double" | "tap_hold";
/** 左右の違いは区別しない。 */
export type Modifier = "ctrl" | "shift" | "opt" | "cmd";

/** 位置と押し方 1 つぶんの割り当て。 */
export interface Key {
  readonly layer: string;
  readonly position: string;
  /** esc や F キーなど、手が決まらないキーには無い。 */
  readonly hand?: Hand;
  readonly finger: Finger;
  readonly gesture: Gesture;
  /** 送るキー。修飾キーだけ、レイヤーの切り替え、表せない表記では無い。 */
  readonly key?: string;
  readonly mods: readonly Modifier[];
  /** 名前で割り当てたショートカット。 */
  readonly action?: string;
  /** 押すと移るレイヤー。 */
  readonly toLayer?: string;
}

/** 1 台ぶんの配列。 */
export interface Keymap {
  readonly device: Device;
  readonly layers: readonly string[];
  readonly keys: readonly Key[];
  /** 使えるキーの名前。部品が書き間違いを見つけるために使う。 */
  readonly keyNames: readonly string[];
  readonly actions: Readonly<
    Record<string, { readonly key?: string; readonly mods: readonly Modifier[] }>
  >;
}

export interface Violation {
  readonly message: string;
  /** 違反した場所。画面で、そのキーに印が付く。 */
  readonly at?: { readonly layer: string; readonly position: string };
}

export type Check = (keymap: Keymap) => readonly Violation[];

export interface Rule {
  /** 小文字の英数字と `-`。 */
  readonly name: string;
  /** `error` は反映を止める。省くと `warning`。 */
  readonly severity?: "error" | "warning";
  /** 検査する機器。省くと、設定のある機器すべて。 */
  readonly devices?: readonly Device[];
  readonly check: Check;
}

export function defineRules(rules: readonly Rule[]): readonly Rule[] {
  return rules;
}

/** `"enter"` や `"cmd+shift+4"` の形のキーか、`{ action: "名前" }`。 */
export type Target = string | { readonly action: string };

/** a から z。 */
export const letters: readonly string[] = [..."abcdefghijklmnopqrstuvwxyz"];

const MODIFIERS: readonly string[] = ["ctrl", "shift", "opt", "cmd"] satisfies readonly Modifier[];

interface Wanted {
  readonly label: string;
  readonly key: string | undefined;
  readonly mods: readonly string[];
  readonly action: string | undefined;
}

function resolve(keymap: Keymap, target: Target): Wanted {
  if (typeof target !== "string") {
    const action = Object.hasOwn(keymap.actions, target.action)
      ? keymap.actions[target.action]
      : undefined;
    if (action === undefined) {
      throw new Error(`ショートカット ${target.action} が actions.yaml に無い`);
    }
    return { label: target.action, key: action.key, mods: action.mods, action: target.action };
  }
  const parts = target.split("+");
  const key = parts.at(-1) ?? "";
  const mods = parts.slice(0, -1);
  const unknown = mods.find((mod) => !MODIFIERS.includes(mod));
  if (unknown !== undefined) throw new Error(`修飾キー ${unknown} は無い: ${target}`);
  if (!keymap.keyNames.includes(key)) throw new Error(`キー ${key} は無い: ${target}`);
  return { label: target, key, mods, action: undefined };
}

/** その動作を割り当てたキー。名前で割り当てたものと、同じキーを直接書いたものの両方を返す。 */
export function find(keymap: Keymap, target: Target): readonly Key[] {
  const wanted = resolve(keymap, target);
  return keymap.keys.filter(
    (key) =>
      (wanted.action !== undefined && key.action === wanted.action) ||
      (wanted.key !== undefined &&
        key.key === wanted.key &&
        key.mods.length === wanted.mods.length &&
        key.mods.every((mod) => wanted.mods.includes(mod))),
  );
}

function requireLayer(keymap: Keymap, layer: string): void {
  if (!keymap.layers.includes(layer)) throw new Error(`レイヤー ${layer} は無い`);
}

const labelOf = (target: Target): string => (typeof target === "string" ? target : target.action);

/** すべてが、どこかに（`layer` を書けばそのレイヤーに）割り当ててあること。 */
export function assigned(
  targets: readonly Target[],
  { layer }: { readonly layer?: string } = {},
): Check {
  return (keymap) => {
    if (layer !== undefined) requireLayer(keymap, layer);
    return targets.flatMap((target) =>
      find(keymap, target).some((key) => layer === undefined || key.layer === layer)
        ? []
        : [
            {
              message: `${labelOf(target)} が${layer === undefined ? "どこにも" : ` ${layer} に`}無い`,
            },
          ],
    );
  };
}

/** すべてを、同じ 1 つのレイヤーの中で押せること。 */
export function sameLayer(targets: readonly Target[]): Check {
  return (keymap) => {
    const places = targets.map((target) => new Set(find(keymap, target).map((key) => key.layer)));
    if (keymap.layers.some((layer) => places.every((layers) => layers.has(layer)))) return [];
    const where = targets.map(
      (target, index) => `${labelOf(target)}: ${[...(places[index] ?? [])].join("、") || "無し"}`,
    );
    return [{ message: `同じレイヤーにそろっていない（${where.join("、")}）` }];
  };
}

/** 指定した指か手に置かないこと。両方を書けば、両方に当てはまる場所だけを違反にする。 */
export function notOn(
  targets: readonly Target[],
  place: { readonly finger?: Finger; readonly hand?: Hand },
): Check {
  return (keymap) =>
    targets.flatMap((target) =>
      find(keymap, target)
        .filter(
          (key) =>
            (place.finger === undefined || key.finger === place.finger) &&
            (place.hand === undefined || key.hand === place.hand),
        )
        .map((at) => ({ message: `${labelOf(target)} を置かない場所にある`, at })),
    );
}

/** 同じレイヤーにある 2 つを、左右の別の手に置くこと。手が決まらないキーは調べない。 */
export function differentHands(first: Target, second: Target): Check {
  return (keymap) => {
    const others = find(keymap, second);
    return find(keymap, first)
      .filter(
        (key) =>
          key.hand !== undefined &&
          others.some((other) => other.layer === key.layer && other.hand === key.hand),
      )
      .map((at) => ({ message: `${labelOf(first)} と ${labelOf(second)} が同じ手にある`, at }));
  };
}
