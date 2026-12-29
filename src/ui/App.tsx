import { useEffect, useMemo, useRef, useState } from "react";
import { createKeycodeTable } from "../core/keycode/table.ts";
import {
  addMacLayer,
  clearMacAssignment,
  setMacAssignment,
  setMacFlowTapTerm,
  setMacTappingTerm,
} from "../core/mac-keymap/edit.ts";
import { macKeycodeSupport } from "../core/mac-keymap/kanata/generate.ts";
import { passthroughKeycode } from "../core/mac-keymap/key-codes.ts";
import {
  isMacFlowTapTerm,
  isMacTappingTerm,
  MAC_FLOW_TAP_TERM_RANGE,
  MAC_TAPPING_TERM_RANGE,
  type MacKeyboardLayout,
} from "../core/mac-keymap/types.ts";
import type { WebHidConnection } from "../device/webhid.ts";
import type { TrialRecord } from "../core/typing-trial/history.ts";
import { validateMacKeymap } from "../core/mac-keymap/validate.ts";
import {
  assignSlots,
  directKeycode,
  pickKey,
  writePlace,
  type CornixPlace,
  type KeySlots,
} from "../core/model/key-slots.ts";
import { isVialKeycode } from "../core/keycode/wire.ts";
import { buildKeymapView } from "../core/model/keymap-view.ts";
import { summarize, type Diagnostic, type Severity } from "../core/validation/types.ts";
import { validateKeymap } from "../core/validation/validate.ts";
import { planWorkspaceInit, writeWorkspacePlan } from "../workspace/bootstrap.ts";
import type { VilDocument } from "../core/vil/types.ts";
import { withActionLabels, type WorkspaceLabels } from "../workspace/labels.ts";
import { macKeymapPath, WORKSPACE_LAYOUT } from "../workspace/layout.ts";
import {
  editComboField,
  editSettingValue,
  editTapDanceField,
  type BehaviorEdit,
} from "./behavior-edit.ts";
import { cellSubjectKey, cornixCells, layerEntrances, macCells } from "./board-cells.ts";
import { firstChange } from "./changed-key.ts";
import { boardDiagnosticMarks, boardSubjectKey, diagnosticSelection } from "./diagnostics.ts";
import { keyText } from "./keycode-labels.ts";
import { inheritedFrom, shortcutsOf, type Shortcut } from "./shortcuts.ts";
import { macLayerNumbers, nextMacLayer } from "./mac-board.ts";
import { buildOverviewModel } from "./overview-model.ts";
import { chooseSaveCandidate } from "./save-state.ts";
import { useApply } from "./state/use-apply.ts";
import { useApplyGate } from "./state/use-apply-gate.ts";
import { useCursor } from "./state/use-cursor.ts";
import { useDevice, type DeviceReadContext } from "./state/use-device.ts";
import { useRules } from "./state/use-rules.ts";
import { errorMessage, useStatus } from "./state/use-status.ts";
import { useIconStyle } from "./state/use-icon-style.ts";
import { useTheme } from "./state/use-theme.ts";
import { useWorkspace } from "./state/use-workspace.ts";
import type { ThemePreference } from "./theme.ts";
import { selectionId } from "./place-names.ts";
import type { PanelId, Selection } from "./types.ts";
import { cornixIssue, defaultEditTarget, type UiWorkspaceStore } from "./workspace-probe.ts";
import { ApplyDialogContainer } from "./ApplyDialogContainer.tsx";
import { MacApplyDialog } from "./components/MacApplyDialog.tsx";
import { macApplyBlockedReason } from "./mac-apply-gate.ts";
import { useMacApply } from "./state/use-mac-apply.ts";
import { Board, focusBoard } from "./components/Board.tsx";
import { GateHeader, Header, type TargetLoadState } from "./components/Header.tsx";
import { KeyEditor } from "./components/KeyEditor.tsx";
import { LayerThumbs } from "./components/LayerThumbs.tsx";
import { MoreItems, PANELS, ThemeSelect } from "./components/MoreItems.tsx";
import { Notices, SaveAlert } from "./components/Notices.tsx";
import { PanelDialog, type PanelSize } from "./components/PanelDialog.tsx";
import { CornixRecovery, MacRecovery, WorkspaceGate } from "./components/Workspace.tsx";
import { BehaviorsPanel } from "./components/panels/BehaviorsPanel.tsx";
import { CornixDevicePanel, MacDevicePanel } from "./components/panels/DevicePanel.tsx";
import { FilesPanel } from "./components/panels/FilesPanel.tsx";
import { variantBlockedReason } from "./keymap-variant-view.ts";
import { useKeymapVariants } from "./state/use-keymap-variants.ts";
import { IconStyleContext } from "./components/Icon.tsx";
import { OverviewPanel } from "./components/panels/OverviewPanel.tsx";
import { TypingPanel, type TrialLog } from "./components/panels/TypingPanel.tsx";
import { keyLogPath, serializeKeyLog, TYPING_LOG_DIR } from "../core/typing-log/format.ts";
import {
  CornixReferences,
  MacReferences,
  ValidationPanel,
} from "./components/panels/ValidationPanel.tsx";

