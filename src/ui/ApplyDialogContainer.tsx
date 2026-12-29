import type { DiffEntry } from "../core/diff/diff.ts";
import type { ApplyGateWithEvidence } from "../core/validation/gate.ts";
import type { VilDocument } from "../core/vil/types.ts";
import type { RoundTripProgress } from "../device/protocol.ts";
import type { WorkspaceLabels } from "../workspace/labels.ts";
import { applyRoundTripTotal } from "./apply-gate.ts";
import { buildApplyDialogView, toggleAcknowledged } from "./apply-dialog-view.ts";
import { ApplyDialog } from "./components/ApplyDialog.tsx";
import type { useApply } from "./state/use-apply.ts";

/**
 * 「反映」の dialog の接続層。`useApply` の状態と `App` が集めた値を表示値へ写し、純粋な `ApplyDialog` へ渡す。
 */
export function ApplyDialogContainer({
  apply,
  progress,
  changed,
  gate,
  labels,
  acknowledged,
  device,
  desired,
  onAcknowledge,
  onRetry,
  onWrite,
}: {
  readonly apply: ReturnType<typeof useApply>;
  readonly progress: RoundTripProgress | undefined;
  readonly changed: readonly DiffEntry[];
  readonly gate: ApplyGateWithEvidence | undefined;
  readonly labels: WorkspaceLabels;
  readonly acknowledged: readonly string[];
  readonly device: VilDocument | undefined;
  readonly desired: VilDocument | undefined;
  readonly onAcknowledge: (ids: readonly string[]) => void;
  readonly onRetry: () => void;
  readonly onWrite: () => void;
}): React.JSX.Element {
  const view = buildApplyDialogView({
    step: apply.step,
    failure: apply.failure,
    progress,
    state: apply.state,
    changed,
    gate,
    labels,
    acknowledged,
    roundTrips: apply.roundTrips,
    roundTripTotal: applyRoundTripTotal(apply.state),
    device,
    desired,
  });
  return (
    <ApplyDialog
      view={view}
      onAcknowledge={(id, checked) => onAcknowledge(toggleAcknowledged(acknowledged, id, checked))}
      onRetry={onRetry}
      onCancel={apply.cancel}
      onWrite={onWrite}
    />
  );
}
