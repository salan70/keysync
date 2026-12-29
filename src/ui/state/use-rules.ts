import { useEffect, useState } from "react";
import type { DeviceId } from "../../core/profile/positions.ts";
import { createDiagnostic, type Diagnostic } from "../../core/validation/types.ts";
import type { WorkspaceLintResponse } from "../../server/protocol.ts";
import { lintServerWorkspace } from "../server-workspace.ts";
import type { WorkspaceModel } from "../workspace-probe.ts";
import { errorMessage } from "./use-status.ts";

const NONE: readonly Diagnostic[] = [];
const UNSAVED = failure("保存できていない");

/** 検査した内容の目印。どれかが変わったら検査し直す。 */
interface Checked {
  readonly cornix: WorkspaceModel["cornix"] | undefined;
  readonly mac: WorkspaceModel["mac"] | undefined;
  readonly round: number;
}

/**
 * 保存した配列を、サーバーに利用者のルールで検査させる（ADR 0062）。
 *
 * 検査が終わるまでは前の結果を見せ、`pending` で結果が今の内容のものではないことを伝える。
 * 検査に失敗したら、違反が無いことにせず error を 1 件返す。
 */
export function useRules({
  workspace,
  saving,
  unsaved,
}: {
  readonly workspace: WorkspaceModel | undefined;
  readonly saving: boolean;
  /** 保存に失敗していて、サーバーが今の内容を読めない。 */
  readonly unsaved: boolean;
}): {
  readonly pending: boolean;
  readonly diagnosticsOf: (device: DeviceId) => readonly Diagnostic[];
  readonly recheck: () => void;
} {
  const cornix = workspace?.cornix;
  const mac = workspace?.mac;
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<
    { readonly checked: Checked; readonly found: Found } | undefined
  >();

  useEffect(() => {
    if (saving || cornix === undefined) return;
    let stale = false;
    const checked = { cornix, mac, round };
    void lintServerWorkspace().then(
      (devices) => {
        if (!stale) setResult({ checked, found: { kind: "checked", devices } });
      },
      (error: unknown) => {
        if (!stale)
          setResult({ checked, found: { kind: "failed", failure: failure(errorMessage(error)) } });
      },
    );
    return () => {
      stale = true;
    };
  }, [saving, cornix, mac, round]);

  const found = result?.found;
  return {
    pending:
      result?.checked.cornix !== cornix ||
      result?.checked.mac !== mac ||
      result?.checked.round !== round,
    diagnosticsOf: (device) =>
      found === undefined
        ? NONE
        : found.kind === "failed"
          ? found.failure
          : found.devices === null
            ? NONE
            : unsaved
              ? UNSAVED
              : (found.devices[device] ?? NONE),
    recheck: () => setRound((current) => current + 1),
  };
}

type Found =
  | { readonly kind: "checked"; readonly devices: WorkspaceLintResponse["devices"] }
  | { readonly kind: "failed"; readonly failure: readonly Diagnostic[] };

function failure(reason: string): readonly Diagnostic[] {
  const message = `ルールで検査できない: ${reason}`;
  return [createDiagnostic("rules/failed", "error", { kind: "document" }, message, { message })];
}