const NO_ACKNOWLEDGEMENTS: readonly string[] = [];
const NO_DIAGNOSTICS: readonly Diagnostic[] = [];
const NO_LAYERS: readonly number[] = [];
const NO_SHORTCUTS: readonly Shortcut[] = [];
const NO_CELLS: ReturnType<typeof cornixCells> = [];
const EMPTY_LABELS: WorkspaceLabels = { layers: new Map(), keycodes: new Map() };
const TARGET_LABEL = { cornix: "Cornix LP", ansi: "Mac ANSI", jis: "Mac JIS" } as const;
const supportsMac = (keycode: string): boolean => macKeycodeSupport(keycode).ok;

/** 枠の組み合わせを Cornix LP に保存できるか。編集欄で押せる操作を決める。 */
function assignSlotsAllowed(
  document: VilDocument | undefined,
  place: CornixPlace | undefined,
  slots: KeySlots,
): boolean {
  if (document === undefined || place === undefined) return false;
  return assignSlots(document, place, slots, isVialKeycode).kind === "ok";
}

/**
 * Web UI の全体。関心ごとの状態 hook を組み合わせ、部品へ値と操作を渡すだけにする。
 *
 * レイヤーの縮小図と盤面を常設し、キーを選ぶと下段に編集欄を出す。毎回は使わない作業は「⋯」から開く（ADR 0059）。
 * 「反映」だけは段階を終えるまで他の作業へ移れない modal として分ける。
 */
