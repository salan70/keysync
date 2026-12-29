import { useEffect, useRef, type ReactNode } from "react";
import type { ApplyBodyView, ApplyDialogView, ApplyFatalView } from "../apply-dialog-view.ts";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

/**
 * Cornix LP への「反映」。読み込みとバックアップは進むだけなので 1 枚で見せ、人が決めるのは確認の 1 回だけにする。
 *
 * 表示値は `buildApplyDialogView` が作り、この部品は受け取った値を描くだけにする。
 * 書き込みを始める前はやめられ、始めた後は「中断」だけを出す。Esc は書き込み中は何もしない。
 */
export function ApplyDialog({
  view,
  onAcknowledge,
  onRetry,
  onCancel,
  onWrite,
}: {
  readonly view: ApplyDialogView;
  readonly onAcknowledge: (id: string, checked: boolean) => void;
  readonly onRetry: () => void;
  readonly onCancel: () => void;
  readonly onWrite: () => void;
}): React.JSX.Element {
  const { body } = view;
  const writing = body.kind === "writing";
  const upToDate = body.kind === "review" && view.changedCount === 0;
  return (
    <ReflectDialog
      title={titleOf(view)}
      phase={body.kind}
      onCancel={writing ? undefined : onCancel}
      footer={
        body.kind === "completed" || body.kind === "aborted" || upToDate ? (
          <CloseButton onClose={onCancel} />
        ) : (
          <>
            {writing ? (
              <Button appearance="danger" onClick={onCancel}>
                中断
              </Button>
            ) : (
              <Button appearance="quiet" onClick={onCancel}>
                やめる
              </Button>
            )}
            {body.kind === "preparing" && body.failure !== undefined ? (
              <Button onClick={onRetry}>もう一度</Button>
            ) : (
              <WriteButton onWrite={view.canWrite ? onWrite : undefined} />
            )}
          </>
        )
      }
    >
      <Body body={body} onAcknowledge={onAcknowledge} />
    </ReflectDialog>
  );
}

/**
 * 「反映する」。押せない段階でも同じ場所に置く。
 * 段階が進んだときにボタンが入れ替わり、「やめる」のつもりで書き込みを始めたり、二度押しで中断したりするのを防ぐ。
 */
export function WriteButton({
  onWrite,
}: {
  readonly onWrite: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <Button disabled={onWrite === undefined} data-write onClick={onWrite}>
      反映する
    </Button>
  );
}

