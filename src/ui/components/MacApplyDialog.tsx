import type { MacKeyboardLayout, MacKeymapDocument } from "../../core/mac-keymap/types.ts";
import { readSlots } from "../../core/model/key-slots.ts";
import type { MacDiffEntryView, MacPlanned } from "../../server/protocol.ts";
import type { WorkspaceLabels } from "../../workspace/labels.ts";
import { describeSlots } from "../board-cells.ts";
import { LAYOUT_LABEL } from "../mac-apply-gate.ts";
import { macKeycapLabel } from "../mac-keycap-labels.ts";
import type { MacApplyOutcome, MacApplyStopped, MacApplyView } from "../state/use-mac-apply.ts";
import { ChangeRow, ReflectDialog } from "./ApplyDialog.tsx";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

type OpenView = Exclude<MacApplyView, { phase: "closed" }>;

const CHANGE_LABEL: Readonly<Record<MacDiffEntryView["change"], string>> = {
  added: "追加",
  changed: "変更",
  removed: "削除",
};

/**
 * Mac への「反映」。差分の確認 → 反映 → 結果の modal。
 *
 * 書き込みと kanata の読み直しはローカルサーバーが行う（ADR 0034・0049）。反映中は閉じられない。
 */
export function MacApplyDialog({
  view,
  layout,
  document,
  labels,
  onApply,
  onReload,
  onClose,
}: {
  readonly view: OpenView;
  readonly layout: MacKeyboardLayout;
  readonly document: MacKeymapDocument | undefined;
  readonly labels: WorkspaceLabels;
  readonly onApply: () => void;
  readonly onReload: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const busy = view.phase === "planning" || view.phase === "applying";
  const upToDate = view.phase === "review" && view.plan.entries.length === 0;
  return (
    <ReflectDialog
      title={titleOf(view, `Mac ${LAYOUT_LABEL[layout]}`)}
      phase={view.phase}
      busy={busy}
      onCancel={busy ? undefined : onClose}
      footer={
        <>
          {view.phase === "review" && !upToDate ? (
            <>
              <Button appearance="quiet" onClick={onClose}>
                やめる
              </Button>
              <Button data-write onClick={onApply}>
                反映する
              </Button>
            </>
          ) : busy ? null : (
            <Button onClick={onClose}>閉じる</Button>
          )}
        </>
      }
    >
      {busy ? <progress aria-label="進み具合" /> : null}
      {view.phase === "stopped" ? <Stopped reason={view.reason} onReload={onReload} /> : null}
      {view.phase === "review" ? (
        <Review
          plan={view.plan}
          layout={layout}
          document={document}
          labels={labels}
          changed={view.changed}
        />
      ) : null}
      {view.phase === "result" ? <Result outcome={view.outcome} onReload={onReload} /> : null}
    </ReflectDialog>
  );
}

function titleOf(view: OpenView, name: string): string {
  switch (view.phase) {
    case "planning":
      return "変更を調べている";
    case "stopped":
      return "反映できない";
    case "review":
      return view.plan.entries.length === 0
        ? `${name} は最新`
        : `${view.plan.entries.length} 件を ${name} に反映する`;
    case "applying":
      return "反映している";
    case "result":
      if (view.outcome.kind === "applied") return "反映した";
      return view.outcome.kind === "reload-failed" || view.outcome.kind === "verify-failed"
        ? "途中で止まった"
        : "反映できなかった";
  }
}

function Review({
  plan,
  layout,
  document,
  labels,
  changed,
}: {
  readonly plan: MacPlanned;
  readonly layout: MacKeyboardLayout;
  readonly document: MacKeymapDocument | undefined;
  readonly labels: WorkspaceLabels;
  readonly changed: boolean;
}): React.JSX.Element {
  const notes = plan.diagnostics.filter((diagnostic) => diagnostic.severity !== "error");
  return (
    <>
      {changed ? (
        <p className="bad" role="alert">
          確認している間に内容が変わった。新しい変更を確かめてから反映する。
        </p>
      ) : null}
      {plan.running ? null : (
        <p className="bad">
          kanata が動いていない。反映しても、kanata を起動するまで効かない。ターミナルで just mac
          service install を実行して登録する。
        </p>
      )}
      {plan.entries.length === 0 ? (
        <p>反映する変更はない。</p>
      ) : (
        <>
          <ul className="changes" aria-label="変更">
            {plan.entries.map((entry) => (
              <ChangeRow
                key={`${entry.layer} ${entry.keyCode}`}
                subject={
                  entry.layer === null
                    ? entry.keyCode
                    : `レイヤー ${entry.layer}、${macKeycapLabel(entry.keyCode, layout)}`
                }
                after={assignmentText(entry, document, labels)}
                afterRaw={
                  entry.layer === null
                    ? undefined
                    : document?.layers.get(entry.layer)?.get(entry.keyCode)
                }
                label={CHANGE_LABEL[entry.change]}
              />
            ))}
          </ul>
          <p className="hint">反映前の設定は keysync/backups/ に控える。</p>
        </>
      )}
      {notes.length === 0 ? null : (
        <ul className="hint">
          {notes.map((diagnostic) => (
            <li key={diagnostic.id}>{diagnostic.message}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function assignmentText(
  entry: MacDiffEntryView,
  document: MacKeymapDocument | undefined,
  labels: WorkspaceLabels,
): string {
  if (entry.layer === null) return CHANGE_LABEL[entry.change];
  const keycode = document?.layers.get(entry.layer)?.get(entry.keyCode);
  if (entry.change !== "removed" && keycode !== undefined)
    return describeSlots(readSlots(keycode), labels);
  return entry.layer === 0 ? "刻印どおり" : "なし";
}

function Stopped({
  reason,
  onReload,
}: {
  readonly reason: MacApplyStopped;
  readonly onReload: () => void;
}): React.JSX.Element {
  return (
    <section role="alert">
      <p>kanata の設定には触れていない。</p>
      <StoppedDetail reason={reason} onReload={onReload} />
    </section>
  );
}

function StoppedDetail({
  reason,
  onReload,
}: {
  readonly reason: MacApplyStopped;
  readonly onReload: () => void;
}): React.JSX.Element {
  switch (reason.kind) {
    case "layout-mismatch":
      return (
        <p>
          {reason.machine === null
            ? "この Mac の配列を検出できない。"
            : `この Mac は ${LAYOUT_LABEL[reason.machine]}。`}
          {LAYOUT_LABEL[reason.requested]} の設定は {LAYOUT_LABEL[reason.requested]} の Mac
          で反映する。
        </p>
      );
    case "missing":
      return (
        <p>
          <code>{reason.path}</code> が無い。
        </p>
      );
    case "digest-mismatch":
      return (
        <>
          <p>
            画面の内容と <code>{reason.path}</code> の内容が違う。Web UI
            で開いているフォルダと、サーバーが読むリポジトリが別の場所の可能性がある。
          </p>
          <Button size="small" appearance="secondary" onClick={onReload}>
            読み直す
          </Button>
        </>
      );
    case "invalid":
      return (
        <ul>
          {reason.diagnostics
            .filter((diagnostic) => diagnostic.severity === "error")
            .map((diagnostic) => (
              <li key={diagnostic.id}>
                <code>{diagnostic.code}</code> {diagnostic.message}
              </li>
            ))}
        </ul>
      );
    case "kanata-missing":
      return <p>kanata が見つからない。nix run github:salan70/keysync#install で入れる。</p>;
    case "check-failed":
      return (
        <>
          <p>kanata --check が通らない。</p>
          <pre className="code-block">{reason.output}</pre>
        </>
      );
    case "unreachable":
      return <p>サーバーに接続できない。just ui を起動する。</p>;
    case "rejected":
      return <p>サーバーがリクエストを拒否した: {reason.reason}</p>;
    case "failed":
      return <p>{reason.message}</p>;
  }
}

function Result({
  outcome,
  onReload,
}: {
  readonly outcome: MacApplyOutcome;
  readonly onReload: () => void;
}): React.JSX.Element {
  switch (outcome.kind) {
    case "applied":
      return (
        <section role="status" aria-live="polite">
          {outcome.reloaded ? (
            <p className="ok">
              <Icon name="check" /> kanata が新しい設定を読み直した。
            </p>
          ) : (
            <p className="bad">
              kanata が常駐していないので、まだ効いていない。ターミナルで just mac service install
              を実行して登録する。
            </p>
          )}
          {outcome.backup === null ? null : (
            <p className="hint">
              反映前の設定は <code>{outcome.backup}</code> に控えた。
            </p>
          )}
        </section>
      );
    case "verify-failed":
      return (
        <section role="alert">
          <h3 className="section-title bad">
            <Icon name="error" /> 書き込んだ内容を読み直すと一致しなかった
          </h3>
          <Restore backup={outcome.backup} />
        </section>
      );
    case "reload-failed":
      return (
        <section role="alert">
          <h3 className="section-title bad">
            <Icon name="warning" /> 書き込みは完了した。kanata の読み直しに失敗した
          </h3>
          <p>書き込みは巻き戻していない。kanata のログを確かめる。</p>
          {outcome.output === "" ? null : <pre className="code-block">{outcome.output}</pre>}
          <Restore backup={outcome.backup} />
        </section>
      );
    default:
      return (
        <section role="alert">
          <StoppedDetail reason={outcome} onReload={onReload} />
          {outcome.kind === "failed" ? (
            <p className="hint">
              書き込みの途中で失敗した場合も、反映前の設定は keysync/backups/ に控えてある。
            </p>
          ) : null}
        </section>
      );
  }
}

function Restore({ backup }: { readonly backup: string | null }): React.JSX.Element {
  return (
    <p className="hint">
      {backup === null ? (
        "反映前の設定は無かった。"
      ) : (
        <>
          元に戻すには <code>{backup}</code> を kanata の設定ファイルへコピーし、もう一度反映する。
        </>
      )}
    </p>
  );
}
