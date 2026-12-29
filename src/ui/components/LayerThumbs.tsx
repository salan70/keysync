import { useRef } from "react";
import type { BoardCell } from "../board-cells.ts";
import { keepFocus } from "../keep-focus.ts";
import { MiniBoard } from "./Board.tsx";
import { layerColor } from "./layer-color.ts";

/** 縮小図の幅（px）。盤面の幅に対する比で各キーの大きさが決まる。 */
const THUMB_WIDTH = 104;

export interface LayerThumb {
  readonly layer: number;
  readonly cells: readonly BoardCell[];
  /** 利用者が付けた名前か、そこへ移るキー。 */
  readonly caption: string;
}

/**
 * レイヤーの縮小図。切り替えと、全体の見渡しを兼ねる。
 *
 * 移る手段の無いレイヤーは畳み、下のボタンで出す。Mac ではボタンが新しいレイヤーを作る。
 */
export function LayerThumbs({
  thumbs,
  layer,
  selectedId,
  onLayer,
  more,
}: {
  readonly thumbs: readonly LayerThumb[];
  readonly layer: number;
  readonly selectedId: string | undefined;
  readonly onLayer: (layer: number) => void;
  readonly more: { readonly label: string; readonly onClick: () => void } | undefined;
}): React.JSX.Element {
  const radios = useRef(new Map<number, HTMLButtonElement>());

  function onKeyDown(event: React.KeyboardEvent, index: number): void {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const next = thumbs[(index + step + thumbs.length) % thumbs.length];
    if (step === 0 || next === undefined) return;
    event.preventDefault();
    onLayer(next.layer);
    radios.current.get(next.layer)?.focus();
  }

  return (
    <nav className="thumbs" aria-label="レイヤー" onMouseDown={keepFocus}>
      <div className="thumb-list" role="radiogroup" aria-label="レイヤー">
        {thumbs.map((thumb, index) => {
          const checked = thumb.layer === layer;
          return (
            <button
              key={thumb.layer}
              ref={(element) => {
                if (element === null) radios.current.delete(thumb.layer);
                else radios.current.set(thumb.layer, element);
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={`レイヤー ${thumb.layer}、${thumb.caption}`}
              tabIndex={checked ? 0 : -1}
              data-layer={thumb.layer}
              className={["thumb", layerColor(thumb.layer)].filter(Boolean).join(" ")}
              onClick={() => onLayer(thumb.layer)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              <span className="thumb-name">
                <strong>{thumb.layer}</strong>
                <span>{thumb.caption}</span>
              </span>
              <MiniBoard
                cells={thumb.cells}
                width={THUMB_WIDTH}
                selectedId={checked ? selectedId : undefined}
              />
            </button>
          );
        })}
      </div>
      {more === undefined ? null : (
        <button type="button" className="thumb-more" onClick={more.onClick}>
          {more.label}
        </button>
      )}
    </nav>
  );
}
