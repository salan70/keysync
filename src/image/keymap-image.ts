/**
 * 配列を 1 枚の SVG にする純関数。
 *
 * キーの文字、レイヤーの色、位置は Web UI の盤面と同じ `BoardCell` から描く。
 */

import { boardMetrics, type BoardMetrics } from "../render/geometry.ts";
import { type BoardCell, holdText, layerEntrances } from "../ui/board-cells.ts";
import { keyText } from "../ui/keycode-labels.ts";
import type { WorkspaceLabels } from "../workspace/labels.ts";
import type { Lettering } from "./lettering.ts";
import type { ImageColors } from "./theme.ts";

/** `overview` は全レイヤーを 1 つの盤面に重ね、`layers` はレイヤーごとの盤面を縦に並べる。 */
export const IMAGE_VIEWS = ["overview", "layers"] as const;
export type ImageView = (typeof IMAGE_VIEWS)[number];

export interface ImageLayer {
  readonly number: number;
  readonly cells: readonly BoardCell[];
}

/** 画像 1 枚に描く、キーボード 1 台ぶんの配列。 */
export interface KeymapPicture {
  readonly title: string;
  readonly labels: WorkspaceLabels;
  /** 使うレイヤーだけを番号順に並べる。先頭が、ふだんのレイヤー。 */
  readonly layers: readonly ImageLayer[];
}

interface Pen {
  readonly colors: ImageColors;
  readonly letters: Lettering;
}

/** 1u の大きさ。 */
const UNIT = 100;
const GAP = 8;
const KEY = UNIT - GAP;
const MARGIN = 48;
const PANEL_PADDING = 32;
const HEADER = 72;

/** 重ねた図でレイヤーの文字を置く隅。左右の並びがレイヤー番号の順になる。 */
const CORNERS = [
  { name: "左上", right: false, bottom: false },
  { name: "右上", right: true, bottom: false },
  { name: "左下", right: false, bottom: true },
  { name: "右下", right: true, bottom: true },
] as const;

export function drawKeymap(
  picture: KeymapPicture,
  view: ImageView,
  colors: ImageColors,
  letters: Lettering,
): string {
  const pen = { colors, letters };
  return view === "overview" ? drawOverview(picture, pen) : drawLayers(picture, pen);
}

function drawLayers(picture: KeymapPicture, pen: Pen): string {
  const { colors, letters } = pen;
  const metrics = boardMetrics(picture.layers.flatMap(({ cells }) => cells.map((c) => c.shape)));
  const board = { width: metrics.width * UNIT, height: metrics.height * UNIT };
  const panel = {
    width: board.width + PANEL_PADDING * 2,
    height: HEADER + board.height + PANEL_PADDING * 2,
  };
  const entrances = layerEntrances(picture.layers.map(({ cells }) => cells));
  const top = MARGIN + HEADER;
  const body = picture.layers.map(({ number, cells }, index) => {
    const y = top + index * (panel.height + PANEL_PADDING);
    const color = colors.layers.get(number);
    const ink = color === undefined ? colors.ink : colors.onLayer;
    const headerY = y + PANEL_PADDING + 20;
    const x = MARGIN + PANEL_PADDING;
    // 左右の ⌘ のように呼び名が同じなら、どのキーか分からないので出さない。色で見分ける。
    const found = entrances.get(number);
    const entrance =
      [...entrances.values()].filter((name) => name === found).length === 1 ? found : undefined;
    const name = layerTitle(number, picture.labels);
    const nameWidth = letters.measure(name) * 40;
    return [
      rect(MARGIN, y, panel.width, panel.height, 28, color ?? colors.empty),
      letters.draw(name, { x, y: headerY, size: 40, fill: ink, anchor: "start" }),
      index === 0 || entrance === undefined
        ? ""
        : letters.draw(`切り替え: ${entrance}`, {
            x: x + nameWidth + 28,
            y: headerY + 3,
            size: 24,
            fill: ink,
            anchor: "start",
          }),
      cells
        .map((cell) =>
          drawKey(cell, metrics, x, y + PANEL_PADDING + HEADER, pen, (box) =>
            fullText(cell, box, picture.labels, pen),
          ),
        )
        .join(""),
    ].join("");
  });
  const height =
    top + picture.layers.length * (panel.height + PANEL_PADDING) - PANEL_PADDING + MARGIN;
  return svg(panel.width + MARGIN * 2, height, picture.title, colors, [
    letters.draw(picture.title, {
      x: MARGIN,
      y: MARGIN + 20,
      size: 48,
      fill: colors.ink,
      anchor: "start",
    }),
    ...body,
  ]);
}

