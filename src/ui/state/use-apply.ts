import { useRef, useState } from "react";
import {
  abortApply,
  confirmApply,
  createApplyPlan,
  createValidatedApplyInput,
  recordVerifyResult,
  type ApplyState,
} from "../../core/apply/plan.ts";
import { serializeVil } from "../../core/vil/serialize.ts";
import { evaluateApplyGate, type ApplyGateWithEvidence } from "../../core/validation/gate.ts";
import { DeviceIoError, type RoundTripProgress } from "../../device/protocol.ts";
import type { ReadDeviceResult, WebHidConnection } from "../../device/webhid.ts";
import { backupPath, WORKSPACE_LAYOUT } from "../../workspace/layout.ts";
import type { WorkspaceFileStore } from "../../workspace/types.ts";
import type { ApplyStep } from "../apply-dialog-view.ts";
import { errorMessage } from "./use-status.ts";

export interface ApplyOptions {
  readonly say: (message: string) => void;
  readonly setProgress: (progress: RoundTripProgress | undefined) => void;
}

/**
 * Apply の状態機械。full read → backup → 確認 → 書き込みと verify → 結果の順にだけ進む。
 *
 * 人が決めるのは確認だけで、確認するまで 1 件も書かない（ADR 0059）。
 *
 * 書き込みを始める前はキャンセルでき、始めた後は「中断」だけを受け付ける。
 * 中断した状態は持ち越さず、full read からやり直させる（ADR 0005 / 0008）。
 * 書き込む plan は確認時の fingerprint と一致するときだけ作り直して使う。
 */
export function useApply({ say, setProgress }: ApplyOptions) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<ApplyStep>("reading");
  const [failure, setFailure] = useState<string | undefined>();
  const [state, setState] = useState<ApplyState | undefined>();
  const [roundTrips, setRoundTrips] = useState(0);
  const cancellation = useRef(false);

  function confirmation(
    gate: ApplyGateWithEvidence,
    snapshot: ReadDeviceResult["snapshot"],
  ): ApplyState | undefined {
    if (!gate.allowed) return undefined;
    return {
      phase: "awaitingConfirmation",
      plan: createApplyPlan(createValidatedApplyInput(gate, snapshot)),
    };
  }

  /** dialog を開き、実機の読み込みを待つ段階にする。 */
  function startReading(): void {
    cancellation.current = false;
    setRoundTrips(0);
    setState(undefined);
    setFailure(undefined);
    setStep("reading");
    setOpen(true);
  }

  /** 読み込みを待つ間にやめたか。やめた後に終わった読み込みで dialog を開き直さないために使う。 */
  function wasCancelled(): boolean {
    return cancellation.current;
  }

  /**
   * 読み込んだ実機の状態から確認へ進む。書けるときは、その前に backup を保存する。
   * 差分が無いか error があれば、書き込みが起きないので backup を取らずに確認だけを見せる。
   */
  async function begin(input: {
    readonly store: WorkspaceFileStore;
    readonly deviceRead: ReadDeviceResult;
    readonly gate: ApplyGateWithEvidence | undefined;
  }): Promise<void> {
    startReading();
    const { gate } = input;
    if (gate === undefined || gate.fatal.length > 0) {
      setStep("review");
      return;
    }
    setStep("backup");
    try {
      const backupText = serializeVil(input.deviceRead.document);
      await input.store.writeText(backupPath(), backupText);
      await input.store.writeText(WORKSPACE_LAYOUT.latestBackup, backupText);
    } catch (error) {
      setFailure(`いまの設定を控えられないため、書き込みへ進まない。${errorMessage(error)}`);
      return;
    }
    if (cancellation.current) return;
    setStep("review");
    try {
      setState(confirmation(gate, input.deviceRead.snapshot));
    } catch (error) {
      setState(undefined);
      say(errorMessage(error));
    }
  }

  /** 確認段階の acknowledge。保存できたら gate を評価し直し、書き込める状態かを決め直す。 */
  async function acknowledge(input: {
    readonly ids: readonly string[];
    readonly persist: (ids: readonly string[]) => Promise<boolean>;
    readonly gate: ApplyGateWithEvidence | undefined;
    readonly deviceRead: ReadDeviceResult | undefined;
  }): Promise<void> {
    if (!(await input.persist(input.ids))) return;
    if (input.gate === undefined || input.deviceRead === undefined) {
      setState(undefined);
      return;
    }
    const nextGate = evaluateApplyGate(input.gate.evidence, [...new Set(input.ids)].sort());
    if (!nextGate.allowed) {
      setState(undefined);
      return;
    }
    try {
      setState(confirmation(nextGate, input.deviceRead.snapshot));
    } catch (error) {
      setState(undefined);
      say(errorMessage(error));
    }
  }

  /** 差分を 1 件ずつ書き、同じ entry を読み直して確かめる。終えたら実機を full read し直す。 */
  async function write(input: {
    readonly connection: WebHidConnection;
    readonly deviceRead: ReadDeviceResult;
    readonly gate: ApplyGateWithEvidence | undefined;
    readonly reread: () => Promise<void>;
    readonly onCompleted: () => void;
  }): Promise<void> {
    if (state?.phase !== "awaitingConfirmation" || input.gate === undefined) return;
    try {
      cancellation.current = false;
      setRoundTrips(0);
      const plan = createApplyPlan(
        createValidatedApplyInput(input.gate, input.deviceRead.snapshot),
      );
      let current = confirmApply(plan, state.plan.fingerprint);
      setState(current);
      let completedRoundTrips = 0;
      for (const operation of plan.operations) {
        if (current.phase !== "writing") break;
        try {
          let operationRoundTrips = 0;
          const observed = await input.connection.writeAndVerify(
            operation.target,
            operation.after,
            (event) => {
              operationRoundTrips = event.count;
              setRoundTrips(completedRoundTrips + event.count);
              setProgress(event);
            },
          );
          current = recordVerifyResult(current, observed);
          completedRoundTrips += operationRoundTrips;
        } catch (error) {
          if (!(error instanceof DeviceIoError)) throw error;
          current = abortApply(
            current,
            error.reason === "timeout"
              ? "timeout"
              : error.reason === "disconnected"
                ? "disconnected"
                : "protocol-error",
          );
        }
        if (cancellation.current && current.phase === "writing")
          current = abortApply(current, "user-cancelled");
        setState(current);
        if (current.phase === "aborted") break;
      }
      if (current.phase !== "completed") {
        return;
      }
      input.onCompleted();
      try {
        await input.reread();
      } catch (error) {
        setFailure(errorMessage(error));
      }
    } catch (error) {
      say(errorMessage(error));
    } finally {
      setProgress(undefined);
    }
  }

  /** 書き込み中は中断、それ以外は dialog を閉じる。 */
  function cancel(): void {
    cancellation.current = true;
    if (state?.phase === "writing") {
      setState((current) =>
        current?.phase === "writing" ? abortApply(current, "user-cancelled") : current,
      );
      return;
    }
    setOpen(false);
  }

  /** 実機の状態が古くなったら、Apply の途中状態を捨てる。 */
  function reset(): void {
    setOpen(false);
    setState(undefined);
    setRoundTrips(0);
    setFailure(undefined);
  }

  return {
    open,
    step,
    failure,
    state,
    roundTrips,
    startReading,
    wasCancelled,
    fail: setFailure,
    begin,
    acknowledge,
    write,
    cancel,
    reset,
  };
}
