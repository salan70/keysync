import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon.tsx";

export type PanelSize = "window" | "full";

/**
 * 「⋯」から開く作業パネル。native の `<dialog>` を `showModal()` で画面中央に開き、全画面へ広げられる。
 *
 * Esc、×、背景の押下でいつでも閉じられる。途中で閉じられない 「反映」の modal とはここで区別する。
 * 開いている間は背後が inert になるため、閉じた後の focus の移動は呼び出し側が閉じた描画の後で行う。
 */
export function PanelDialog({
  id,
  title,
  subtitle,
  size,
  onSize,
  onClose,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly size: PanelSize;
  readonly onSize: (size: PanelSize) => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (!dialog.open) dialog.showModal();
    headingRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const full = size === "full";
  return (
    <dialog
      ref={dialogRef}
      className={`sheet ${full ? "is-full" : "is-window"}`}
      data-panel-dialog={id}
      aria-labelledby="sheet-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // 背景（dialog 自身）を押したら閉じる。中身の余白では閉じない。
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header className="sheet-head">
        <h2 id="sheet-title" ref={headingRef} tabIndex={-1}>
          {title}
          <small>{subtitle}</small>
        </h2>
        <span className="spacer" />
        <button
          type="button"
          className="sheet-btn"
          aria-pressed={full}
          onClick={() => onSize(full ? "window" : "full")}
        >
          <Icon name={full ? "collapse" : "expand"} /> {full ? "元の大きさに戻す" : "全画面で表示"}
        </button>
        <button type="button" className="sheet-btn" data-close onClick={onClose}>
          <Icon name="close" /> 閉じる <kbd>Esc</kbd>
        </button>
      </header>
      <div className="sheet-body">{children}</div>
    </dialog>
  );
}
