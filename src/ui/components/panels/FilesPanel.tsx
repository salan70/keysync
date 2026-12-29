import { useState } from "react";
import type { IconStyle } from "../../icon-style.ts";
import { canSaveVariant, variantNameProblem } from "../../keymap-variant-view.ts";
import type { KeymapVariantsView } from "../../state/use-keymap-variants.ts";
import { Button } from "../Button.tsx";
import { Icon } from "../Icon.tsx";

const ICON_STYLE_OPTIONS: readonly { readonly value: IconStyle; readonly label: string }[] = [
  { value: "dish", label: "凹みあり" },
  { value: "flat", label: "凹みなし" },
];

/** 保存した配列・読み書き。名前を付けた配列、.vil の読み書き、ファイルの読み直し、アイコンの見た目。 */
export function FilesPanel({
  cornixReady,
  canReload,
  onImportVil,
  onExportVil,
  onReload,
  iconStyle,
  onIconStyle,
  targetLabel,
  hasActiveFile,
  variantsView,
  variantsBlockedReason,
}: {
  readonly cornixReady: boolean;
  readonly canReload: boolean;
  readonly onImportVil: () => void;
  readonly onExportVil: () => void;
  readonly onReload: () => void;
  readonly iconStyle: IconStyle;
  readonly onIconStyle: (style: IconStyle) => void;
  /** 保持の対象。「Cornix」「Mac（ANSI）」など。 */
  readonly targetLabel: string;
  /** 適用対象のファイルを読めているか。無いときは保持できない。 */
  readonly hasActiveFile: boolean;
  readonly variantsView: KeymapVariantsView;
  /** 保存中・保存失敗で保持と切り替えを止める理由。 */
  readonly variantsBlockedReason: string | undefined;
}): React.JSX.Element {
  const [name, setName] = useState("");
  const { variants, matched, busy } = variantsView;
  const nameProblem = variantNameProblem(name);
  const canSave =
    !busy &&
    variantsBlockedReason === undefined &&
    nameProblem === undefined &&
    canSaveVariant(name, hasActiveFile);
  const saveReason = !hasActiveFile
    ? "設定を読み込めていないため保存できない。"
    : variantsBlockedReason;
  return (
    <div className="steps">
      <section className="step" data-keymap-variants>
        <h3 className="section-title">保存した配列（{targetLabel}）</h3>
        <p>
          いまの配列に名前を付けて残し、あとで切り替える。切り替えたあと「反映」を押すまで、キーボードは変わらない。
        </p>
        <p className="hint">
          {matched === undefined
            ? "いまの配列は、まだ名前を付けていない。"
            : `いまの配列は「${matched}」と同じ。`}
        </p>
        {variants.length === 0 ? (
          <p className="hint">保存した配列はない。</p>
        ) : (
          <ul className="variant-list">
            {variants.map((variant) => (
              <li key={variant.name}>
                <span className="variant-name">
                  <span>{variant.name}</span>
                  {variant.name === matched ? <span className="tag tag-on">現在</span> : null}
                </span>
                <span className="variant-actions">
                  <Button
                    size="small"
                    appearance="secondary"
                    disabled={
                      busy || variantsBlockedReason !== undefined || variant.name === matched
                    }
                    onClick={() => void variantsView.switchTo(variant.name)}
                  >
                    切り替え
                  </Button>
                  <Button
                    size="small"
                    appearance="secondary"
                    disabled={busy}
                    onClick={() => void variantsView.remove(variant.name)}
                  >
                    削除
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <form
          className="field variant-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            void variantsView.save(name).then(() => setName(""));
          }}
        >
          <label htmlFor="variant-name">名前を付けて保存</label>
          <div className="field-row">
            <input
              id="variant-name"
              value={name}
              placeholder="例: home-row"
              spellCheck={false}
              onChange={(event) => setName(event.target.value)}
            />
            <Button size="small" appearance="secondary" type="submit" disabled={!canSave}>
              保存する
            </Button>
          </div>
        </form>
        {nameProblem === undefined ? null : <p className="hint">{nameProblem}</p>}
        {saveReason === undefined ? null : <p className="hint">{saveReason}</p>}
        {variantsBlockedReason === undefined ? null : (
          <p className="hint">切り替えも同じ理由で止めている。</p>
        )}
      </section>
      <section className="step">
        <h3 className="section-title">Vial の .vil ファイル</h3>
        <p>
          読み込むと、いまの Cornix LP の配列を置き換える。書き出し先は
          keysync/generated/。どちらもキーボードには書き込まない。
        </p>
        <div className="row">
          <Button size="small" appearance="secondary" disabled={!cornixReady} onClick={onImportVil}>
            .vil を読み込む
          </Button>
          <Button size="small" appearance="secondary" disabled={!cornixReady} onClick={onExportVil}>
            .vil を書き出す
          </Button>
        </div>
        {cornixReady ? null : (
          <p className="hint">Cornix LP の設定を読み込めていないため使えない。</p>
        )}
      </section>
      <section className="step">
        <h3 className="section-title">ファイルを読み直す</h3>
        <p>ほかのエディターや AI で変えたファイルを画面に取り込む。</p>
        <Button size="small" appearance="secondary" disabled={!canReload} onClick={onReload}>
          読み直す
        </Button>
      </section>
      <section className="step">
        <h3 className="section-title">表示</h3>
        <p>アイコンのキーの天面に、淡い凹みを描くかを選ぶ。選択はこのブラウザに保存する。</p>
        <fieldset className="seg is-two" data-icon-style-setting>
          <legend>アイコン</legend>
          {ICON_STYLE_OPTIONS.map((option) => (
            <label key={option.value} className={iconStyle === option.value ? "is-on" : ""}>
              <input
                type="radio"
                name="icon-style"
                value={option.value}
                checked={iconStyle === option.value}
                onChange={() => onIconStyle(option.value)}
              />
              <span className="seg-label">
                <Icon name="keymap" size="md" iconStyle={option.value} /> {option.label}
              </span>
            </label>
          ))}
        </fieldset>
      </section>
    </div>
  );
}
