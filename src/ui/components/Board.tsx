import { useRef } from "react";
import {
  boardMetrics,
  boardSize,
  keyBox,
  type BoardScale,
  type KeyBox,
} from "../../render/geometry.ts";
import type { BoardCell } from "../board-cells.ts";
import { cellSubjectKey } from "../board-cells.ts";
import { moveKey } from "../key-navigation.ts";
import { typedKeycode } from "../typed-key.ts";
import type { Selection } from "../types.ts";
import { KEYMAP_BOARD_SCALE, useStageScale } from "../use-board-scale.ts";
import { FitText } from "./FitText.tsx";
import { Icon } from "./Icon.tsx";
import { layerColor, LOOK_CLASS } from "./layer-color.ts";

const DIAGNOSTIC_TEXT = { error: "エラーあり", warning: "警告あり" } as const;

function boxStyle(box: KeyBox): React.CSSProperties {
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    transform: box.angle === 0 ? undefined : `rotate(${box.angle}deg)`,
    transformOrigin: box.angle === 0 ? undefined : `${box.originX}px ${box.originY}px`,
  };
}

function capStyle(box: KeyBox, scale: BoardScale): React.CSSProperties {
  return {
    ...boxStyle(box),
    ["--cap-font" as string]: `${Math.max(10, Math.round(scale.unit * 0.27))}px`,
    ["--cap-sub-font" as string]: `${Math.max(9, Math.round(scale.unit * 0.19))}px`,
  };
}

/** 盤面の選択中のキー（無ければ最初のキー）へ focus を移す。 */
export function focusBoard(): void {
  const board = document.querySelector("[data-board]");
  const selected = board?.querySelector<HTMLElement>('[aria-pressed="true"]');
  (selected ?? board?.querySelector<HTMLElement>('[tabindex="0"]'))?.focus();
}

/**
 * 選んで編集する大きい盤面。Cornix LP と Mac で同じ部品を使う。
 *
 * 座標は `src/render/geometry.ts` だけから投影する。編集欄の高さは固定なので、キーを選んでも盤面は動かない。
 * 矢印で隣のキーへ移り、Enter で編集欄へ入り、Esc で選択をやめる。
 * 選んでいるキーの上で文字を打つと、そのキーを割り当てる。
 */
export function Board({
  cells,
  layer,
  name,
  selectedId,
  onSelect,
  onEnter,
  onClose,
  onType,
  diffKeys,
  diagnosticMarks,
}: {
  readonly cells: readonly BoardCell[];
  readonly layer: number;
  readonly name: string;
  readonly selectedId: string | undefined;
  readonly onSelect: (selection: Selection) => void;
  readonly onEnter: () => void;
  readonly onClose: () => void;
  readonly onType: (keycode: string) => void;
  readonly diffKeys: ReadonlySet<string>;
  readonly diagnosticMarks: ReadonlyMap<string, "error" | "warning">;
}): React.JSX.Element {
  const metrics = boardMetrics(cells.map((cell) => cell.shape));
  const { ref, scale } = useStageScale(metrics, KEYMAP_BOARD_SCALE);
  const size = boardSize(metrics, scale);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const entries = cells.map((cell) => ({ cell, physical: cell.shape }));
  const focusableId = cells.some((cell) => cell.id === selectedId) ? selectedId : cells[0]?.id;

  function onKeyDown(event: React.KeyboardEvent, cell: BoardCell): void {
    if (event.key === "Enter") {
      event.preventDefault();
      if (cell.id !== selectedId) onSelect(cell.selection);
      onEnter();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key.startsWith("Arrow")) {
      const current = entries.find((entry) => entry.cell.id === cell.id);
      const next = current === undefined ? undefined : moveKey(entries, current, event.key);
      if (next === undefined) return;
      event.preventDefault();
      onSelect(next.cell.selection);
      buttons.current.get(next.cell.id)?.focus();
      return;
    }
    if (cell.id !== selectedId || event.repeat) return;
    const keycode = typedKeycode(event);
    if (keycode === undefined) return;
    event.preventDefault();
    onType(keycode);
  }

  return (
    <section className="stage" aria-label="盤面" ref={ref}>
      <div
        className="board"
        data-board
        role="group"
        aria-label={`${name}、レイヤー ${layer}。矢印で移動、Enter で編集欄へ、文字を打つと割り当て`}
        style={{ width: `${size.width}px`, height: `${size.height}px` }}
      >
        {cells.map((cell) => {
          const subject = cellSubjectKey(cell, layer);
          const diff = subject !== undefined && diffKeys.has(subject);
          const mark = subject === undefined ? undefined : diagnosticMarks.get(subject);
          const selected = cell.id === selectedId;
          return (
            <button
              key={cell.id}
              ref={(element) => {
                if (element === null) buttons.current.delete(cell.id);
                else buttons.current.set(cell.id, element);
              }}
              type="button"
              data-key={cell.id}
              className={[
                "key",
                LOOK_CLASS[cell.look],
                cell.turn === undefined ? "" : "is-knob",
                layerColor(cell.layer),
                selected ? "is-selected" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={capStyle(keyBox(cell.shape, metrics, scale), scale)}
              tabIndex={cell.id === focusableId ? 0 : -1}
              aria-pressed={selected}
              aria-label={`${cell.description}${diff ? "、反映前の変更あり" : ""}${mark === undefined ? "" : `、${DIAGNOSTIC_TEXT[mark]}`}`}
              title={cell.description}
              onClick={() => onSelect(cell.selection)}
              onKeyDown={(event) => onKeyDown(event, cell)}
            >
              {cell.turn === undefined ? null : (
                <Icon name={cell.turn === "ccw" ? "rotate-ccw" : "rotate-cw"} />
              )}
              <FitText className="keycap-main">{cell.main}</FitText>
              {cell.sub === undefined ? null : (
                <FitText as="small" className="keycap-sub">
                  {cell.sub}
                </FitText>
              )}
              {diff ? <span className="key-diff" aria-hidden="true" /> : null}
              {mark === undefined ? null : (
                <span
                  className={mark === "error" ? "key-diag is-error" : "key-diag"}
                  aria-hidden="true"
                >
                  {mark === "error" ? "×" : "!"}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** 文字を出さない縮小図。キーの有無と、レイヤーへ移るキーの色だけを見せる。 */
export function MiniBoard({
  cells,
  width,
  selectedId,
}: {
  readonly cells: readonly BoardCell[];
  /** 図の幅（px）。 */
  readonly width: number;
  readonly selectedId: string | undefined;
}): React.JSX.Element {
  const metrics = boardMetrics(cells.map((cell) => cell.shape));
  const scale: BoardScale = { unit: metrics.width === 0 ? 0 : width / metrics.width, gap: 1 };
  const size = boardSize(metrics, scale);
  return (
    <span
      className="mini-board"
      aria-hidden="true"
      style={{ width: `${size.width}px`, height: `${size.height}px` }}
    >
      {cells
        .filter((cell) => cell.turn === undefined)
        .map((cell) => (
          <i
            key={cell.id}
            className={[
              LOOK_CLASS[cell.look],
              layerColor(cell.layer),
              cell.id === selectedId ? "is-selected" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={boxStyle(keyBox(cell.shape, metrics, scale))}
          />
        ))}
    </span>
  );
}
