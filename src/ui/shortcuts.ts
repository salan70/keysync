/** 名前を付けたショートカット（`actions.yaml`）を、編集欄で選べる形にする。 */

import { encodeSend } from "../core/profile/key-value.ts";
import type { Actions } from "../core/profile/schema.ts";

export interface Shortcut {
  readonly keycode: string;
  readonly label: string;
  /** 受け取るアプリと、何が起きるか。 */
  readonly description: string;
}

/**
 * `actions.yaml` の並び順で返す。
 *
 * 同じキーを送るものは 1 つにまとめる。保存すると区別が無くなり、どちらを選んでも同じ結果になるためである。
 */
export function shortcutsOf(actions: Actions): readonly Shortcut[] {
  const byKeycode = new Map<string, Shortcut>();
  for (const { label, description, app, send } of Object.values(actions.actions)) {
    const keycode = encodeSend(send);
    const text = app === undefined ? description : `${app}: ${description}`;
    const same = byKeycode.get(keycode);
    byKeycode.set(keycode, {
      keycode,
      label: same === undefined ? label : `${same.label} / ${label}`,
      description: same === undefined ? text : `${same.description} / ${text}`,
    });
  }
  return [...byKeycode.values()];
}

/**
 * キーを選び直すときに、修飾キーを引き継ぐ元。
 *
 * ショートカットの修飾キーは名前の付いた 1 つの動作の一部なので、次に選ぶキーへ引き継がない。
 */
export function inheritedFrom(
  current: string | undefined,
  shortcuts: readonly Shortcut[],
): string | undefined {
  return shortcuts.some(({ keycode }) => keycode === current) ? undefined : current;
}