export function App({
  initialTheme,
}: {
  readonly initialTheme: ThemePreference;
}): React.JSX.Element {
  const status = useStatus();
  const { say } = status;
  const theme = useTheme(initialTheme);
  const iconStyle = useIconStyle();
  const cursor = useCursor();
  const apply = useApply({ say, setProgress: status.setProgress });
  const macApply = useMacApply();
  const device = useDevice({ say, setProgress: status.setProgress, onStale: apply.reset });
  const ws = useWorkspace({
    say,
    onAdopt: (model, preserveTarget) => {
      if (!preserveTarget) cursor.setTarget(defaultEditTarget(model));
    },
  });
  const [panel, setPanel] = useState<PanelId | undefined>();
  const [panelSizes, setPanelSizes] = useState<Readonly<Partial<Record<PanelId, PanelSize>>>>({});
  // 打鍵テストの試行。パネルを閉じても残し、再読込で消える（ADR 0045）。
  const [trials, setTrials] = useState<readonly TrialRecord[]>([]);
  const [validationFilter, setValidationFilter] = useState<Severity | undefined>();
  /** 移る手段の無い layer の縮小図も並べるか。 */
  const [showUnused, setShowUnused] = useState(false);
  /** 実機を読み終え、差分と検査の結果が次の描画でそろうのを待っている。 */
  const [readyToReview, setReadyToReview] = useState(false);
  const reading = useRef<Promise<unknown> | undefined>(undefined);
  const writing = useRef<Promise<void> | undefined>(undefined);
  const editor = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const afterPanelClose = useRef<(() => void) | undefined>(undefined);

  const { workspace, cornix } = ws;
  const isCornix = cursor.target.kind === "cornix";
  const macLayout = cursor.target.kind === "mac" ? cursor.target.layout : undefined;
  const macState =
    macLayout === undefined || workspace === undefined ? undefined : workspace.mac[macLayout];
  const macReady = macState?.kind === "ready" ? macState : undefined;
  const acknowledged = workspace?.acknowledged ?? NO_ACKNOWLEDGEMENTS;

  const view = useMemo(
    () => (cornix === undefined ? undefined : buildKeymapView(cornix.document, cornix.definition)),
    [cornix],
  );
  const table = useMemo(
    () =>
      cornix === undefined || view === undefined
        ? undefined
        : createKeycodeTable(cornix.definition, view.capacities),
    [cornix, view],
  );
  const validation = useMemo(
    () => (cornix === undefined ? undefined : validateKeymap(cornix.document, cornix.definition)),
    [cornix],
  );
  const macValidation = useMemo(
    () => (macReady === undefined ? undefined : validateMacKeymap(macReady.document)),
    [macReady],
  );
  const overview = useMemo(
    () => (cornix === undefined ? undefined : buildOverviewModel(cornix.document)),
    [cornix],
  );
  const savedLabels = workspace?.labels;
  const actions = workspace?.actions;
  const shortcuts = useMemo(
    () => (actions === undefined ? NO_SHORTCUTS : shortcutsOf(actions)),
    [actions],
  );
  const namedLabels = useMemo(
    () =>
      savedLabels === undefined || actions === undefined
        ? EMPTY_LABELS
        : withActionLabels(savedLabels, actions),
    [savedLabels, actions],
  );
  // Vial の layer 名を Mac の layer 番号空間へ誤適用しないため、layer 名だけ剥がす。
  const macLabels = useMemo<WorkspaceLabels>(
    () => ({ layers: new Map(), keycodes: namedLabels.keycodes }),
    [namedLabels],
  );
  const labels = isCornix ? namedLabels : macLabels;
  const saves = [ws.keymapSave, ...Object.values(ws.macSaves)];
  const rules = useRules({
    workspace,
    saving: saves.some(({ kind }) => kind === "saving"),
    unsaved: saves.some(({ kind }) => kind === "error" || kind === "conflict"),
  });
  const { changed, gate } = useApplyGate({
    cornix,
    deviceRead: device.read,
    deviceDefinitionDigest: device.definitionDigest,
    acknowledged,
    rules: rules.diagnosticsOf("cornix"),
  });

  const validated = (isCornix ? validation : macValidation)?.diagnostics;
  const violations = rules.diagnosticsOf(macLayout === undefined ? "cornix" : `mac-${macLayout}`);
  const diagnostics = useMemo(
    () => (validated === undefined ? NO_DIAGNOSTICS : [...validated, ...violations]),
    [validated, violations],
  );
  const summary = useMemo(() => summarize(diagnostics), [diagnostics]);
  const marks = useMemo(() => boardDiagnosticMarks(diagnostics), [diagnostics]);
  const diffKeys = useMemo(
    () =>
      new Set(
        changed
          .map((entry) => boardSubjectKey(entry.subject))
          .filter((key): key is string => key !== undefined),
      ),
    [changed],
  );

  useEffect(() => {
    if (panel !== undefined) return;
    const next = afterPanelClose.current;
    afterPanelClose.current = undefined;
    next?.();
  }, [panel]);

  /** パネルを閉じる。背後は開いている間 inert なので、focus の移動は閉じた描画の後で行う。 */
  function closePanel(then?: () => void): void {
    const opened = panel;
    afterPanelClose.current =
      then ??
      (() => {
        if (opened !== undefined) document.querySelector<HTMLElement>("[data-more]")?.focus();
      });
    setPanel(undefined);
  }

  // ---------- 編集 ----------

  const selection = cursor.selection;
  const layer = cursor.layer;
  const unusedLayers = overview?.hiddenLayers ?? NO_LAYERS;
  const boards = useMemo(() => {
    if (isCornix) {
      if (cornix === undefined || view === undefined || table === undefined) return [];
      return Array.from({ length: view.capacities.layerCount }, (_, number) => ({
        layer: number,
        cells: cornixCells(view, cornix.document, number, labels, table),
      }));
    }
    if (macReady === undefined) return [];
    return macLayerNumbers(macReady.document).map((number) => ({
      layer: number,
      cells: macCells(macReady.document, number, labels),
    }));
  }, [cornix, isCornix, labels, macReady, table, view]);
  const entrances = useMemo(() => layerEntrances(boards.map(({ cells }) => cells)), [boards]);
  const cells = boards.find((board) => board.layer === layer)?.cells ?? NO_CELLS;
  const selectedId = selection === undefined ? undefined : selectionId(selection);
  const selected = cells.find((cell) => cell.id === selectedId);
  const allLayers = boards.map((board) => board.layer);
  const supports = isCornix ? isVialKeycode : supportsMac;

  function cornixPlace(): CornixPlace | undefined {
    if (selection === undefined || selection.kind === "macKey") return undefined;
    return { ...selection, layer };
  }

  /** keycode 1 つで割り当てる。Mac の「刻印どおり」と同じ割り当ては、書かずに消す。 */
  function assignMac(keycode: string): void {
    if (macLayout === undefined || selection?.kind !== "macKey") return;
    const { keyCode } = selection;
    const redundant = layer === 0 ? keycode === passthroughKeycode(keyCode) : keycode === "KC_NO";
    ws.updateMac(macLayout, (document) =>
      redundant
        ? clearMacAssignment(document, layer, keyCode)
        : setMacAssignment(document, layer, keyCode, keycode),
    );
  }

  /** 編集欄で変えた枠を保存する。保存できない組み合わせは、変えずに理由を出す。 */
  function changeSlots(slots: KeySlots): void {
    if (!isCornix) {
      const keycode = directKeycode(slots, supports);
      if (keycode === undefined) say("この組み合わせは Mac では使えない");
      else assignMac(keycode);
      return;
    }
    const place = cornixPlace();
    if (cornix === undefined || place === undefined) return;
    const result = assignSlots(cornix.document, place, slots, supports);
    if (result.kind === "ok") ws.saveCornix(result.document);
    else say(result.reason);
  }

  function assignRaw(keycode: string): void {
    if (!supports(keycode)) {
      say(`${keycode} は${isCornix ? " Cornix LP" : " Mac"} では使えない`);
      return;
    }
    const place = cornixPlace();
    if (!isCornix) assignMac(keycode);
    else if (place !== undefined)
      ws.updateCornix((document) => writePlace(document, place, keycode));
  }

  function resetMacKey(): void {
    if (macLayout === undefined || selection?.kind !== "macKey") return;
    ws.updateMac(macLayout, (document) => clearMacAssignment(document, layer, selection.keyCode));
  }

  /** 選んでいるキーの上で打った文字を割り当てる。 */
  function typeKey(keycode: string): void {
    if (selected === undefined) return;
    if (!supports(keycode)) {
      say(`${keyText(keycode, labels).main} は ${TARGET_LABEL[cursor.key]} では使えない`);
      return;
    }
    const current = selected.slots[cursor.slot];
    const next = pickKey(inheritedFrom(current, shortcuts), keycode, supports);
    if (next !== current) changeSlots({ ...selected.slots, [cursor.slot]: next });
  }

  /** 直前の変更を取り消し、変わったキーを見せる。 */
  function undo(): void {
    const before = isCornix ? cornix?.document : macReady?.document;
    const after = ws.undo(cursor.key);
    if (before === undefined || after === undefined) return;
    const change = firstChange(before, after);
    if (change === undefined) return;
    cursor.setLayer(change.layer);
    cursor.setSelection(change.selection);
    refocus.current = true;
  }

  // 元に戻したキーを選んだ描画の後で focus も移し、続けて打てるようにする。
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    focusBoard();
  });

  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "z") return;
      // 入力欄の取り消しはブラウザーに任せる。
      const target = event.target instanceof Element ? event.target : undefined;
      if (
        target?.closest("input, textarea, select, dialog") ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      undoRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function closeEditor(): void {
    focusBoard();
    cursor.setSelection(undefined);
  }

  function behavior(result: BehaviorEdit): string | undefined {
    if (result.kind === "ok") {
      ws.saveCornix(result.document);
      return undefined;
    }
    if (result.kind === "invalid") {
      say(result.message);
      return result.message;
    }
    return undefined;
  }

  function jumpToDiagnostic(diagnostic: Diagnostic): void {
    const next = diagnosticSelection(diagnostic.subject);
    if (next.layer !== undefined && isCornix) cursor.setLayer(next.layer);
    if (next.macLayer !== undefined && !isCornix) cursor.setLayer(next.macLayer);
    cursor.setSelection(next.selection);
    closePanel(focusBoard);
  }

  function select(next: Selection): void {
    if (selectionId(next) !== selectedId) cursor.setSelection(next);
  }

  // ---------- 実機 ----------

  /** 実機を読む。やめてすぐ押し直したときや、反映後の読み直しの途中では、動いている読み込みを待つ。 */
  function readOnce(connection: WebHidConnection): Promise<unknown> {
    reading.current ??= device.readInto(connection, readContext()).finally(() => {
      reading.current = undefined;
      status.setProgress(undefined);
    });
    return reading.current;
  }

  /**
   * 「反映」。未接続なら接続し、この接続で未読なら実機を読んでから、控えと確認へ進む。
   * 接続で前の途中状態が捨てられるので、dialog は接続できた後に開く。
   */
  async function reflectCornix(): Promise<void> {
    if (cornix === undefined) {
      say("Cornix LP の設定を読み込めていないため反映できない");
      return;
    }
    if (device.reading !== undefined && reading.current === undefined) {
      say("Cornix LP を読み込んでいる。終わってから反映する");
      return;
    }
    // 中断した直後は、書きかけの 1 件が終わるまで次の手順を始めない。
    await writing.current;
    let connection = device.connection;
    // 反映後の読み直しの途中と、途中で止まった後は、前の読込結果を使わずに読み直す。
    let read =
      device.read !== undefined &&
      reading.current === undefined &&
      apply.state?.phase !== "aborted";
    if (connection === undefined) {
      try {
        connection = await device.acquire();
      } catch (error) {
        say(errorMessage(error));
        return;
      }
      if (connection === undefined) return;
      read = false;
    }
    apply.startReading();
    if (!read) {
      try {
        await readOnce(connection);
      } catch (error) {
        apply.fail(errorMessage(error));
        return;
      }
      if (apply.wasCancelled()) return;
    }
    // 配列を開いた後に rules.ts が変わっていても、今のルールで検査してから確認へ進む。
    rules.recheck();
    setReadyToReview(true);
  }

  useEffect(() => {
    if (!readyToReview || rules.pending) return;
    setReadyToReview(false);
    if (apply.wasCancelled()) return;
    if (workspace === undefined || device.read === undefined) return;
    if (changed.length === 0) ws.markReflected("cornix");
    void apply.begin({ store: workspace.store, deviceRead: device.read, gate });
  }, [readyToReview, rules.pending]);

  function readContext(): DeviceReadContext | undefined {
    return workspace === undefined || cornix === undefined
      ? undefined
      : {
          store: workspace.store,
          definitionDigest: cornix.binding.definitionDigest,
          keyboardUid: cornix.document.uid,
        };
  }

  async function initializeWorkspace(store: UiWorkspaceStore): Promise<void> {
    try {
      const connection = device.connection ?? (await device.acquire());
      if (connection === undefined) return;
      say("Cornix LP を読み込んでいる");
      const result = await device.fullRead(connection);
      const plan = await planWorkspaceInit(
        result.document,
        result.definitionText,
        globalThis.crypto,
      );
      await writeWorkspacePlan(store, plan);
      device.adoptRead(result, plan.definitionDigest);
      await ws.adoptStore(store, "Cornix LP の設定を読み込んだ");
    } catch (error) {
      say(errorMessage(error));
    } finally {
      status.setProgress(undefined);
    }
  }

  const macBlockedReason =
    macLayout === undefined
      ? undefined
      : macApplyBlockedReason({
          machine: macApply.machine,
          layout: macLayout,
          ready: macReady !== undefined,
          save: ws.macSaves[macLayout] ?? { kind: "idle" },
          errors: summary.error,
        });

  /** mod-tap の閾値を保存する。保存できなければ理由を返す（実機パネルと打鍵テストで共有）。 */
  function editTappingTerm(value: string): string | undefined {
    if (macLayout === undefined) return undefined;
    const ms = /^[0-9]+$/.test(value) ? Number(value) : Number.NaN;
    if (!isMacTappingTerm(ms)) {
      return `${MAC_TAPPING_TERM_RANGE.min}〜${MAC_TAPPING_TERM_RANGE.max}の整数が必要`;
    }
    ws.updateMac(macLayout, (document) => setMacTappingTerm(document, ms));
    return undefined;
  }

  /** Flow Tap の閾値を保存する。保存できなければ理由を返す（ADR 0047）。 */
  function editFlowTapTerm(value: string): string | undefined {
    if (macLayout === undefined) return undefined;
    const ms = /^[0-9]+$/.test(value) ? Number(value) : Number.NaN;
    if (!isMacFlowTapTerm(ms)) {
      return `${MAC_FLOW_TAP_TERM_RANGE.min}〜${MAC_FLOW_TAP_TERM_RANGE.max}の整数が必要`;
    }
    ws.updateMac(macLayout, (document) => setMacFlowTapTerm(document, ms));
    return undefined;
  }

  /** 打鍵テストの試行を `keysync/typing-logs/` へ保存する（ADR 0046）。 */
  async function saveTrialLog(layout: MacKeyboardLayout, log: TrialLog): Promise<void> {
    const startedAt = new Date();
    const path = keyLogPath(startedAt, "browser");
    const store = workspace?.store;
    if (store === undefined) return;
    const applied = macApply.effective;
    const effective = applied?.layout === layout ? applied.tappingTermMs : null;
    try {
      await store.ensureDirectory(TYPING_LOG_DIR);
      await store.writeText(
        path,
        serializeKeyLog(
          {
            type: "meta",
            recorder: "browser",
            startedAt: startedAt.toISOString(),
            layout,
            tappingTermMs: effective,
            trial: { taskId: log.taskId, prompt: log.prompt, summary: log.summary },
          },
          log.events,
        ),
      );
      status.say(`打鍵ログを ${path} へ保存した`);
    } catch (error) {
      status.say(`打鍵ログを保存できない: ${errorMessage(error)}`);
    }
  }

  function reflectMac(): void {
    if (macBlockedReason !== undefined) {
      say(macBlockedReason);
      return;
    }
    if (macLayout === undefined || macReady === undefined) return;
    void macApply.open(macLayout, macReady.document);
  }

  // kanata が今の内容で動いていると確かめられたら、反映済みとして覚える。
  useEffect(() => {
    if (macApply.effective !== undefined) ws.markReflected(macApply.effective.layout);
  }, [macApply.effective]);

  function writeApply(): void {
    const connection = device.connection;
    if (connection === undefined || device.read === undefined) return;
    writing.current = apply.write({
      connection,
      deviceRead: device.read,
      gate,
      reread: async () => {
        writing.current = undefined;
        await readOnce(connection);
      },
      onCompleted: () => ws.markReflected("cornix"),
    });
  }

  // ---------- 保存状態 ----------

  const cornixSave = chooseSaveCandidate([
    { target: "keymap", state: ws.keymapSave, path: WORKSPACE_LAYOUT.keymap },
    { target: "labels", state: ws.labelsSave, path: WORKSPACE_LAYOUT.labels },
  ]);
  const save = isCornix
    ? {
        state: cornixSave.state,
        path: cornixSave.path,
        onRetry: cornixSave.target === "keymap" ? () => ws.saveCornix() : ws.retryLabels,
        onReload: () => void ws.reload(),
      }
    : {
        state:
          (macLayout === undefined ? undefined : ws.macSaves[macLayout]) ??
          ({ kind: "idle" } as const),
        path: macReady?.path ?? (macLayout === undefined ? "" : macKeymapPath(macLayout)),
        onRetry: () => {
          if (macLayout !== undefined) ws.retryMac(macLayout);
        },
        onReload: () => void ws.reload(),
      };

  const keymapVariants = useKeymapVariants({
    store: workspace?.store,
    target: cursor.target,
    enabled: panel === "files",
    say,
    adopt: (message) =>
      workspace === undefined ? Promise.resolve() : ws.adoptStore(workspace.store, message, true),
  });

  // ---------- 描画 ----------

  if (workspace === undefined) {
    return (
      <div className={ws.connection.kind === "opening" ? "app is-opening" : "app"}>
        <GateHeader>
          <ThemeSelect theme={theme.preference} onTheme={theme.setPreference} />
        </GateHeader>
        <WorkspaceGate
          connection={ws.connection}
          issue={ws.issue}
          message={status.message}
          onReload={() => void ws.reload()}
        />
      </div>
    );
  }

  const targetStates: Readonly<Record<"cornix" | "ansi" | "jis", TargetLoadState>> = {
    cornix:
      workspace.cornix.kind === "legacy-binding" || workspace.cornix.kind === "legacy-layout"
        ? "legacy"
        : workspace.cornix.kind === "ready"
          ? "ready"
          : workspace.cornix.kind,
    ansi: workspace.mac.ansi.kind,
    jis: workspace.mac.jis.kind,
  };
  /** 実機と見比べた差分があるか。読んでいる間の差分は古いので使わない。 */
  const compared = isCornix && device.read !== undefined && device.reading === undefined;
  const cornixRecovery = isCornix ? cornixIssue(workspace) : undefined;
  const macRecovery =
    !isCornix && macState !== undefined && macState.kind !== "ready" ? macState : undefined;
  const busy = status.progress !== undefined;
  const issue =
    selected === undefined
      ? undefined
      : diagnostics.find(
          (diagnostic) =>
            diagnostic.severity !== "information" &&
            boardSubjectKey(diagnostic.subject) === cellSubjectKey(selected, layer),
        )?.message;
  const thumbs = boards
    .filter(
      (board) =>
        showUnused || board.layer === layer || !isCornix || !unusedLayers.includes(board.layer),
    )
    .map((board) => ({
      ...board,
      caption:
        labels.layers.get(board.layer) ??
        (board.layer === 0 ? "起点" : (entrances.get(board.layer) ?? "未使用")),
    }));
  const newMacLayer = macReady === undefined ? undefined : nextMacLayer(macReady.document);
  const moreLayers = !isCornix
    ? {
        label: "＋ レイヤーを足す",
        onClick: () => {
          if (macLayout === undefined || newMacLayer === undefined) return;
          ws.updateMac(macLayout, (document) => addMacLayer(document, newMacLayer));
          cursor.setLayer(newMacLayer);
        },
      }
    : unusedLayers.length === 0
      ? undefined
      : {
          label: showUnused ? "未使用を隠す" : `未使用 ${unusedLayers.length} 枚`,
          onClick: () => setShowUnused((current) => !current),
        };
  const panelDef = PANELS.find(
    (item) => item.id === panel && (item.only === undefined || item.only === cursor.target.kind),
  );

  const desk = (
    <div className="app">
      <a className="skip-link" href="#main">
        盤面へ移動
      </a>
      <Header
        targetKey={cursor.key}
        targetStates={targetStates}
        onTarget={cursor.setTarget}
        summary={summary}
        onIssues={() => setPanel("validation")}
        onUndo={ws.canUndo(cursor.key) ? undo : undefined}
        reflect={{
          count: compared ? changed.length : undefined,
          pending: compared ? changed.length > 0 : ws.isPending(cursor.key),
          onReflect: isCornix ? () => void reflectCornix() : reflectMac,
        }}
        menu={(close) => (
          <MoreItems
            kind={cursor.target.kind}
            onOpen={(next) => {
              close();
              setPanel(next);
            }}
            theme={theme.preference}
            onTheme={theme.setPreference}
          />
        )}
      />
      <main className="desk" id="main">
        {cornixRecovery !== undefined ? (
          <CornixRecovery
            issue={cornixRecovery}
            busy={busy}
            onInitialize={() => void initializeWorkspace(cornixRecovery.store)}
            onMigrate={() => {
              if (cornixRecovery.kind === "legacy-binding") void ws.migrateBinding(cornixRecovery);
              if (cornixRecovery.kind === "legacy-layout") void ws.migrateLayout(cornixRecovery);
            }}
            onReload={() => void ws.reload()}
          />
        ) : macRecovery !== undefined && macLayout !== undefined ? (
          <MacRecovery
            layout={macLayout}
            state={macRecovery}
            busy={busy}
            onCreate={() => void ws.createMacKeymap(macLayout)}
            onReload={() => void ws.reload()}
          />
        ) : boards.length === 0 ? null : (
          <>
            <LayerThumbs
              thumbs={thumbs}
              layer={layer}
              selectedId={selectedId}
              onLayer={cursor.setLayer}
              more={moreLayers}
            />
            <div className="work">
              <Board
                key={cursor.key}
                cells={cells}
                layer={layer}
                name={TARGET_LABEL[cursor.key]}
                selectedId={selected?.id}
                onSelect={select}
                onEnter={() => editor.current?.focus()}
                onClose={closeEditor}
                onType={typeKey}
                diffKeys={diffKeys}
                diagnosticMarks={marks}
              />
              {selected === undefined ? (
                <p className="editor-hint">
                  キーを選ぶと、ここで割り当てを変えられます。選んだまま手元のキーを打っても変わります。
                </p>
              ) : (
                <KeyEditor
                  headingRef={editor}
                  cell={selected}
                  slot={cursor.slot}
                  onSlot={cursor.setSlot}
                  multiTap={isCornix && selected.turn === undefined}
                  holdable={selected.turn === undefined}
                  supports={supports}
                  supportsSlots={(slots) =>
                    isCornix
                      ? assignSlotsAllowed(cornix?.document, cornixPlace(), slots)
                      : directKeycode(slots, supports) !== undefined
                  }
                  layer={layer}
                  allLayers={allLayers}
                  shortcuts={shortcuts}
                  labels={labels}
                  table={isCornix ? table : undefined}
                  canFallThrough={layer > 0 && supports("KC_TRNS")}
                  issue={issue}
                  onChange={changeSlots}
                  onReset={
                    !isCornix && layer === 0 && selected.keycode !== undefined
                      ? resetMacKey
                      : undefined
                  }
                  onRaw={assignRaw}
                  onName={
                    isCornix &&
                    selected.keycode !== undefined &&
                    !shortcuts.some(({ keycode }) => keycode === selected.keycode)
                      ? (name) => ws.editLabel(selected.keycode ?? "", name)
                      : undefined
                  }
                  onClose={closeEditor}
                />
              )}
            </div>
          </>
        )}
        {panel === undefined || panelDef === undefined ? null : (
          <PanelDialog
            key={panel}
            id={panel}
            title={panelDef.label}
            subtitle={TARGET_LABEL[cursor.key]}
            size={panelSizes[panel] ?? (panel === "typing" ? "full" : "window")}
            onSize={(size) => setPanelSizes((current) => ({ ...current, [panel]: size }))}
            onClose={() => closePanel()}
          >
            {panel === "overview" ? (
              cornix !== undefined ? (
                <OverviewPanel
                  document={cornix.document}
                  boards={boards}
                  labels={labels}
                  currentLayer={layer}
                  onRenameLayer={ws.editLayerLabel}
                  onOpenLayer={(next) => {
                    cursor.setLayer(next);
                    closePanel(focusBoard);
                  }}
                  onExportSvg={() => void ws.exportSvg(layer)}
                  onExportPdf={() => void ws.exportPdf(layer)}
                />
              ) : (
                <p>Cornix LP の設定を読み込めていないため表示できない。</p>
              )
            ) : null}
            {panel === "behaviors" ? (
              cornix !== undefined ? (
                <BehaviorsPanel
                  document={cornix.document}
                  labels={labels}
                  onTapDance={(index, field, value) =>
                    behavior(editTapDanceField(cornix.document, index, field, value))
                  }
                  onCombo={(index, field, value) =>
                    behavior(editComboField(cornix.document, index, field, value))
                  }
                  onSetting={(qsid, value) =>
                    behavior(editSettingValue(cornix.document, qsid, value))
                  }
                />
              ) : (
                <p>Cornix LP の設定を読み込めていないため表示できない。</p>
              )
            ) : null}
            {panel === "validation" ? (
              <ValidationPanel
                diagnostics={diagnostics}
                filter={validationFilter}
                onFilter={setValidationFilter}
                onJump={jumpToDiagnostic}
                references={
                  isCornix ? (
                    cornix === undefined ? (
                      <p>keymap.yaml を読み込めていないため、参照は出せない。</p>
                    ) : (
                      <CornixReferences document={cornix.document} labels={labels} />
                    )
                  ) : macLayout !== undefined && macState !== undefined ? (
                    <MacReferences layout={macLayout} mac={macState} diagnostics={diagnostics} />
                  ) : null
                }
              />
            ) : null}
            {panel === "device" ? (
              isCornix ? (
                <CornixDevicePanel
                  connected={device.connection !== undefined}
                  productName={device.connection?.info.productName}
                  reading={device.reading}
                  readAt={device.readAt}
                  roundTrips={device.lastReadRoundTrips}
                  identity={
                    device.read === undefined
                      ? undefined
                      : {
                          deviceUid: device.read.keyboardUid,
                          workspaceUid: cornix?.document.uid,
                          deviceDigest: device.definitionDigest,
                          workspaceDigest: cornix?.binding.definitionDigest,
                        }
                  }
                  cornixReady={cornix !== undefined}
                  onConnect={() => void device.connect()}
                  onDisconnect={() => void device.disconnect()}
                  onRead={() => void device.readDevice(readContext())}
                  onRestore={() => void ws.restoreBackup()}
                />
              ) : macLayout !== undefined && macState !== undefined ? (
                <MacDevicePanel
                  layout={macLayout}
                  mac={macState}
                  onTappingTerm={editTappingTerm}
                  onFlowTapTerm={editFlowTapTerm}
                  onExportKanata={() => void ws.exportKanata(macLayout)}
                />
              ) : null
            ) : null}
            {panel === "typing" ? (
              macLayout !== undefined && macReady !== undefined ? (
                <TypingPanel
                  document={macReady.document}
                  effectiveTappingTermMs={
                    macApply.effective?.layout === macLayout
                      ? macApply.effective.tappingTermMs
                      : undefined
                  }
                  applyBlockedReason={macBlockedReason}
                  records={trials}
                  onTappingTerm={editTappingTerm}
                  onApply={reflectMac}
                  onRecord={(record) => setTrials((current) => [...current, record])}
                  onSaveLog={(log) => void saveTrialLog(macLayout, log)}
                  onClearRecords={() => setTrials([])}
                />
              ) : (
                <p>Mac の設定を読み込めていないため使えない。</p>
              )
            ) : null}
            {panel === "files" ? (
              <FilesPanel
                cornixReady={cornix !== undefined}
                canReload
                onImportVil={() => void ws.importVil()}
                onExportVil={() => void ws.exportVil()}
                onReload={() => void ws.reload()}
                iconStyle={iconStyle.style}
                onIconStyle={iconStyle.setStyle}
                targetLabel={
                  cursor.target.kind === "cornix"
                    ? "Cornix LP"
                    : `Mac ${cursor.target.layout.toUpperCase()}`
                }
                hasActiveFile={isCornix ? cornix !== undefined : macReady !== undefined}
                variantsView={keymapVariants}
                variantsBlockedReason={variantBlockedReason([
                  ws.keymapSave,
                  ws.labelsSave,
                  ws.macSaves.ansi ?? { kind: "idle" },
                  ws.macSaves.jis ?? { kind: "idle" },
                ])}
              />
            ) : null}
          </PanelDialog>
        )}
      </main>
      <Notices message={status.message} onClose={status.dismiss}>
        <SaveAlert
          state={save.state}
          path={save.path}
          onRetry={save.onRetry}
          onReload={save.onReload}
        />
      </Notices>
      {macApply.view.phase !== "closed" && macLayout !== undefined ? (
        <MacApplyDialog
          view={macApply.view}
          layout={macLayout}
          document={macReady?.document}
          labels={macLabels}
          onApply={() => void macApply.apply()}
          onReload={() => {
            macApply.close();
            void ws.reload();
          }}
          onClose={macApply.close}
        />
      ) : null}
      {apply.open ? (
        <ApplyDialogContainer
          apply={apply}
          changed={changed}
          gate={gate}
          labels={labels}
          acknowledged={acknowledged}
          progress={device.reading}
          device={device.read?.document}
          desired={cornix?.document}
          onRetry={() => void reflectCornix()}
          onAcknowledge={(ids) =>
            void apply.acknowledge({
              ids,
              persist: ws.acknowledge,
              gate,
              deviceRead: device.read,
            })
          }
          onWrite={writeApply}
        />
      ) : null}
    </div>
  );
  return <IconStyleContext.Provider value={iconStyle.style}>{desk}</IconStyleContext.Provider>;
}
