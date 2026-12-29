import type { ReactNode } from "react";
import { keepFocus } from "../keep-focus.ts";
import type { SaveState } from "../save-state.ts";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

/** 保存できなかったときだけ出す帯。直す操作を一緒に置く。 */
export function SaveAlert({
  state,
  path,
  onRetry,
  onReload,
}: {
  readonly state: SaveState;
  readonly path: string;
  readonly onRetry: () => void;
  readonly onReload: () => void;
}): React.JSX.Element | null {
  if (state.kind !== "error" && state.kind !== "conflict") return null;
  const conflict = state.kind === "conflict";
  return (
    <div className="save-alert" role="alert" data-save={state.kind}>
      <Icon name={conflict ? "warning" : "error"} />
      <p>
        {conflict ? (
          <>
            <code>{path}</code>{" "}
            がほかで変更されたため、保存できない。読み直すと、保存前の変更は消える。
          </>
        ) : (
          <>
            <code>{path}</code> に保存できない。{state.message}
          </>
        )}
      </p>
      <Button size="small" appearance="secondary" onClick={conflict ? onReload : onRetry}>
        {conflict ? "読み直す" : "もう一度保存"}
      </Button>
    </div>
  );
}

/** 知らせの置き場。盤面の上に重ね、出ても消えても画面の並びを動かさない。操作の結果は少しの間だけ出す。 */
export function Notices({
  message,
  onClose,
  children,
}: {
  readonly message: string | undefined;
  readonly onClose: () => void;
  /** 消えない知らせ。 */
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <div className="notices" onMouseDown={keepFocus}>
      {children}
      <div role="status" aria-live="polite">
        {message === undefined ? null : (
          <div className="toast" key={message}>
            <p>{message}</p>
            <button type="button" className="toast-close" aria-label="閉じる" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
