import type { ApplyState, WriteOperation } from "../core/apply/plan.ts";
import type { DiffEntry } from "../core/diff/diff.ts";
import { readSlots } from "../core/model/key-slots.ts";
import type { ApplyGateWithEvidence } from "../core/validation/gate.ts";
import type { VilDocument, VilTapDanceEntry } from "../core/vil/types.ts";
import type { RoundTripProgress } from "../device/protocol.ts";
import type { WorkspaceLabels } from "../workspace/labels.ts";
import { abortReasonLabel } from "./apply-gate.ts";
import { describeSlots } from "./board-cells.ts";
import { subjectLabel } from "./place-names.ts";

/** 書き込みを始める前の段階。書き込み以降は Core の `ApplyState` の phase で決まる。 */
export type ApplyStep = "reading" | "backup" | "review";

const CHANGE_LABEL: Readonly<Record<DiffEntry["change"], string>> = {
  added: "追加",
  changed: "変更",
  removed: "削除",
  notationOnly: "表記",
};

/** `buildApplyDialogView` の入力。接続層が hook の値から集める。 */
export interface ApplyDialogInput {
  readonly step: ApplyStep;
  /** 読み込みかバックアップで止まった理由。反映後の読み直しに失敗した理由もここに入る。 */
  readonly failure: string | undefined;
  readonly progress: RoundTripProgress | undefined;
  readonly state: ApplyState | undefined;
  readonly changed: readonly DiffEntry[];
  readonly gate: ApplyGateWithEvidence | undefined;
  readonly labels: WorkspaceLabels;
  readonly acknowledged: readonly string[];
  readonly roundTrips: number;
  readonly roundTripTotal: number;
  /** 実機と目標状態。2 回押しの中身を読むのに使う。 */
  readonly device: Pick<VilDocument, "tapDance"> | undefined;
  readonly desired: Pick<VilDocument, "tapDance" | "layout" | "encoderLayout"> | undefined;
}

export interface ApplyDiffRowView {
  readonly key: string;
  readonly changeLabel: string;
  readonly subject: string;
  readonly beforeText: string;
  readonly beforeRaw: string;
  readonly afterText: string;
  readonly afterRaw: string;
}

export interface ApplyFatalView {
  readonly id: string;
  readonly code: string;
  readonly message: string;
}

export interface ApplyWarningView {
  readonly id: string;
  readonly message: string;
  readonly code: string;
  readonly subject: string;
  readonly acknowledged: boolean;
}

export type ApplyBodyView =
  | {
      readonly kind: "preparing";
      readonly step: "reading" | "backup";
      readonly progress: { readonly count: number; readonly total: number | undefined } | undefined;
      readonly failure: string | undefined;
    }
  | {
      readonly kind: "review";
      readonly rows: readonly ApplyDiffRowView[];
      readonly notationOnlyCount: number;
      readonly warnings: readonly ApplyWarningView[];
      readonly fatal: readonly ApplyFatalView[];
    }
  | {
      readonly kind: "writing";
      readonly verifiedCount: number;
      readonly operationCount: number;
      readonly roundTrips: number;
      readonly roundTripTotal: number;
      /** いま書いて確かめている 1 件。 */
      readonly current: string | undefined;
    }
  | {
      readonly kind: "completed";
      readonly verifiedCount: number;
      readonly failure: string | undefined;
    }
  | { readonly kind: "aborted"; readonly verifiedCount: number; readonly reason: string };

/** 「反映」の dialog が描くものをすべて値にした形。描画は `ApplyDialog` が受け持つ。 */
export interface ApplyDialogView {
  readonly canWrite: boolean;
  readonly changedCount: number;
  readonly body: ApplyBodyView;
}

/**
 * 「反映」の dialog の表示値を作る。段階は Core の `ApplyState` を優先し、書き込み前だけ `step` で決める。
 */
export function buildApplyDialogView(input: ApplyDialogInput): ApplyDialogView {
  const { state, gate, changed } = input;
  return {
    canWrite:
      gate?.allowed === true && state?.phase === "awaitingConfirmation" && input.step === "review",
    changedCount: changed.length,
    body: buildBody(input),
  };
}

