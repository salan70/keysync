import { useEffect, useState } from "react";
import { keycodeLabel, type WorkspaceLabels } from "../../workspace/labels.ts";
import type { BoardCell } from "../board-cells.ts";
import { Button } from "./Button.tsx";

/** 詳細。一覧に無い keycode の直接入力と、このキーに出す名前。 */
export function KeyDetails({
  cell,
  labels,
  onRaw,
  onName,
}: {
  readonly cell: BoardCell;
  readonly labels: WorkspaceLabels;
  readonly onRaw: (keycode: string) => void;
  readonly onName: ((name: string) => void) | undefined;
}): React.JSX.Element {
  const saved = cell.keycode ?? "";
  const savedName = cell.keycode === undefined ? "" : (keycodeLabel(labels, cell.keycode) ?? "");
  const [raw, setRaw] = useState(saved);
  const [name, setName] = useState(savedName);

  useEffect(() => {
    setRaw(saved);
    setName(savedName);
  }, [saved, savedName]);

  return (
    <div className="key-details">
      <p className="muted">{cell.place}</p>
      <form
        className="field"
        onSubmit={(event) => {
          event.preventDefault();
          if (raw.trim() !== "" && raw.trim() !== saved) onRaw(raw.trim());
        }}
      >
        <label htmlFor="key-raw">keycode を直接入力</label>
        <div className="field-row">
          <input
            id="key-raw"
            data-keymap-editor
            autoFocus
            value={raw}
            placeholder="KC_A"
            spellCheck={false}
            onChange={(event) => setRaw(event.target.value)}
          />
          <Button size="small" appearance="secondary" type="submit">
            割り当てる
          </Button>
        </div>
      </form>
      {onName === undefined ? null : (
        <form
          className="field"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() !== savedName) onName(name.trim());
          }}
        >
          <label htmlFor="key-name">盤面に出す名前</label>
          <div className="field-row">
            <input
              id="key-name"
              value={name}
              placeholder="例: スクショ"
              onChange={(event) => setName(event.target.value)}
            />
            <Button size="small" appearance="secondary" type="submit">
              名前を付ける
            </Button>
          </div>
          <p className="hint">同じ keycode のキーすべてに出る。空にすると元の表示へ戻る。</p>
        </form>
      )}
    </div>
  );
}
