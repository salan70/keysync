/**
 * Web UI の workspace の読み込み。Cornix と Mac を独立に畳み、どちらか一方の不調で
 * 他方の編集を止めない。
 */

import { parseDefinition } from "../core/definition/parse.ts";
import { parseKeymapYaml } from "../core/keymap-yaml/parse.ts";
import { parseAcknowledgements } from "../workspace/acknowledgements.ts";
import {
  planBindingMigration,
  planLayoutMigration,
  type BindingMigration,
  type LayoutMigration,
} from "../workspace/bootstrap.ts";
import type { Actions } from "../core/profile/schema.ts";
import { readActions } from "../workspace/profile-files.ts";
import { readDefinitionBinding, WORKSPACE_LAYOUT } from "../workspace/layout.ts";
import { EMPTY_LABELS, parseLabelsYaml, type WorkspaceLabels } from "../workspace/labels.ts";
import type { WorkspaceConflictToken, WorkspaceFileStore } from "../workspace/types.ts";
import { probeMacKeymaps, type MacWorkspaceByLayout } from "./mac-workspace.ts";
import type { EditTarget } from "./types.ts";

/** サーバー経由の store と test fake が共有する面。`root` は表示用の絶対 path。 */
export type UiWorkspaceStore = WorkspaceFileStore & {
  readonly root: string;
};

export type CornixWorkspaceState =
  | {
      readonly kind: "ready";
      readonly document: ReturnType<typeof parseKeymapYaml>["document"];
      readonly binding: ReturnType<typeof parseKeymapYaml>["binding"];
      readonly definition: ReturnType<typeof parseDefinition>;
      readonly token: WorkspaceConflictToken | undefined;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "error"; readonly reason: string }
  | { readonly kind: "legacy-binding"; readonly migration: BindingMigration }
  | { readonly kind: "legacy-layout"; readonly migration: LayoutMigration };

export interface WorkspaceModel {
  readonly store: UiWorkspaceStore;
  readonly cornix: CornixWorkspaceState;
  readonly labels: WorkspaceLabels;
  readonly labelsToken: WorkspaceConflictToken | undefined;
  /** 名前を付けたショートカット。Web UI からは変えない。 */
  readonly actions: Actions;
  readonly acknowledged: readonly string[];
  readonly mac: MacWorkspaceByLayout;
}

export type WorkspaceProbe =
  | { readonly kind: "ready"; readonly model: WorkspaceModel }
  | { readonly kind: "unresolved"; readonly reason: string };

export type WorkspaceIssue =
  | { readonly kind: "missing-keymap"; readonly store: UiWorkspaceStore }
  | {
      readonly kind: "legacy-binding";
      readonly store: UiWorkspaceStore;
      readonly migration: BindingMigration;
    }
  | {
      readonly kind: "legacy-layout";
      readonly store: UiWorkspaceStore;
      readonly migration: LayoutMigration;
    }
  | { readonly kind: "unresolved"; readonly store: UiWorkspaceStore; readonly reason: string };

/**
 * workspace を読めた時点で成立させる。
 *
 * `keymap.yaml` の欠落や parse 失敗は `cornix` に閉じ、Mac の読み込みを止めない。
 */
export async function probeStore(store: UiWorkspaceStore): Promise<WorkspaceProbe> {
  try {
    const labelsText = await store.readText(WORKSPACE_LAYOUT.labels);
    return {
      kind: "ready",
      model: {
        store,
        cornix: await probeCornix(store),
        labels: labelsText === undefined ? EMPTY_LABELS : parseLabelsYaml(labelsText),
        labelsToken: (await store.stat(WORKSPACE_LAYOUT.labels)) ?? undefined,
        actions: await readActions(store),
        acknowledged: parseAcknowledgements(
          await store.readText(WORKSPACE_LAYOUT.acknowledgements),
        ),
        mac: await probeMacKeymaps(store),
      },
    };
  } catch (error) {
    return { kind: "unresolved", reason: message(error) };
  }
}

export async function probeCornix(store: UiWorkspaceStore): Promise<CornixWorkspaceState> {
  let parsed: ReturnType<typeof parseKeymapYaml>;
  try {
    const keymapText = await store.readText(WORKSPACE_LAYOUT.keymap);
    if (keymapText === undefined) return { kind: "missing" };
    parsed = parseKeymapYaml(keymapText);
  } catch (error) {
    return { kind: "error", reason: message(error) };
  }
  try {
    const definitionText = await readDefinitionBinding(
      store,
      parsed.binding.definitionPath,
      parsed.binding.definitionDigest,
      globalThis.crypto,
    );
    return {
      kind: "ready",
      document: parsed.document,
      binding: parsed.binding,
      definition: parseDefinition(definitionText),
      token: (await store.stat(WORKSPACE_LAYOUT.keymap)) ?? undefined,
    };
  } catch (error) {
    // 改名前の `cornix/` を指す binding。両方を読むフォールバックは置かず、明示操作で移す（ADR 0036）。
    const layout = await planLayoutMigration(
      store,
      parsed.document,
      parsed.binding,
      globalThis.crypto,
    ).catch(() => undefined);
    if (layout !== undefined) return { kind: "legacy-layout", migration: layout };
    const migration = await planBindingMigration(
      store,
      parsed.document,
      parsed.binding,
      globalThis.crypto,
    ).catch(() => undefined);
    if (migration !== undefined) return { kind: "legacy-binding", migration };
    return { kind: "error", reason: message(error) };
  }
}

export function cornixIssue(model: WorkspaceModel): WorkspaceIssue | undefined {
  switch (model.cornix.kind) {
    case "ready":
      return undefined;
    case "missing":
      return { kind: "missing-keymap", store: model.store };
    case "legacy-binding":
      return { kind: "legacy-binding", store: model.store, migration: model.cornix.migration };
    case "legacy-layout":
      return { kind: "legacy-layout", store: model.store, migration: model.cornix.migration };
    case "error":
      return { kind: "unresolved", store: model.store, reason: model.cornix.reason };
  }
}

/** Cornix が使えないときは、ある Mac 設定を先に開く。どちらも無ければ Cornix の復旧へ。 */
export function defaultEditTarget(model: WorkspaceModel): EditTarget {
  if (model.cornix.kind === "ready") return { kind: "cornix" };
  if (model.mac.ansi.kind === "ready") return { kind: "mac", layout: "ansi" };
  if (model.mac.jis.kind === "ready") return { kind: "mac", layout: "jis" };
  return { kind: "cornix" };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
