import { useState } from "react";
import {
  targetKeyOf,
  type EditTarget,
  type Selection,
  type SlotId,
  type TargetKey,
} from "../types.ts";

/**
 * 編集の現在地。編集対象と、対象ごとの layer・選択、編集欄で変えている枠を持つ。
 *
 * Mac の layer 番号空間は Vial と別なので、対象を切り替えても互いの現在地を上書きしない（ADR 0025）。
 */
export function useCursor(): {
  readonly target: EditTarget;
  readonly setTarget: (target: EditTarget) => void;
  readonly key: TargetKey;
  readonly layer: number;
  readonly setLayer: (layer: number) => void;
  readonly setLayerOf: (key: TargetKey, layer: number) => void;
  readonly selection: Selection | undefined;
  readonly setSelection: (selection: Selection | undefined) => void;
  readonly slot: SlotId;
  readonly setSlot: (slot: SlotId) => void;
} {
  const [target, setTarget] = useState<EditTarget>({ kind: "cornix" });
  const [layers, setLayers] = useState<Readonly<Record<TargetKey, number>>>({
    cornix: 0,
    ansi: 0,
    jis: 0,
  });
  const [selections, setSelections] = useState<Readonly<Record<TargetKey, Selection | undefined>>>({
    cornix: undefined,
    ansi: undefined,
    jis: undefined,
  });
  const [slot, setSlot] = useState<SlotId>("tap");
  const key = targetKeyOf(target);

  function setLayerOf(targetKey: TargetKey, layer: number): void {
    setLayers((current) => ({ ...current, [targetKey]: layer }));
  }

  return {
    target,
    setTarget: (next) => {
      setTarget(next);
      setSlot("tap");
    },
    key,
    layer: layers[key],
    setLayer: (layer) => setLayerOf(key, layer),
    setLayerOf,
    selection: selections[key],
    // 選び直したら「押す」に戻す。前のキーの枠のまま文字を打って、2 回押しを変えてしまわないためである。
    setSelection: (selection) => {
      setSelections((current) => ({ ...current, [key]: selection }));
      setSlot("tap");
    },
    slot,
    setSlot,
  };
}
