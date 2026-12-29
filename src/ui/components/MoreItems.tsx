import type { ThemePreference } from "../theme.ts";
import type { PanelId } from "../types.ts";

export const USER_GUIDE_URL =
  "https://github.com/salan70/keysync/blob/main/docs/user-guide/web-ui.md";

/** 「⋯」から開く画面。毎回は使わない作業だけを置く。 */
export const PANELS: readonly {
  readonly id: PanelId;
  readonly label: string;
  /** 使えるキーボード。省略時は両方。 */
  readonly only?: "cornix" | "mac";
}[] = [
  { id: "files", label: "保存した配列・読み書き" },
  { id: "overview", label: "全レイヤーの一覧・印刷", only: "cornix" },
  { id: "behaviors", label: "同時押し・2 回押し・判定時間", only: "cornix" },
  { id: "typing", label: "打鍵テスト", only: "mac" },
  { id: "device", label: "接続・バックアップ", only: "cornix" },
  { id: "device", label: "判定時間・適用先", only: "mac" },
  { id: "validation", label: "検査の結果" },
];

/** 「⋯」の中身。 */
export function MoreItems({
  kind,
  onOpen,
  theme,
  onTheme,
}: {
  readonly kind: "cornix" | "mac";
  readonly onOpen: (panel: PanelId) => void;
  readonly theme: ThemePreference;
  readonly onTheme: (theme: ThemePreference) => void;
}): React.JSX.Element {
  return (
    <>
      {PANELS.filter(({ only }) => only === undefined || only === kind).map(({ id, label }) => (
        <button
          key={id}
          type="button"
          className="more-item"
          data-panel={id}
          onClick={() => onOpen(id)}
        >
          {label}
        </button>
      ))}
      <ThemeSelect theme={theme} onTheme={onTheme} />
      <a className="more-item" href={USER_GUIDE_URL} target="_blank" rel="noreferrer">
        使い方
      </a>
    </>
  );
}

export function ThemeSelect({
  theme,
  onTheme,
}: {
  readonly theme: ThemePreference;
  readonly onTheme: (theme: ThemePreference) => void;
}): React.JSX.Element {
  return (
    <label className="more-item theme">
      画面の明るさ
      <select value={theme} onChange={(event) => onTheme(event.target.value as ThemePreference)}>
        <option value="system">Mac に合わせる</option>
        <option value="light">明るい</option>
        <option value="dark">暗い</option>
      </select>
    </label>
  );
}
