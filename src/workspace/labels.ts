/** `keysync/labels.yaml` の表示用 metadata。Apply の入力には含めない。 */

import { encodeSend } from "../core/profile/key-value.ts";
import type { Actions } from "../core/profile/schema.ts";

export interface WorkspaceLabels {
  readonly layers: ReadonlyMap<number, string>;
  /** raw keycode 式から表示名への完全一致 alias。 */
  readonly keycodes: ReadonlyMap<string, string>;
}

/** `labels.yaml` の schema 識別子。書き出すのはこれだけ。 */
const LABELS_SCHEMA = "keysync/labels@2";

/**
 * 読み込みだけ受け付ける schema 識別子。`labels@1` は layer 名だけの形式で、改名前（ADR 0035）の
 * 識別子は ADR 0036 により読み込みだけ受け付ける。
 */
const READABLE_LABELS_SCHEMAS: ReadonlySet<string> = new Set([
  LABELS_SCHEMA,
  "cornix-bonsai/labels@1",
  "cornix-bonsai/labels@2",
]);

export const EMPTY_LABELS: WorkspaceLabels = { layers: new Map(), keycodes: new Map() };

export function parseLabelsYaml(text: string): WorkspaceLabels {
  const layers = new Map<number, string>();
  const keycodes = new Map<string, string>();
  let section: "layers" | "keycodes" | undefined;
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line === "layers:" || line === "keycodes:") {
      section = line.slice(0, -1) as "layers" | "keycodes";
      continue;
    }
    if (line.startsWith("schema:")) {
      const schema = line.slice("schema:".length).trim();
      if (!READABLE_LABELS_SCHEMAS.has(schema)) {
        throw new Error(`labels.yaml のschemaが未対応: ${schema}`);
      }
      continue;
    }
    if (section === undefined) {
      throw new Error(`labels.yaml ${index + 1} 行目を解釈できない: ${rawLine}`);
    }
    if (section === "layers") {
      const match = /^([0-9]+):(?:\s+)(.*)$/.exec(line);
      if (match === null)
        throw new Error(`labels.yaml ${index + 1} 行目を解釈できない: ${rawLine}`);
      const layer = Number(match[1]);
      const value = match[2]?.trim();
      if (value === undefined || value === "") throw new Error(`layer ${layer} の名前が空`);
      const name = unquote(value).trim();
      if (name === "") throw new Error(`layer ${layer} の名前が空`);
      layers.set(layer, name);
      continue;
    }
    const match = /^("(?:\\.|[^"\\])*"):(?:\s+)(.*)$/.exec(line);
    if (match === null) throw new Error(`labels.yaml ${index + 1} 行目を解釈できない: ${rawLine}`);
    const rawKeycode = match[1];
    if (rawKeycode === undefined)
      throw new Error(`labels.yaml ${index + 1} 行目を解釈できない: ${rawLine}`);
    const keycode = unquote(rawKeycode);
    if (keycode.trim() === "") throw new Error("keycodeの表示名に空のkeycodeは使えない");
    const value = match[2]?.trim();
    if (value === undefined || value === "") throw new Error(`keycode ${keycode} の名前が空`);
    const name = unquote(value).trim();
    if (name === "") throw new Error(`keycode ${keycode} の名前が空`);
    keycodes.set(keycode, name);
  }
  return { layers, keycodes };
}

export function serializeLabelsYaml(labels: WorkspaceLabels): string {
  const lines = [`schema: ${LABELS_SCHEMA}`, "layers:"];
  for (const [layer, name] of [...labels.layers.entries()].sort(([a], [b]) => a - b)) {
    lines.push(`  ${layer}: ${quote(name)}`);
  }
  lines.push("keycodes:");
  for (const [keycode, name] of [...labels.keycodes.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    lines.push(`  ${quote(keycode)}: ${quote(name)}`);
  }
  return `${lines.join("\n")}\n`;
}

export function layerLabel(labels: WorkspaceLabels, layer: number): string {
  return labels.layers.get(layer) ?? `layer ${layer}`;
}

/** layer名を更新する。空文字は名前を削除し、未指定時の`layer N`表示へ戻す。 */
export function updateLayerLabel(
  labels: WorkspaceLabels,
  layer: number,
  value: string,
): WorkspaceLabels {
  const layers = new Map(labels.layers);
  const name = value.trim();
  if (name === "") layers.delete(layer);
  else layers.set(layer, name);
  return { ...labels, layers };
}

/**
 * raw keycode式の完全一致表示名。名前が無ければundefinedを返す。
 */
export function keycodeLabel(labels: WorkspaceLabels, keycode: string): string | undefined {
  return labels.keycodes.get(keycode);
}

/** ショートカットの名前を表示名に重ねる。同じ keycode では、`labels.yaml` の名前より優先する。 */
export function withActionLabels(labels: WorkspaceLabels, actions: Actions): WorkspaceLabels {
  const shortcuts = Object.values(actions.actions).map((action): [string, string] => [
    encodeSend(action.send),
    action.label,
  ]);
  return { ...labels, keycodes: new Map([...labels.keycodes, ...shortcuts]) };
}

function quote(value: string): string {
  return JSON.stringify(value);
}

function unquote(value: string): string {
  if (value.startsWith('"')) {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "string") throw new Error(`labels.yaml の値が文字列ではない: ${value}`);
    return parsed;
  }
  return value;
}
