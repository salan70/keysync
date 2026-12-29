import type { DiagnosticSubject } from "../core/validation/types.ts";
import type { Selection } from "./types.ts";

/** Cornix LP の matrix は、row 0〜3 が左手、4〜7 が右手で、col 0 がいちばん外側（ADR 0002）。 */
const ROWS_PER_HAND = 4;

/** キーの位置を、手元で数えられる言葉にする。 */
export function cornixPlaceName(row: number, col: number): string {
  const hand = row < ROWS_PER_HAND ? "左手" : "右手";
  return `${hand} ${(row % ROWS_PER_HAND) + 1} 段目、外から ${col + 1} 番目`;
}

/** 押しても文字が出ないキーの短い呼び名。 */
export function cornixPlaceShortName(row: number, col: number): string {
  const side = row < ROWS_PER_HAND ? "左" : "右";
  if (row % ROWS_PER_HAND === ROWS_PER_HAND - 1) return col >= 3 ? `${side}親指` : `${side}下`;
  return col === 0 ? `${side}端` : `${side}手`;
}

export function knobName(index: number, direction: "ccw" | "cw"): string {
  return `${index === 0 ? "左" : "右"}のノブを${direction === "ccw" ? "左" : "右"}へ回す`;
}

/** 選択の鍵。layer をまたいで同じ位置を指す。 */
export function selectionId(selection: Selection): string {
  switch (selection.kind) {
    case "key":
      return `${selection.row},${selection.col}`;
    case "encoder":
      return `knob,${selection.index},${selection.direction}`;
    case "macKey":
      return selection.keyCode;
  }
}

/** 診断と差分の対象を文言にする。 */
export function subjectLabel(subject: DiagnosticSubject): string {
  switch (subject.kind) {
    case "key":
      return `レイヤー ${subject.layer}、${cornixPlaceName(subject.row, subject.col)}`;
    case "encoder":
      return `レイヤー ${subject.layer}、${knobName(subject.index, subject.direction)}`;
    case "layer":
      return `レイヤー ${subject.layer}`;
    case "document":
      return "設定全体";
    case "tapDance":
      return `Tap Dance ${subject.index}`;
    case "combo":
      return `同時押し ${subject.index}`;
    case "macro":
      return `マクロ ${subject.index}`;
    case "setting":
      return `設定 ${subject.qsid}`;
    case "field":
      return subject.name;
    case "macKey":
      return `レイヤー ${subject.layer}、${subject.keyCode}`;
  }
}
