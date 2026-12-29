/** `keysync cornix`。Cornix LP との差分を出し、確認を経て書き込む（ADR 0064）。 */

import { webcrypto } from "node:crypto";
import {
  abortApply,
  confirmApply,
  createApplyPlan,
  createValidatedApplyInput,
  recordVerifyResult,
  type ApplyPlan,
  type ApplyState,
} from "../core/apply/plan.ts";
import { parseDefinition } from "../core/definition/parse.ts";
import type { KeyboardDefinition } from "../core/definition/types.ts";
import { diffDocuments, type KeymapDiff } from "../core/diff/diff.ts";
import { parseKeymapYaml } from "../core/keymap-yaml/parse.ts";
import type { DefinitionBinding } from "../core/keymap-yaml/types.ts";
import type { ApplyGateWithEvidence } from "../core/validation/gate.ts";
import type { Diagnostic } from "../core/validation/types.ts";
import type { VilDocument } from "../core/vil/types.ts";
import { serializeVil } from "../core/vil/serialize.ts";
import { decodeXzInNode, openNodeHid } from "../device/node-hid.ts";
import {
  DeviceIoError,
  readVialDevice,
  snapshotFromDocument,
  VialSession,
  writeAndVerify,
  type DeviceReadResult,
  type HidDeviceLike,
} from "../device/protocol.ts";
import { deviceRules } from "../rules/run.ts";
import { abortReasonLabel, buildApplyGate } from "../ui/apply-gate.ts";
import { subjectLabel } from "../ui/place-names.ts";
import { parseAcknowledgements, serializeAcknowledgements } from "../workspace/acknowledgements.ts";
import {
  backupPath,
  definitionDigest,
  readDefinitionBinding,
  WORKSPACE_LAYOUT,
} from "../workspace/layout.ts";
import { openWorkspace } from "../workspace/open.ts";
import { activeProfileName, type ProfileWorkspace } from "../workspace/profile-files.ts";
import { renderView } from "../workspace/profile-store.ts";
import { CORNIX_LP_V112_SETTINGS } from "../workspace/settings.ts";
import type { WorkspaceFileStore } from "../workspace/types.ts";
import type { ParsedArgs } from "./main.ts";

/**
 * Cornix LP の目標状態。
 *
 * 書き込む前の状態へ戻すときは、`document` を `CornixPlanning.read.document` に、`rules` を空に替えて
 * 計画から組み直す。ルールは配列セットの決まりで、元の状態へ戻すことは妨げない。
 * 戻すための別の経路は持たない（ADR 0008）。
 */
export interface CornixDesired {
  readonly document: VilDocument;
  readonly definition: KeyboardDefinition;
  readonly binding: DefinitionBinding;
  readonly acknowledged: readonly string[];
  /** 利用者のルール（ADR 0062）の診断。 */
  readonly rules: readonly Diagnostic[];
}

/** 実機を読んで組んだ計画。書けない理由があれば `plan` は無い。 */
export interface CornixPlanning {
  readonly read: DeviceReadResult;
  readonly diff: KeymapDiff;
  /** 差分が無ければ `undefined`。 */
  readonly gate: ApplyGateWithEvidence | undefined;
  readonly plan: ApplyPlan | undefined;
}

/** 書き込みの結果。中断したら、確かめられた件数だけが残る（ADR 0005）。 */
export type CornixApplied =
  | { readonly kind: "completed"; readonly verified: number; readonly remaining: number }
  | { readonly kind: "aborted"; readonly verified: number; readonly reason: string };

/** `open` は test が偽の機器を渡すための注入口。 */
export async function cornixCommand(
  root: string,
  args: ParsedArgs,
  open: () => Promise<HidDeviceLike> = openNodeHid,
): Promise<number> {
  const store = openWorkspace(root);
  const [sub, ...rest] = args._;
  if (sub === "acknowledge") return await acknowledge(store, rest);
  if (sub !== "diff" && sub !== "apply") {
    throw new Error("keysync cornix diff|apply|acknowledge が必要");
  }

  const desired = await readCornixDesired(root);
  const profile = (await activeProfileName(store)) ?? null;
  return await withCornixSession(open, async (session) => {
    const planning = await planCornix(session, desired);
    const report = { workspace: root, profile, ...describePlanning(planning, desired) };
    if (sub === "diff" || planning.diff.entries.length === 0) {
      print(report);
      return (planning.gate?.fatal.length ?? 0) > 0 ? 1 : 0;
    }
    const { plan } = planning;
    if (plan === undefined) {
      print({ ...report, next: "error を直すか、warning を確かめて acknowledge してからやり直す" });
      return 1;
    }

    const backup = await saveCornixBackup(store, planning.read.document);
    if (args.confirm === undefined) {
      print({
        ...report,
        backup,
        fingerprint: plan.fingerprint,
        confirm: `keysync cornix apply --confirm ${plan.fingerprint}`,
      });
      return 0;
    }
    if (args.confirm !== plan.fingerprint) {
      throw new Error(
        `fingerprint が一致しない: expected=${plan.fingerprint} actual=${String(args.confirm)}。確認のあとに実機か設定が変わったので、差分を確かめ直す`,
      );
    }
    const applied = await applyCornix(session, plan, args.confirm, desired);
    print({
      ...report,
      backup,
      applied,
      ...(applied.kind === "aborted"
        ? { next: "途中まで書いた。つなぎ直し、keysync cornix apply で差分を取り直す" }
        : {}),
    });
    return applied.kind === "completed" && applied.remaining === 0 ? 0 : 1;
  });
}

