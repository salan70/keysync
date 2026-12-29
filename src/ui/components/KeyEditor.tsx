import { useState, type RefObject } from "react";
import type { createKeycodeTable } from "../../core/keycode/table.ts";
import { MODIFIERS, modifiersOf, type Modifier } from "../../core/keycode/modifiers.ts";
import {
  keyModifiers,
  pickKey,
  toggleHoldModifier,
  toggleKeyModifier,
  type KeyHold,
  type KeySlots,
} from "../../core/model/key-slots.ts";
import { EMPTY_LABELS, type WorkspaceLabels } from "../../workspace/labels.ts";
import { holdText, type BoardCell } from "../board-cells.ts";
import { keySets } from "../keycode-catalog.ts";
import { keyText } from "../keycode-labels.ts";
import { inheritedFrom, type Shortcut } from "../shortcuts.ts";
import type { SlotId } from "../types.ts";
import { keepFocus } from "../keep-focus.ts";
import { focusBoard } from "./Board.tsx";
import { FitText } from "./FitText.tsx";
import { Icon } from "./Icon.tsx";
import { KeyDetails } from "./KeyDetails.tsx";
import { layerColor } from "./layer-color.ts";

const MODIFIER_VIEW: Readonly<
  Record<Modifier, { readonly symbol: string; readonly name: string }>
> = {
  control: { symbol: "⌃", name: "control" },
  option: { symbol: "⌥", name: "option" },
  shift: { symbol: "⇧", name: "shift" },
  command: { symbol: "⌘", name: "command" },
};

const SLOT_LABEL: Readonly<Record<SlotId, string>> = {
  tap: "押す",
  doubleTap: "2 回押す",
  tapThenHold: "押してから長押し",
};

/**
 * 選んだキーの編集欄。左で押したときのキー、右で長押しを選ぶ。
 *
 * 選べないものは出さないか、押せない理由を添える。どの keycode で保存するかは呼び出し側が決め、
 * ここは枠（`KeySlots`）だけを扱う。
 */
