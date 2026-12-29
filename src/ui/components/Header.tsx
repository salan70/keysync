import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DiagnosticSummary } from "../../core/validation/types.ts";
import { keepFocus } from "../keep-focus.ts";
import type { EditTarget, TargetKey } from "../types.ts";
import { Icon } from "./Icon.tsx";
import { Logo } from "./Logo.tsx";

export type TargetLoadState = "ready" | "missing" | "legacy" | "error";

export const TARGETS: readonly {
  readonly key: TargetKey;
  readonly label: string;
  readonly target: EditTarget;
}[] = [
  { key: "cornix", label: "Cornix LP", target: { kind: "cornix" } },
  { key: "jis", label: "Mac JIS", target: { kind: "mac", layout: "jis" } },
  { key: "ansi", label: "Mac ANSI", target: { kind: "mac", layout: "ansi" } },
];

/** 使えないキーボードにだけ添える語。読み込めているものには何も足さない。 */
const STATE_NOTE: Readonly<Record<TargetLoadState, string | undefined>> = {
  ready: undefined,
  missing: "未作成",
  legacy: "移行が必要",
  error: "読込失敗",
};

/** 「反映」の状態。 */
export interface ReflectView {
  /** 反映前の変更の数。実機を読むまで分からないときは `undefined`。 */
  readonly count: number | undefined;
  /** 反映前の変更がある。 */
  readonly pending: boolean;
  readonly onReflect: () => void;
}

/** workspace を開くまでの header。 */
export function GateHeader({ children }: { readonly children?: ReactNode }): React.JSX.Element {
  return (
    <header className="header">
      <Logo />
      <strong>KeySync</strong>
      <span className="spacer" />
      {children}
    </header>
  );
}

/**
 * 常設の header。キーボードの切り替え、問題の件数（あるときだけ）、元に戻す、反映、その他。
 *
 * 保存や接続の状態は、利用者が何かをする必要があるときだけ別の場所に出す。
 */
export function Header({
  targetKey,
  targetStates,
  onTarget,
  summary,
  onIssues,
  onUndo,
  reflect,
  menu,
}: {
  readonly targetKey: TargetKey;
  readonly targetStates: Readonly<Record<TargetKey, TargetLoadState>>;
  readonly onTarget: (target: EditTarget) => void;
  readonly summary: DiagnosticSummary;
  readonly onIssues: () => void;
  /** 元に戻せる変更が無ければ `undefined`。場所は空けておき、出ても隣のボタンを動かさない。 */
  readonly onUndo: (() => void) | undefined;
  readonly reflect: ReflectView;
  /** 「⋯」の中身。引数は閉じる操作。 */
  readonly menu: (close: () => void) => ReactNode;
}): React.JSX.Element {
  const radios = useRef(new Map<TargetKey, HTMLButtonElement>());
  const issues = summary.error + summary.warning;

  function moveTarget(event: React.KeyboardEvent, index: number): void {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next = TARGETS[(index + step + TARGETS.length) % TARGETS.length];
    if (step === 0 || next === undefined) return;
    event.preventDefault();
    onTarget(next.target);
    radios.current.get(next.key)?.focus();
  }

  return (
    <header className="header">
      <div className="targets" role="radiogroup" aria-label="キーボード">
        {TARGETS.map((item, index) => {
          const note = STATE_NOTE[targetStates[item.key]];
          const checked = item.key === targetKey;
          return (
            <button
              key={item.key}
              ref={(element) => {
                if (element === null) radios.current.delete(item.key);
                else radios.current.set(item.key, element);
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-target={item.key}
              className="target"
              onClick={() => onTarget(item.target)}
              onKeyDown={(event) => moveTarget(event, index)}
            >
              {item.label}
              {note === undefined ? null : <small>{note}</small>}
            </button>
          );
        })}
      </div>
      <span className="spacer" />
      {issues === 0 ? null : (
        <button
          type="button"
          className={summary.error > 0 ? "issues is-error" : "issues"}
          data-issues
          onClick={onIssues}
        >
          <Icon name={summary.error > 0 ? "error" : "warning"} /> 確認 {issues} 件
        </button>
      )}
      <button
        type="button"
        className={onUndo === undefined ? "header-btn is-reserved" : "header-btn"}
        data-undo
        disabled={onUndo === undefined}
        onMouseDown={keepFocus}
        onClick={onUndo}
      >
        元に戻す
      </button>
      <button
        type="button"
        className={reflect.pending ? "reflect is-pending" : "reflect"}
        data-reflect
        onMouseDown={keepFocus}
        onClick={reflect.onReflect}
      >
        {reflect.count === undefined || reflect.count === 0 ? "反映" : `反映 ${reflect.count} 件`}
      </button>
      <MoreMenu>{menu}</MoreMenu>
    </header>
  );
}

/** 「⋯」。外を押すか Esc で閉じ、項目を選んだら閉じてから開く。 */
function MoreMenu({
  children,
}: {
  readonly children: (close: () => void) => ReactNode;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div
      className="more"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        className="header-btn"
        aria-label="その他"
        aria-expanded={open}
        data-more
        onClick={() => setOpen((current) => !current)}
      >
        ⋯
      </button>
      {open ? <div className="more-list">{children(() => setOpen(false))}</div> : null}
    </div>
  );
}
