/**
 * 配列セットのファイルの読み書き。
 *
 * YAML の解釈は標準的なライブラリに、形の検査は `schema.ts` に任せる（ADR 0060）。
 * 書き出しは正規形が 1 つに決まる。並び順を位置の一覧に固定し、割り当て 1 つを 1 行に置く。
 */

import { isMap, parseDocument, Document, type YAMLMap } from "yaml";
import type { z } from "zod";
import { DEVICE_IDS, POSITIONS } from "./positions.ts";
import type { Profile, ProfileKeys } from "./schema.ts";

/** ファイルを読めなかった。`message` は場所と理由を行ごとに並べる。 */
export class ProfileFileError extends Error {}

/** YAML を読み、形を検査して返す。誤りは見つかった分をまとめて報告する。 */
export function parseProfileFile<T>(path: string, text: string, schema: z.ZodType<T>): T {
  const document = parseDocument(text, { uniqueKeys: true, prettyErrors: true });
  const problems = [...document.errors, ...document.warnings];
  if (problems.length > 0) {
    throw new ProfileFileError(
      problems.map((problem) => `${path}: ${problem.message.split("\n")[0]}`).join("\n"),
    );
  }
  let value: unknown;
  try {
    // 参照で値を使い回すと、1 か所の編集がほかへ効く。使わせない。
    value = document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    throw new ProfileFileError(
      `${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new ProfileFileError(
    result.error.issues
      .map((issue) => {
        const { at, message } = describeIssue(issue);
        return `${path}: ${at === "" ? "" : `${at}: `}${message}`;
      })
      .join("\n"),
  );
}

/** `union` の誤りは、書こうとした形に最も近い候補の誤りを選んで示す。 */
function describeIssue(issue: z.core.$ZodIssue): { at: string; message: string } {
  if (issue.code === "invalid_union" && issue.errors.length > 0) {
    const [closest] = [...issue.errors].sort((a, b) => distance(a) - distance(b));
    const first = closest?.find(({ code }) => code === "unrecognized_keys") ?? closest?.[0];
    if (first !== undefined) {
      const inner = describeIssue(first);
      const path = issue.path.join(".");
      return {
        at: [path, inner.at].filter((part) => part !== "").join("."),
        message: inner.message,
      };
    }
  }
  return { at: issue.path.join("."), message: describeMessage(issue) };
}

function distance(issues: readonly z.core.$ZodIssue[]): number {
  return issues.reduce(
    (total, issue) =>
      total + (issue.code === "unrecognized_keys" ? 10 * issue.keys.length : 1 + issue.path.length),
    0,
  );
}

/** 選択肢が数百ある誤り（キー名と位置）は、全部を並べると読めないので短くする。 */
function describeMessage(issue: z.core.$ZodIssue): string {
  if (issue.code === "invalid_value" && issue.values.length > 10) {
    return "使えない名前。一覧は keysync schema profile で確かめる";
  }
  if (issue.code === "invalid_key") return "使えない名前が key にある";
  if (issue.code === "unrecognized_keys") return `知らない項目がある: ${issue.keys.join(", ")}`;
  return issue.message;
}

/** 同じ値を参照（`&a1`）で書かない。読む側は参照を拒む。 */
const WRITE_OPTIONS = { aliasDuplicateObjects: false } as const;

/** 配列セット以外のファイルを書き出す。 */
export function stringifyFile(value: object): string {
  const document = new Document(value, WRITE_OPTIONS);
  if (isMap(document.contents)) flowScalarsOnly(document.contents);
  return document.toString({ lineWidth: 0 });
}

/** 配列（JSON 1 行で読めるもの）だけを 1 行に畳む。 */
function flowScalarsOnly(map: YAMLMap): void {
  for (const { value } of map.items as { value: unknown }[]) {
    if (isMap(value)) flowScalarsOnly(value);
    else if (isSequence(value)) {
      for (const item of value.items) if (isCollection(item)) item.flow = true;
    }
  }
}

function isCollection(node: unknown): node is { flow?: boolean; items: unknown[] } {
  return typeof node === "object" && node !== null && "items" in node;
}

function isSequence(node: unknown): node is { items: unknown[] } {
  return isCollection(node) && !isMap(node);
}

/** 配列セットを正規形で書き出す。空の layer と空の機器は書かない。 */
export function serializeProfile(profile: Profile): string {
  const devices = Object.fromEntries(
    DEVICE_IDS.flatMap((device) => {
      const section = profile.devices[device];
      if (section === undefined) return [];
      const { keys, ...rest } = section;
      const ordered = orderKeys(profile.layers, keys ?? {});
      const next = {
        ...(Object.keys(ordered).length === 0 ? {} : { keys: ordered }),
        ...Object.fromEntries(
          Object.entries(rest).filter(
            ([, value]) =>
              value !== undefined &&
              !(typeof value === "object" && Object.keys(value).length === 0),
          ),
        ),
      };
      return Object.keys(next).length === 0 ? [] : [[device, next]];
    }),
  );
  const document = new Document(
    {
      schema: profile.schema,
      ...(profile.description === undefined ? {} : { description: profile.description }),
      layers: profile.layers,
      keys: orderKeys(profile.layers, profile.keys),
      devices,
    },
    WRITE_OPTIONS,
  );
  setFlow(document, ["layers"]);
  for (const path of [["keys"], ...DEVICE_IDS.map((device) => ["devices", device, "keys"])]) {
    const layers = document.getIn(path);
    if (!isMap(layers)) continue;
    for (const layer of layers.items as { value: unknown }[]) {
      if (!isMap(layer.value)) continue;
      for (const { value } of layer.value.items as { value: unknown }[]) {
        if (isMap(value)) value.flow = true;
      }
    }
  }
  for (const section of ["tap_dance", "combo", "macro", "key_override", "alt_repeat_key"]) {
    const entries = document.getIn(["devices", "cornix", section]);
    if (!isMap(entries)) continue;
    for (const { value } of entries.items as { value: unknown }[]) {
      if (isCollection(value)) value.flow = true;
    }
  }
  return document.toString({ lineWidth: 0 });
}

function setFlow(document: Document, path: readonly string[]): void {
  const node = document.getIn(path);
  if (isCollection(node)) node.flow = true;
}

function orderKeys(layers: readonly string[], keys: ProfileKeys): ProfileKeys {
  return Object.fromEntries(
    layers.flatMap((layer) => {
      const assignments = keys[layer];
      if (assignments === undefined) return [];
      const ordered = POSITIONS.flatMap((position) => {
        const value = assignments[position];
        return value === undefined ? [] : [[position, value] as const];
      });
      return ordered.length === 0 ? [] : [[layer, Object.fromEntries(ordered)]];
    }),
  );
}