function buildBody(input: ApplyDialogInput): ApplyBodyView {
  const { state, gate, changed, labels, step } = input;
  if (state?.phase === "writing") {
    const operation = state.plan.operations[state.verified.length];
    return {
      kind: "writing",
      verifiedCount: state.verified.length,
      operationCount: state.plan.operations.length,
      roundTrips: input.roundTrips,
      roundTripTotal: input.roundTripTotal,
      current: operation === undefined ? undefined : targetLabel(operation),
    };
  }
  if (state?.phase === "aborted") {
    return {
      kind: "aborted",
      verifiedCount: state.verified,
      reason: abortReasonLabel(state.reason),
    };
  }
  if (state?.phase === "completed") {
    return { kind: "completed", verifiedCount: state.verified.length, failure: input.failure };
  }
  if (step !== "review") {
    const { progress } = input;
    return {
      kind: "preparing",
      step,
      progress:
        progress === undefined ? undefined : { count: progress.count, total: progress.total },
      failure: input.failure,
    };
  }
  return {
    kind: "review",
    rows: changed
      .filter((entry) => entry.change !== "notationOnly")
      .map((entry, index) => ({
        key: `${subjectLabel(entry.subject)}-${index}`,
        changeLabel: CHANGE_LABEL[entry.change],
        subject: rowSubject(entry.subject, input.desired),
        beforeText: behaviorText(entry, "before", input.device?.tapDance, labels),
        beforeRaw: entry.before,
        afterText: behaviorText(entry, "after", input.desired?.tapDance, labels),
        afterRaw: entry.after,
      })),
    notationOnlyCount: changed.filter((entry) => entry.change === "notationOnly").length,
    warnings: (gate?.evidence.diagnostics ?? [])
      .filter((diagnostic) => diagnostic.severity === "warning")
      .map((diagnostic) => ({
        id: diagnostic.id,
        message: diagnostic.message,
        code: diagnostic.code,
        subject: subjectLabel(diagnostic.subject),
        acknowledged: input.acknowledged.includes(diagnostic.id),
      })),
    fatal: (gate?.fatal ?? []).map(({ id, code, message }) => ({ id, code, message })),
  };
}

/** 警告 1 件の承認を切り替えた承認済み id の一覧。 */
export function toggleAcknowledged(
  acknowledged: readonly string[],
  id: string,
  checked: boolean,
): readonly string[] {
  return checked ? [...acknowledged, id] : acknowledged.filter((candidate) => candidate !== id);
}

/** 差分の片側を、編集欄と同じ言葉にする。キーと 2 回押し以外は Core の説明を使う。 */
function behaviorText(
  entry: DiffEntry,
  side: "before" | "after",
  tapDances: readonly VilTapDanceEntry[] | undefined,
  labels: WorkspaceLabels,
): string {
  const raw = entry[side];
  const { subject } = entry;
  if ((subject.kind === "key" || subject.kind === "encoder") && raw !== "") {
    return describeSlots(readSlots(raw, tapDances), labels);
  }
  if (subject.kind === "tapDance" && tapDances?.[subject.index] !== undefined) {
    return describeSlots(readSlots(`TD(${subject.index})`, tapDances), labels);
  }
  return side === "before" ? entry.beforeBehavior : entry.afterBehavior;
}

/** 2 回押しの行には、それを使うキーの位置を添える。番号だけではどのキーの変更か分からないためである。 */
function rowSubject(subject: DiffEntry["subject"], desired: ApplyDialogInput["desired"]): string {
  if (subject.kind !== "tapDance" || desired === undefined) return subjectLabel(subject);
  const keycode = `TD(${subject.index})`;
  for (const [layer, rows] of desired.layout.entries())
    for (const [row, cols] of rows.entries()) {
      const col = cols.indexOf(keycode);
      if (col >= 0) return `${subjectLabel({ kind: "key", layer, row, col })}（${keycode}）`;
    }
  return subjectLabel(subject);
}

function targetLabel(operation: WriteOperation): string {
  const { target } = operation;
  return subjectLabel(
    target.kind === "encoder"
      ? { ...target, direction: target.direction === 0 ? "ccw" : "cw" }
      : target,
  );
}
