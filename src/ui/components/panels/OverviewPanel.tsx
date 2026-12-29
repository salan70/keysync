import { useEffect, useRef, useState } from "react";
import type { VilDocument } from "../../../core/vil/types.ts";
import { readSlots } from "../../../core/model/key-slots.ts";
import { boardMetrics, boardSize, keyBox } from "../../../render/geometry.ts";
import type { WorkspaceLabels } from "../../../workspace/labels.ts";
import { describeSlots, type BoardCell } from "../../board-cells.ts";
import {
  buildOverviewModel,
  type OverviewLayerReference,
  type OverviewLayerReferenceSource,
} from "../../overview-model.ts";
import { cornixPlaceName, knobName } from "../../place-names.ts";
import { OVERVIEW_BOARD_SCALE, useBoardScale } from "../../use-board-scale.ts";
import { Button } from "../Button.tsx";
import { FitText } from "../FitText.tsx";
import { layerColor, LOOK_CLASS } from "../layer-color.ts";

/**
 * 全レイヤーの一覧。文字入りの盤面を並べ、名前を付け、入口のキーをたどれる。
 *
 * 出すのは layer 0 と、どこかのキーから移れる layer。残りは切り替えて出す。
 */
export function OverviewPanel({
  document,
  boards,
  labels,
  currentLayer,
  onRenameLayer,
  onOpenLayer,
  onExportSvg,
  onExportPdf,
}: {
  readonly document: VilDocument;
  readonly boards: readonly { readonly layer: number; readonly cells: readonly BoardCell[] }[];
  readonly labels: WorkspaceLabels;
  readonly currentLayer: number;
  readonly onRenameLayer: (layer: number, value: string) => void;
  readonly onOpenLayer: (layer: number) => void;
  readonly onExportSvg: () => void;
  readonly onExportPdf: () => void;
}): React.JSX.Element {
  const [showHidden, setShowHidden] = useState(false);
  const overview = buildOverviewModel(document);

  return (
    <>
      <div className="sheet-tools">
        {overview.hiddenLayers.length === 0 ? null : (
          <label className="check">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(event) => setShowHidden(event.target.checked)}
            />
            未使用の {overview.hiddenLayers.length} 枚も出す
          </label>
        )}
        <span className="spacer" />
        <Button size="small" appearance="secondary" onClick={onExportSvg}>
          レイヤー {currentLayer} を SVG で書き出す
        </Button>
        <Button size="small" appearance="secondary" onClick={onExportPdf}>
          レイヤー {currentLayer} を PDF で書き出す
        </Button>
      </div>
      <div className="ov-grid">
        {boards
          .filter(({ layer }) => showHidden || overview.visibleLayers.includes(layer))
          .map(({ layer, cells }) => (
            <LayerCard
              key={layer}
              layer={layer}
              cells={cells}
              name={labels.layers.get(layer)}
              references={overview.referencesByTarget.get(layer) ?? []}
              onRenameLayer={onRenameLayer}
              onOpenLayer={onOpenLayer}
            />
          ))}
      </div>
      {overview.tapDances.length === 0 ? null : (
        <section aria-labelledby="ov-td-title">
          <h3 id="ov-td-title" className="section-title">
            2 回押しを使うキー
          </h3>
          {overview.tapDances.map(({ index, usageCount }) => (
            <p key={index}>
              {describeSlots(readSlots(`TD(${index})`, document.tapDance), labels)}
              <span className="muted">（{usageCount} か所）</span>
            </p>
          ))}
        </section>
      )}
    </>
  );
}

function LayerCard({
  layer,
  cells,
  name,
  references,
  onRenameLayer,
  onOpenLayer,
}: {
  readonly layer: number;
  readonly cells: readonly BoardCell[];
  readonly name: string | undefined;
  readonly references: readonly OverviewLayerReference[];
  readonly onRenameLayer: (layer: number, value: string) => void;
  readonly onOpenLayer: (layer: number) => void;
}): React.JSX.Element {
  const metrics = boardMetrics(cells.map((cell) => cell.shape));
  const { ref, scale } = useBoardScale(metrics, OVERVIEW_BOARD_SCALE);
  const size = boardSize(metrics, scale);
  const [draft, setDraft] = useState(name ?? "");
  const cancelled = useRef(false);

  useEffect(() => {
    setDraft(name ?? "");
  }, [name]);

  function commit(): void {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(name ?? "");
      return;
    }
    const value = draft.trim();
    if (value !== (name ?? "")) onRenameLayer(layer, value);
  }

  return (
    <section className="ov-card" aria-label={`レイヤー ${layer}`} data-overview-layer={layer}>
      <header className="ov-head">
        <span className={["layer-badge", layerColor(layer)].filter(Boolean).join(" ")}>
          {layer}
        </span>
        <input
          className="ov-name"
          aria-label={`レイヤー ${layer} の名前`}
          value={draft}
          placeholder="名前を付ける"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              // パネル全体を閉じずに、入力だけを取り消す。
              event.preventDefault();
              event.stopPropagation();
              cancelled.current = true;
              event.currentTarget.blur();
            }
          }}
        />
        <Button size="small" appearance="quiet" onClick={() => onOpenLayer(layer)}>
          開く
        </Button>
      </header>
      <div className="ov-board-host" ref={ref}>
        <div
          className="ov-board"
          aria-hidden="true"
          style={{ width: `${size.width}px`, height: `${size.height}px` }}
        >
          {cells.map((cell) => {
            const box = keyBox(cell.shape, metrics, scale);
            return (
              <span
                key={cell.id}
                className={["mini", LOOK_CLASS[cell.look], layerColor(cell.layer)]
                  .filter(Boolean)
                  .join(" ")}
                title={cell.description}
                style={{
                  left: `${box.left}px`,
                  top: `${box.top}px`,
                  width: `${box.width}px`,
                  height: `${box.height}px`,
                  transform: box.angle === 0 ? undefined : `rotate(${box.angle}deg)`,
                  transformOrigin:
                    box.angle === 0 ? undefined : `${box.originX}px ${box.originY}px`,
                  ["--cap-font" as string]: `${Math.max(9, Math.round(scale.unit * 0.3))}px`,
                }}
              >
                <FitText className="keycap-main">{cell.main}</FitText>
              </span>
            );
          })}
        </div>
      </div>
      {layer === 0 ? null : (
        <p className="muted">
          {references.length === 0
            ? "ここへ移るキーは無い。"
            : `入口: ${references.map((reference) => entranceText(reference.source)).join("、")}`}
        </p>
      )}
    </section>
  );
}

function entranceText(source: OverviewLayerReferenceSource): string {
  const at = source.layer === undefined || source.layer === 0 ? "" : `レイヤー ${source.layer} の`;
  switch (source.kind) {
    case "key":
      return `${at}${cornixPlaceName(source.row ?? 0, source.col ?? 0)}`;
    case "encoder":
      return `${at}${knobName(source.index ?? 0, source.direction ?? "ccw")}`;
    case "tapDance":
      return "2 回押しのキー";
    case "combo":
      return `同時押し ${source.index}`;
  }
}