/** 「閉じる」。「反映する」と同じ場所に出るので、二度押しの 2 回目では閉じない。 */
export function CloseButton({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
  return (
    <Button
      onClick={(event) => {
        if (event.detail < 2) onClose();
      }}
    >
      閉じる
    </Button>
  );
}

function titleOf({ body, changedCount }: ApplyDialogView): string {
  switch (body.kind) {
    case "preparing":
      if (body.failure !== undefined) return "反映できない";
      // 控えの保存は一瞬で終わるので、題を分けずにちらつきを防ぐ。
      return "いまの Cornix LP を確かめている";
    case "review":
      return changedCount === 0 ? "Cornix LP は最新" : `${changedCount} 件を Cornix LP に反映する`;
    case "writing":
      return `反映している（${body.verifiedCount} / ${body.operationCount} 件）`;
    case "completed":
      return `${body.verifiedCount} 件を反映した`;
    case "aborted":
      return "途中で止まった";
  }
}

function Body({
  body,
  onAcknowledge,
}: {
  readonly body: ApplyBodyView;
  readonly onAcknowledge: (id: string, checked: boolean) => void;
}): React.JSX.Element {
  switch (body.kind) {
    case "preparing":
      return body.failure === undefined ? (
        <progress
          aria-label="読み込みの進み具合"
          max={body.progress?.total}
          value={body.progress?.total === undefined ? undefined : body.progress.count}
        />
      ) : (
        <p className="bad" role="alert">
          {body.failure}
        </p>
      );
    case "review":
      return (
        <>
          {body.fatal.length === 0 ? null : <FatalList fatal={body.fatal} />}
          {body.rows.length === 0 ? null : (
            <ul className="changes" aria-label="変更">
              {body.rows.map((row) => (
                <ChangeRow
                  key={row.key}
                  subject={row.subject}
                  before={row.beforeText}
                  beforeRaw={row.beforeRaw}
                  after={row.afterText}
                  afterRaw={row.afterRaw}
                  label={row.changeLabel}
                />
              ))}
            </ul>
          )}
          {body.notationOnlyCount === 0 ? null : (
            <p className="hint">
              ほかに、動きの変わらない書き方だけの差が {body.notationOnlyCount} 件ある。
            </p>
          )}
          {body.warnings.map((warning) => (
            <label key={warning.id} className="ack">
              <input
                type="checkbox"
                checked={warning.acknowledged}
                onChange={(event) => onAcknowledge(warning.id, event.target.checked)}
              />
              <span>
                <strong>確認した: </strong>
                {warning.message}
                <small>{warning.subject}</small>
              </span>
            </label>
          ))}
          {body.rows.length === 0 && body.notationOnlyCount === 0 ? (
            <p>反映する変更はない。</p>
          ) : (
            <p className="hint">
              反映前の設定は keysync/backups/ に控える。終わるまで接続を外さない。
            </p>
          )}
        </>
      );
    case "writing":
      return (
        <div role="status" aria-live="polite">
          <progress max={Math.max(1, body.roundTripTotal)} value={body.roundTrips} />
          <p className="hint">{body.current} を書き込み、読み直して確かめている。</p>
        </div>
      );
    case "completed":
      return (
        <>
          <p className="ok">
            <Icon name="check" /> 書き込んだ値を読み直し、一致を確かめた。
          </p>
          <p className="hint">電源を切ったあとも残るかは、まだ確かめていない。</p>
          {body.failure === undefined ? null : (
            <p className="bad" role="alert">
              反映後の読み直しに失敗した。接続し直してから、もう一度「反映」を押して確かめる。
              {body.failure}
            </p>
          )}
        </>
      );
    case "aborted":
      return (
        <>
          <p className="bad" role="alert">
            {body.reason}。{body.verifiedCount} 件までは反映した。
          </p>
          <p>接続を確かめ、もう一度「反映」を押す。読み直してから、残りの変更だけを出す。</p>
        </>
      );
  }
}

/** 変更 1 件。Mac の確認でも使う。 */
export function ChangeRow({
  subject,
  before,
  beforeRaw,
  after,
  afterRaw,
  label,
}: {
  readonly subject: string;
  readonly before?: string | undefined;
  readonly beforeRaw?: string | undefined;
  readonly after: string;
  readonly afterRaw?: string | undefined;
  readonly label: string;
}): React.JSX.Element {
  return (
    <li>
      <span className="change-subject">
        {subject}
        <span className="visually-hidden">（{label}）</span>
      </span>
      {before === undefined ? null : (
        <>
          <s title={beforeRaw}>{before}</s>
          <span aria-hidden="true">→</span>
        </>
      )}
      <strong title={afterRaw}>{after}</strong>
    </li>
  );
}

function FatalList({ fatal }: { readonly fatal: readonly ApplyFatalView[] }): React.JSX.Element {
  return (
    <div className="fatal-list" role="alert">
      <strong>
        <Icon name="error" /> 先に直すところがある
      </strong>
      <ul>
        {fatal.map((diagnostic) => (
          <li key={diagnostic.id} title={diagnostic.code}>
            {diagnostic.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 「反映」の modal の枠。Cornix と Mac で同じ見た目と focus の動きにする。 */
export function ReflectDialog({
  title,
  phase,
  busy = false,
  onCancel,
  footer,
  children,
}: {
  readonly title: string;
  /** 段階の名前。変わるたびに見出しへ focus を移す。 */
  readonly phase: string;
  readonly busy?: boolean;
  /** Esc で閉じる操作。閉じられない段階では `undefined`。 */
  readonly onCancel: (() => void) | undefined;
  readonly footer: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [phase]);

  return (
    <dialog
      ref={dialogRef}
      className="apply"
      data-reflect-dialog
      data-phase={phase}
      aria-labelledby="reflect-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel?.();
      }}
    >
      <h2 id="reflect-title" ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <div className="apply-body" aria-busy={busy}>
        {children}
      </div>
      <footer className="apply-foot">{footer}</footer>
    </dialog>
  );
}