function drawOverview(picture: KeymapPicture, pen: Pen): string {
  const { colors, letters } = pen;
  const [base, ...upper] = picture.layers;
  if (base === undefined) throw new Error("描くレイヤーが無い");
  const metrics = boardMetrics(base.cells.map((cell) => cell.shape));
  const corners = upper.slice(0, CORNERS.length).map((layer, index) => ({
    number: layer.number,
    // 添字は CORNERS の長さで切ってある。
    corner: CORNERS[index]!,
    cells: new Map(layer.cells.map((cell) => [cell.id, cell])),
  }));
  const top = MARGIN + HEADER + 24;
  const width = metrics.width * UNIT + MARGIN * 2;

  let x = MARGIN + letters.measure(picture.title) * 48 + 56;
  const legend = corners.map(({ number, corner }) => {
    const text = `${corner.name} ${layerTitle(number, picture.labels)}`;
    const pillWidth = letters.measure(text) * 26 + 36;
    const part =
      rect(x, MARGIN, pillWidth, 44, 12, colors.layers.get(number) ?? colors.empty) +
      letters.draw(text, {
        x: x + pillWidth / 2,
        y: MARGIN + 22,
        size: 26,
        fill: colors.layers.has(number) ? colors.onLayer : colors.ink,
      });
    x += pillWidth + 16;
    return part;
  });
  const omitted = upper.slice(CORNERS.length).map(({ number }) => number);
  if (omitted.length > 0) {
    legend.push(
      letters.draw(`レイヤー ${omitted.join("、")} は省略`, {
        x,
        y: MARGIN + 22,
        size: 24,
        fill: colors.mutedInk,
        anchor: "start",
      }),
    );
  }

  const keys = base.cells.map((cell) =>
    drawKey(cell, metrics, MARGIN, top, pen, (box) => {
      // ノブは小さく、札を置くと文字が隠れる。レイヤーごとの図で見せる。
      const tagged = cell.turn === undefined ? corners : [];
      const tags = tagged.flatMap(({ number, corner, cells }) => {
        const over = cells.get(cell.id);
        // 下のレイヤーと同じ動作は、重ねても情報が増えない。
        if (over === undefined || over.main === "" || over.look !== "assigned") return [];
        if (over.keycode === cell.keycode) return [];
        return [drawTag(over.main, number, corner, box, pen)];
      });
      return fullText(cell, box, picture.labels, pen, true) + tags.join("");
    }),
  );
  return svg(width, top + metrics.height * UNIT + MARGIN, picture.title, colors, [
    letters.draw(picture.title, {
      x: MARGIN,
      y: MARGIN + 22,
      size: 48,
      fill: colors.ink,
      anchor: "start",
    }),
    ...legend,
    ...keys,
  ]);
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly ink: string;
  readonly subInk: string;
}

function drawKey(
  cell: BoardCell,
  metrics: BoardMetrics,
  left: number,
  top: number,
  { colors }: Pen,
  content: (box: Box) => string,
): string {
  const { shape } = cell;
  const at = (x: number, y: number): readonly [number, number] => [
    left + (x - metrics.minX) * UNIT,
    top + (y - metrics.minY) * UNIT,
  ];
  const [x, y] = at(shape.x, shape.y);
  const width = shape.width * UNIT - GAP;
  const height = shape.height * UNIT - GAP;
  const blank = cell.main === "" || cell.look === "transparent";
  const layer = cell.layer === undefined ? undefined : colors.layers.get(cell.layer);
  const box: Box = {
    x,
    y,
    width,
    height,
    fill: layer ?? colors.key,
    ink:
      layer !== undefined
        ? colors.onLayer
        : cell.look === "original"
          ? colors.mutedInk
          : colors.ink,
    subInk: layer === undefined ? colors.mutedInk : colors.onLayer,
  };
  const [originX, originY] = at(shape.rotationX, shape.rotationY);
  const rotate =
    shape.rotationAngle === 0
      ? ""
      : ` transform="rotate(${shape.rotationAngle} ${originX} ${originY})"`;
  const face = `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${cell.turn === undefined ? 14 : height / 2}" fill="${box.fill}" fill-opacity="${blank ? 0.35 : 1}" stroke="${colors.ink}" stroke-opacity="${blank ? 0.08 : 0.16}" stroke-width="2"/>`;
  return `<g${rotate}>${face}${content(box)}</g>`;
}