export function KeyEditor({
  headingRef,
  cell,
  slot,
  onSlot,
  multiTap,
  holdable,
  supports,
  supportsSlots,
  layer,
  allLayers,
  shortcuts,
  labels,
  table,
  canFallThrough,
  issue,
  onChange,
  onReset,
  onRaw,
  onName,
  onClose,
}: {
  readonly headingRef: RefObject<HTMLDivElement | null>;
  readonly cell: BoardCell;
  readonly slot: SlotId;
  readonly onSlot: (slot: SlotId) => void;
  /** 2 回押しを足せるか。Tap Dance の無い Mac と、ノブでは使えない。 */
  readonly multiTap: boolean;
  /** 長押しを足せるか。ノブでは使えない。 */
  readonly holdable: boolean;
  /** 保存先で使える keycode か。 */
  readonly supports: (keycode: string) => boolean;
  /** 枠の組み合わせを保存できるか。 */
  readonly supportsSlots: (slots: KeySlots) => boolean;
  /** いまのレイヤー。長押しの行き先に並べるが、選べない。 */
  readonly layer: number;
  readonly allLayers: readonly number[];
  /** 名前を付けたショートカット。 */
  readonly shortcuts: readonly Shortcut[];
  readonly labels: WorkspaceLabels;
  readonly table: ReturnType<typeof createKeycodeTable> | undefined;
  /** 「下のレイヤーと同じ」を選べるか。 */
  readonly canFallThrough: boolean;
  /** このキーの診断。 */
  readonly issue: string | undefined;
  readonly onChange: (slots: KeySlots) => void;
  /** 割り当てを外して刻印どおりに戻す。Mac だけにある。 */
  readonly onReset: (() => void) | undefined;
  readonly onRaw: (keycode: string) => void;
  /** 表示名を変える。Cornix だけにある。 */
  readonly onName: ((name: string) => void) | undefined;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [setId, setSetId] = useState("letters");
  const [detailsOf, setDetailsOf] = useState<string | undefined>();
  const { slots } = cell;
  const current = slots[slot];
  const sets = keySets(allLayers, supports, shortcuts);
  const set = sets.find((candidate) => candidate.id === setId) ?? sets[0];
  const details = detailsOf === cell.id;
  const text = (keycode: string | undefined): string => {
    if (keycode === undefined) return "なし";
    if (keycode === "KC_TRNS") return "下と同じ";
    const { main, sub } = keyText(keycode, labels, table);
    return sub === undefined ? main : `${main} ${sub}`;
  };
  const assign = (keycode: string | undefined): void => onChange({ ...slots, [slot]: keycode });
  const held = keyModifiers(current);
  const usesMultiTap = slots.doubleTap !== undefined || slots.tapThenHold !== undefined;
  const slotIds: readonly SlotId[] = !multiTap
    ? ["tap"]
    : usesMultiTap || slot === "tapThenHold"
      ? ["tap", "doubleTap", "tapThenHold"]
      : ["tap", "doubleTap"];

  return (
    <section
      className="editor"
      aria-label={`${cell.place}の編集`}
      onMouseDown={keepFocus}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="editor-press" ref={headingRef} tabIndex={-1}>
        <div className="editor-head">
          <div className="slots" role="radiogroup" aria-label="変える動作">
            {slotIds.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={slot === id}
                data-slot={id}
                className="slot-chip"
                onClick={() => onSlot(id)}
              >
                {slots[id] === undefined && id !== "tap" ? (
                  `＋ ${SLOT_LABEL[id]}`
                ) : (
                  <>
                    {cell.turn === undefined ? SLOT_LABEL[id] : "回す"}{" "}
                    <strong>{text(slots[id])}</strong>
                  </>
                )}
              </button>
            ))}
          </div>
          <span className="spacer" />
          {!canFallThrough || slot !== "tap" || current === "KC_TRNS" ? null : (
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                onChange({
                  tap: "KC_TRNS",
                  hold: undefined,
                  doubleTap: undefined,
                  tapThenHold: undefined,
                })
              }
            >
              下のレイヤーと同じ
            </button>
          )}
          {onReset === undefined ? null : (
            <button type="button" className="text-btn" onClick={onReset}>
              刻印どおりに戻す
            </button>
          )}
          {current === undefined ? null : (
            <button type="button" className="text-btn" onClick={() => assign(undefined)}>
              {slot === "tap" ? "なしにする" : "外す"}
            </button>
          )}
          <div className="toggles" role="group" aria-label="組み合わせる修飾キー">
            {MODIFIERS.map((modifier) => {
              const next =
                current === undefined ? undefined : toggleKeyModifier(current, modifier, supports);
              const { symbol, name } = MODIFIER_VIEW[modifier];
              return (
                <button
                  key={modifier}
                  type="button"
                  className="toggle"
                  aria-pressed={held.includes(modifier)}
                  aria-label={`${name} を組み合わせる`}
                  title={`${name} を組み合わせる`}
                  disabled={next === undefined || !supportsSlots({ ...slots, [slot]: next })}
                  onClick={() => assign(next)}
                >
                  {symbol}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="slot-chip"
            aria-pressed={details}
            data-details
            onClick={() => {
              setDetailsOf(details ? undefined : cell.id);
              if (details) focusBoard();
            }}
          >
            詳細
          </button>
        </div>
        {details ? (
          <KeyDetails cell={cell} labels={labels} onRaw={onRaw} onName={onName} />
        ) : (
          <div className="picker">
            <div className="picker-sets" role="tablist" aria-label="キーの種類">
              {sets.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`set-${id}`}
                  aria-selected={set?.id === id}
                  aria-controls="picker-keys"
                  className="picker-set"
                  onClick={() => setSetId(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div
              className="picker-keys"
              id="picker-keys"
              role="tabpanel"
              aria-labelledby={set === undefined ? undefined : `set-${set.id}`}
            >
              {set?.rows.map((row, rowIndex) => (
                <div className="picker-row" key={rowIndex}>
                  {row.label === undefined ? null : (
                    <span className="picker-label">{row.label}</span>
                  )}
                  {row.entries.map((entry, index) =>
                    "keycode" in entry && entry.shortcut !== undefined ? (
                      <button
                        key={entry.keycode}
                        type="button"
                        data-keycode={entry.keycode}
                        className="pk is-shortcut"
                        style={{ flexGrow: 1 }}
                        aria-pressed={current === entry.keycode}
                        title={`${entry.shortcut.description}（${keyText(entry.keycode, EMPTY_LABELS, table).main}）`}
                        onClick={() => assign(entry.keycode)}
                      >
                        <span className="shortcut-name">{entry.shortcut.label}</span>
                        <small>{keyText(entry.keycode, EMPTY_LABELS, table).main}</small>
                      </button>
                    ) : "keycode" in entry ? (
                      <button
                        key={entry.keycode}
                        type="button"
                        data-keycode={entry.keycode}
                        className="pk"
                        style={{ flexGrow: entry.u ?? 1 }}
                        aria-pressed={current === entry.keycode}
                        aria-label={text(entry.keycode)}
                        title={entry.keycode}
                        onClick={() =>
                          assign(
                            pickKey(inheritedFrom(current, shortcuts), entry.keycode, supports),
                          )
                        }
                      >
                        <FitText className="keycap-main">
                          {set.id === "layers"
                            ? entry.keycode.replace(/^\w+\((\d+)\)$/, "$1")
                            : text(entry.keycode)}
                        </FitText>
                      </button>
                    ) : (
                      <span key={`gap-${index}`} style={{ flexGrow: entry.u }} />
                    ),
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {holdable ? (
        <HoldSection
          slots={slots}
          labels={labels}
          layer={layer}
          layers={allLayers.filter((number) => number > 0)}
          supportsSlots={supportsSlots}
          issue={issue}
          onChange={onChange}
        />
      ) : null}
    </section>
  );
}

function HoldSection({
  slots,
  labels,
  layer: current,
  layers,
  supportsSlots,
  issue,
  onChange,
}: {
  readonly slots: KeySlots;
  readonly labels: WorkspaceLabels;
  readonly layer: number;
  readonly layers: readonly number[];
  readonly supportsSlots: (slots: KeySlots) => boolean;
  readonly issue: string | undefined;
  readonly onChange: (slots: KeySlots) => void;
}): React.JSX.Element {
  const { hold } = slots;
  const held = hold?.kind === "modifiers" ? modifiersOf(hold.wrapper) : [];
  // 「下のレイヤーと同じ」は 1 つのキーではないので、長押しと組み合わせずに置き換える。
  const base: KeySlots = slots.tap === "KC_TRNS" ? { ...slots, tap: undefined } : slots;
  const allowed = (next: KeyHold | undefined): boolean => supportsSlots({ ...base, hold: next });
  const set = (next: KeyHold | undefined): void => onChange({ ...base, hold: next });

  return (
    <div className="editor-hold">
      <div className="editor-head">
        <h2>長押し</h2>
        {hold === undefined ? null : (
          <>
            <span className="hold-value">{holdText(hold, labels, true)}</span>
            <button
              type="button"
              className="text-btn"
              data-hold-clear
              onClick={() => set(undefined)}
            >
              外す
            </button>
          </>
        )}
      </div>
      <div className="hold-grid" role="group" aria-label="長押しの修飾キー">
        {MODIFIERS.map((modifier) => {
          const next = toggleHoldModifier(hold, modifier);
          const { symbol, name } = MODIFIER_VIEW[modifier];
          return (
            <button
              key={modifier}
              type="button"
              className="toggle"
              data-hold={modifier}
              aria-pressed={held.includes(modifier)}
              aria-label={`長押しで ${name}`}
              title={`長押しで ${name}`}
              disabled={next === undefined || !allowed(next ?? undefined)}
              onClick={() => set(next ?? undefined)}
            >
              {symbol}
            </button>
          );
        })}
      </div>
      {layers.length === 0 ? null : (
        <>
          <h3 id="hold-layers">レイヤーに移る</h3>
          <div className="hold-grid is-layers" role="group" aria-labelledby="hold-layers">
            {layers.map((layer) => {
              const checked = hold?.kind === "layer" && hold.layer === layer;
              const next: KeyHold = { kind: "layer", layer };
              return (
                <button
                  key={layer}
                  type="button"
                  className={`toggle ${layerColor(layer)}`}
                  data-hold-layer={layer}
                  aria-pressed={checked}
                  aria-label={`長押しで ${holdText(next, labels, true)}`}
                  title={layer === current ? "いまのレイヤー" : holdText(next, labels, true)}
                  disabled={layer === current || !allowed(next)}
                  onClick={() => set(checked ? undefined : next)}
                >
                  {layer}
                </button>
              );
            })}
          </div>
        </>
      )}
      {issue === undefined ? null : (
        <p className="editor-issue">
          <Icon name="warning" /> {issue}
        </p>
      )}
    </div>
  );
}
