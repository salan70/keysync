/**
 * Node から Cornix LP へつなぐ境界（ADR 0064）。
 *
 * node-hid の handle を `HidDeviceLike` に合わせるだけで、送る内容は `protocol.ts` が決める。
 * native の binding は、実際につなぐときまで読まない。
 */

import {
  DeviceIoError,
  VIAL_USAGE,
  VIAL_USAGE_PAGE,
  type DefinitionDecoder,
  type HidDeviceLike,
} from "./protocol.ts";

/** node-hid のうち使う部分。test は偽物を渡す。 */
export interface NodeHid {
  devicesAsync(): Promise<readonly NodeHidInfo[]>;
  readonly HIDAsync: { open(path: string): Promise<NodeHidHandle> };
}

interface NodeHidInfo {
  readonly path?: string | undefined;
  readonly product?: string | undefined;
  readonly usagePage?: number | undefined;
  readonly usage?: number | undefined;
}

interface NodeHidHandle {
  on(event: "data", listener: (data: Uint8Array) => void): unknown;
  on(event: "error", listener: (error: unknown) => void): unknown;
  write(report: number[]): Promise<number>;
  close(): Promise<void>;
}

/**
 * Vial の collection を持つ機器を 1 台だけ開く。
 *
 * 2 台以上あれば選ばずに止める。同じキーボードを USB と BLE の両方でつないだときも 2 台に見え、
 * どちらを使うかは人が決める（ADR 0004）。
 */
export async function openNodeHid(hid?: NodeHid): Promise<HidDeviceLike> {
  const { devicesAsync, HIDAsync } = hid ?? (await import("node-hid")).default;
  const found = new Map<string, string>();
  for (const { path, product, usagePage, usage } of await devicesAsync()) {
    if (path !== undefined && usagePage === VIAL_USAGE_PAGE && usage === VIAL_USAGE)
      found.set(path, product ?? "名前なし");
  }
  const [path, ...others] = found.keys();
  if (path === undefined) {
    throw new Error("Cornix LP が見つからない。USB か Bluetooth でつなぐ");
  }
  if (others.length > 0) {
    throw new Error(
      `Vial のキーボードが ${found.size} 台見える（${[...found.values()].join("、")}）。1 台だけを、USB か Bluetooth の片方でつなぐ`,
    );
  }
  return new NodeHidTransport(await HIDAsync.open(path));
}

class NodeHidTransport implements HidDeviceLike {
  opened = true;
  private readonly handle: NodeHidHandle;
  private readonly listeners = {
    inputreport: new Set<(event: unknown) => void>(),
    disconnect: new Set<(event: unknown) => void>(),
  };

  constructor(handle: NodeHidHandle) {
    this.handle = handle;
    handle.on("data", (data) => this.emit("inputreport", { data }));
    // node-hid は切断を読み取りの error として知らせる。
    handle.on("error", (error) => {
      this.opened = false;
      this.emit("disconnect", error);
    });
  }

  /** 切断した handle は開き直さない。つなぎ直したら full read からやり直す（ADR 0004）。 */
  async open(): Promise<void> {
    if (!this.opened) throw new DeviceIoError("device が切断された", "disconnected");
  }

  async close(): Promise<void> {
    this.opened = false;
    await this.handle.close();
  }

  async sendReport(reportId: number, data: Uint8Array): Promise<void> {
    await this.handle.write([reportId, ...data]);
  }

  addEventListener(type: "inputreport" | "disconnect", listener: (event: unknown) => void): void {
    this.listeners[type].add(listener);
  }

  removeEventListener(
    type: "inputreport" | "disconnect",
    listener: (event: unknown) => void,
  ): void {
    this.listeners[type].delete(listener);
  }

  private emit(type: "inputreport" | "disconnect", event: unknown): void {
    for (const listener of this.listeners[type]) listener(event);
  }
}

/** 実機が配る xz の definition を開く。Node では CommonJS なので default から取り出す。 */
export const decodeXzInNode: DefinitionDecoder = async (compressed) => {
  const { XzReadableStream } = (await import("xz-decompress")).default;
  const stream = new XzReadableStream(new Blob([new Uint8Array(compressed)]).stream());
  return await new Response(stream).text();
};