/** キーの文字。押す、長押し、2 回押し、押してから長押しを上から並べる。 */
function fullText(
  cell: BoardCell,
  box: Box,
  labels: WorkspaceLabels,
  { letters }: Pen,
  /** 四隅に札がある図では、中央に収まる押すと長押しだけを出す。 */
  crowded = false,
): string {
  if (cell.look === "transparent" || cell.main === "") return "";
  const { slots } = cell;
  const more = !crowded && cell.look !== "original";
  const hold = slots.hold === undefined ? undefined : holdText(slots.hold, labels);
  const role = slots.tap === undefined ? undefined : keyText(slots.tap, labels).sub;
  const subs = [
    hold === cell.main || cell.look === "original" ? undefined : (hold ?? role),
    slots.doubleTap === undefined || !more
      ? undefined
      : `2回 ${keyText(slots.doubleTap, labels).main}`,
    slots.tapThenHold === undefined || !more
      ? undefined
      : `押して長押し ${keyText(slots.tapThenHold, labels).main}`,
  ].filter((sub) => sub !== undefined);
  const center = box.x + box.width / 2;
  const middle = box.y + box.height / 2;
  const maxWidth = box.width - 14;
  if (cell.turn !== undefined) {
    const text = `${cell.turn === "ccw" ? "左回し" : "右回し"} `;
    return (
      letters.draw(text, { x: center, y: middle - 15, size: 15, fill: box.subInk }) +
      letters.draw(cell.main, { x: center, y: middle + 10, size: 24, fill: box.ink, maxWidth })
    );
  }
  const mainSize = crowded ? 30 : 40;
  const lineHeight = 22;
  const start = middle - (subs.length * (crowded ? 6 : lineHeight)) / 2;
  return [
    letters.draw(cell.main, { x: center, y: start, size: mainSize, fill: box.ink, maxWidth }),
    ...subs.map((sub, index) =>
      letters.draw(sub, {
        x: center,
        y: start + mainSize / 2 + 8 + index * lineHeight,
        size: crowded ? 16 : 19,
        fill: box.subInk,
        maxWidth,
      }),
    ),
  ].join("");
}

/** 重ねた図の隅に置く、レイヤーの色の札。 */
function drawTag(
  text: string,
  layer: number,
  corner: (typeof CORNERS)[number],
  box: Box,
  { colors, letters }: Pen,
): string {
  const size = 18;
  const height = 24;
  const width = Math.max(height, Math.min(letters.measure(text) * size + 10, KEY / 2 - 3));
  const x = corner.right ? box.x + box.width - width - 2 : box.x + 2;
  const y = corner.bottom ? box.y + box.height - height - 2 : box.y + 2;
  return (
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="${colors.layers.get(layer) ?? colors.empty}" stroke="${colors.key}" stroke-width="2"/>` +
    letters.draw(text, {
      x: x + width / 2,
      y: y + height / 2,
      size,
      fill: colors.layers.has(layer) ? colors.onLayer : colors.ink,
      maxWidth: width - 8,
    })
  );
}

function layerTitle(layer: number, labels: WorkspaceLabels): string {
  const name = labels.layers.get(layer);
  return name === undefined ? `レイヤー ${layer}` : `${layer} ${name}`;
}

function rect(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: string,
): string {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}"/>`;
}

function svg(
  width: number,
  height: number,
  title: string,
  colors: ImageColors,
  body: readonly string[],
): string {
  const size = `${Math.ceil(width)} ${Math.ceil(height)}`;
  const name = title.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size}" role="img">`,
    `<title>${name}</title>`,
    `<rect width="100%" height="100%" fill="${colors.background}"/>`,
    ...body,
    "</svg>\n",
  ].join("\n");
}
