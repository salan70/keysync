import {
  MAC_FLOW_TAP_TERM_RANGE,
  MAC_TAPPING_TERM_RANGE,
  type MacKeyboardLayout,
} from "../../../core/mac-keymap/types.ts";
import type { RoundTripProgress } from "../../../device/protocol.ts";
import { macKeymapPath, WORKSPACE_LAYOUT } from "../../../workspace/layout.ts";
import { describeDevices, kanataDeviceText } from "../../mac-references.ts";
import type { MacWorkspaceState } from "../../mac-workspace.ts";
import { Button } from "../Button.tsx";
import { ValueField } from "./BehaviorsPanel.tsx";

export interface DeviceIdentity {
  readonly deviceUid: string;
  readonly workspaceUid: string | undefined;
  readonly deviceDigest: string | undefined;
  readonly workspaceDigest: string | undefined;
}

/**
 * 接続・バックアップ（Cornix LP）。ふだんは「反映」が接続から読み込みまで進めるので、ここは手で行うときに使う。
 */
export function CornixDevicePanel({
  connected,
  productName,
  reading,
  readAt,
  roundTrips,
  identity,
  cornixReady,
  onConnect,
  onDisconnect,
  onRead,
  onRestore,
}: {
  readonly connected: boolean;
  readonly productName: string | undefined;
  readonly reading: RoundTripProgress | undefined;
  readonly readAt: Date | undefined;
  readonly roundTrips: number;
  readonly identity: DeviceIdentity | undefined;
  readonly cornixReady: boolean;
  readonly onConnect: () => void;
  readonly onDisconnect: () => void;
  readonly onRead: () => void;
  readonly onRestore: () => void;
}): React.JSX.Element {
  return (
    <div className="steps">
      <section className="step">
        <h3 className="section-title">接続</h3>
        <p>
          {connected
            ? `${productName ?? "Cornix LP"} に接続している。`
            : "接続していない。「反映」を押すと、接続から読み込みまで続けて進む。"}
        </p>
        <div className="row">
          {connected ? (
            <>
              <Button
                size="small"
                appearance="secondary"
                disabled={reading !== undefined}
                onClick={onRead}
              >
                読み込み直す
              </Button>
              <Button size="small" appearance="quiet" onClick={onDisconnect}>
                切断
              </Button>
            </>
          ) : (
            <Button size="small" appearance="secondary" onClick={onConnect}>
              接続する
            </Button>
          )}
        </div>
        {reading !== undefined ? (
          <div role="status" aria-live="polite">
            <p>
              読み込んでいる（{reading.count}
              {reading.total === undefined ? "" : ` / ${reading.total}`} 回）
            </p>
            <progress
              max={reading.total}
              value={reading.total === undefined ? undefined : reading.count}
            />
          </div>
        ) : readAt === undefined ? null : (
          <p className="hint">
            {readAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}{" "}
            に読み込んだ（{roundTrips} 往復）。
          </p>
        )}
      </section>
      <section className="step">
        <h3 className="section-title">直前の設定に戻す</h3>
        <p>
          反映の前に控えた設定（<code>{WORKSPACE_LAYOUT.latestBackup}</code>
          ）を読み込む。キーボードには、そのあと「反映」を押すまで書き込まない。
        </p>
        <Button size="small" appearance="secondary" disabled={!cornixReady} onClick={onRestore}>
          控えを読み込む
        </Button>
        {cornixReady ? null : (
          <p className="hint">Cornix LP の設定を読み込めていないため使えない。</p>
        )}
      </section>
      {identity === undefined ? null : (
        <section className="step">
          <h3 className="section-title">機器の識別</h3>
          <dl className="kv">
            <dt>UID</dt>
            <dd>
              <code>{identity.deviceUid}</code>
              {identity.workspaceUid === undefined
                ? ""
                : identity.workspaceUid === identity.deviceUid
                  ? "（設定と一致）"
                  : `（設定は ${identity.workspaceUid}。不一致）`}
            </dd>
            <dt>definition</dt>
            <dd>
              <code>{identity.deviceDigest ?? "未取得"}</code>
              {identity.workspaceDigest === undefined
                ? ""
                : identity.workspaceDigest === identity.deviceDigest
                  ? "（設定と一致）"
                  : "（設定と不一致）"}
            </dd>
          </dl>
        </section>
      )}
    </div>
  );
}

/** 判定時間・適用先（Mac）。反映は header の「反映」だけから行う。 */
export function MacDevicePanel({
  layout,
  mac,
  onTappingTerm,
  onFlowTapTerm,
  onExportKanata,
}: {
  readonly layout: MacKeyboardLayout;
  readonly mac: MacWorkspaceState;
  /** 保存できなければ理由を返す。 */
  readonly onTappingTerm: (value: string) => string | undefined;
  /** 保存できなければ理由を返す。 */
  readonly onFlowTapTerm: (value: string) => string | undefined;
  readonly onExportKanata: () => void;
}): React.JSX.Element {
  const path = mac.kind === "ready" ? mac.path : macKeymapPath(layout);
  return (
    <div className="steps">
      <section className="step">
        <h3 className="section-title">適用先</h3>
        {mac.kind === "ready" ? (
          <p>
            {describeDevices(mac.document.devices)}{" "}
            <code>{kanataDeviceText(mac.document.devices)}</code>
          </p>
        ) : (
          <p className="muted">{path} を読み込めていない。</p>
        )}
      </section>
      <section className="step">
        <h3 className="section-title">押すと長押しの判定時間</h3>
        {mac.kind === "ready" ? (
          <>
            <ValueField
              id="mac-tapping-term"
              label={`長押しと見なすまで（ms、${MAC_TAPPING_TERM_RANGE.min}〜${MAC_TAPPING_TERM_RANGE.max}）`}
              value={String(mac.document.tappingTermMs)}
              numeric
              hint={undefined}
              onCommit={onTappingTerm}
            />
            <ValueField
              id="mac-flow-tap-term"
              label={`続けて打つときの猶予（ms、${MAC_FLOW_TAP_TERM_RANGE.min}〜${MAC_FLOW_TAP_TERM_RANGE.max}、0 で無効）`}
              value={String(mac.document.flowTapTermMs)}
              numeric
              hint={undefined}
              onCommit={onFlowTapTerm}
            />
          </>
        ) : (
          <p className="muted">{path} を読み込めていない。</p>
        )}
        <p className="hint">
          上の時間より前に離すか次のキーを押すと文字、押し続けると長押しになる（tapping
          term）。直前の文字から下の時間より短い間隔で打つと、押し続けても文字になる（flow
          tap）。「反映」で kanata に効く。
        </p>
      </section>
      <section className="step">
        <h3 className="section-title">kanata の設定</h3>
        <p>
          編集中の内容から kanata の設定を keysync/generated/ へ書き出す。error
          があると書き出さない。
        </p>
        <Button
          size="small"
          appearance="secondary"
          disabled={mac.kind !== "ready"}
          onClick={onExportKanata}
        >
          kanata の設定を書き出す
        </Button>
      </section>
    </div>
  );
}