/** 機器を開き、読み込みから読み直しまでを 1 つの session に収める（ADR 0004）。 */
export async function withCornixSession<T>(
  open: () => Promise<HidDeviceLike>,
  run: (session: VialSession) => Promise<T>,
): Promise<T> {
  const device = await open();
  const session = new VialSession(device);
  try {
    return await run(session);
  } finally {
    session.close();
    await device.close();
  }
}

/** 実機を全部読み、目標状態との差分と、書けるかどうかを決める。実機には書かない。 */
export async function planCornix(
  session: VialSession,
  desired: CornixDesired,
): Promise<CornixPlanning> {
  const read = await readVialDevice(session, decodeXzInNode);
  const diff = diffFrom(read, desired);
  const gate = buildApplyGate({
    document: desired.document,
    definition: desired.definition,
    binding: desired.binding,
    device: read,
    deviceDefinitionDigest: await definitionDigest(read.definitionText, webcrypto),
    changed: diff.entries,
    acknowledged: desired.acknowledged,
    rules: desired.rules,
  });
  if (gate?.allowed !== true) return { read, diff, gate, plan: undefined };
  // 確認と書き込みは別のプロセスで、そのたびに実機を読み直す。読んだ時刻を含めると
  // 同じ内容でも fingerprint が変わるので、時刻は固定する。
  const snapshot = { ...snapshotFromDocument(read.document, read.definition), readAt: 0 };
  return { read, diff, gate, plan: createApplyPlan(createValidatedApplyInput(gate, snapshot)) };
}

/** 確認された計画を 1 件ずつ書いて読み直し、最後に実機を全部読み直して残った差分を数える。 */
export async function applyCornix(
  session: VialSession,
  plan: ApplyPlan,
  confirmedFingerprint: string,
  desired: CornixDesired,
): Promise<CornixApplied> {
  let state: ApplyState = confirmApply(plan, confirmedFingerprint);
  for (const operation of plan.operations) {
    if (state.phase !== "writing") break;
    try {
      state = recordVerifyResult(
        state,
        await writeAndVerify(session, operation.target, operation.after),
      );
    } catch (error) {
      if (!(error instanceof DeviceIoError)) throw error;
      state = abortApply(state, error.reason === "protocol" ? "protocol-error" : error.reason);
    }
  }
  if (state.phase === "aborted") {
    return { kind: "aborted", verified: state.verified, reason: abortReasonLabel(state.reason) };
  }
  const after = await readVialDevice(session, decodeXzInNode);
  return {
    kind: "completed",
    verified: plan.operations.length,
    remaining: diffFrom(after, desired).changedCount,
  };
}

/**
 * workspace の `keymap.yaml`（配列セットなら、そこから作ったもの）を目標状態として読む。
 *
 * `profile` を渡すと、使っているものの代わりにその配列セットを目標にする。
 */
export async function readCornixDesired(
  root: string,
  profile?: ProfileWorkspace,
): Promise<CornixDesired> {
  const store = openWorkspace(root);
  const text =
    profile === undefined
      ? await store.readText(WORKSPACE_LAYOUT.keymap)
      : renderView(profile, "cornix");
  if (text === undefined) throw new Error(`${WORKSPACE_LAYOUT.keymap} が見つからない`);
  const { document, binding } = parseKeymapYaml(text);
  const definition = parseDefinition(
    await readDefinitionBinding(store, binding.definitionPath, binding.definitionDigest, webcrypto),
  );
  const acknowledged = parseAcknowledgements(
    await store.readText(WORKSPACE_LAYOUT.acknowledgements),
  );
  const rules = await deviceRules(root, "cornix", profile);
  return { document, definition, binding, acknowledged, rules };
}

function diffFrom(read: DeviceReadResult, desired: CornixDesired): KeymapDiff {
  return diffDocuments(read.document, desired.document, desired.definition, {
    settings: { labels: CORNIX_LP_V112_SETTINGS },
  });
}

/** 書き込む前の実機の状態を控える。置き場所と形式は Web UI と同じ。 */
export async function saveCornixBackup(
  store: WorkspaceFileStore,
  document: VilDocument,
): Promise<string> {
  const path = backupPath();
  const text = serializeVil(document);
  await store.writeText(path, text);
  await store.writeText(WORKSPACE_LAYOUT.latestBackup, text);
  return path;
}

/** 確かめた warning の id を、Web UI と同じファイルへ足す。 */
async function acknowledge(store: WorkspaceFileStore, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) throw new Error("keysync cornix acknowledge <id>... が必要");
  const path = WORKSPACE_LAYOUT.acknowledgements;
  const text = serializeAcknowledgements([
    ...parseAcknowledgements(await store.readText(path)),
    ...ids,
  ]);
  await store.writeText(path, text);
  print({ path, acknowledged: JSON.parse(text) });
  return 0;
}

/** 計画の表示。差分と、error と warning の診断を含む。 */
export function describePlanning({ read, diff, gate }: CornixPlanning, desired: CornixDesired) {
  return {
    keyboardUid: read.keyboardUid,
    changed: diff.changedCount,
    notationOnly: diff.notationOnlyCount,
    entries: diff.entries.map(({ subject, ...entry }) => ({
      place: subjectLabel(subject),
      ...entry,
    })),
    diagnostics: (gate?.evidence.diagnostics ?? [])
      .filter(({ severity }) => severity !== "information")
      .map(({ id, severity, subject, message }) => ({
        id,
        severity,
        place: subjectLabel(subject),
        message,
        ...(severity === "warning" ? { acknowledged: desired.acknowledged.includes(id) } : {}),
      })),
  };
}

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}
