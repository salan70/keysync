import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { decodeXzInNode, openNodeHid, type NodeHid } from "./node-hid.ts";
import { DeviceIoError, VialSession } from "./protocol.ts";

const VIAL = { usagePage: 0xff60, usage: 0x61, product: "Cornix" };

class FakeHandle extends EventEmitter {
  readonly written: number[][] = [];
  closed = false;
  async write(report: number[]): Promise<number> {
    this.written.push(report);
    return report.length;
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

function fakeHid(
  devices: Awaited<ReturnType<NodeHid["devicesAsync"]>>,
  handle = new FakeHandle(),
): { readonly hid: NodeHid; readonly opened: string[] } {
  const opened: string[] = [];
  const open = async (path: string): Promise<FakeHandle> => {
    opened.push(path);
    return handle;
  };
  return { hid: { devicesAsync: async () => devices, HIDAsync: { open } }, opened };
}

test("Vial の collection だけを開き、同じ path の重複は 1 台と数える", async () => {
  const { hid, opened } = fakeHid([
    { path: "keyboard", usagePage: 1, usage: 6 },
    { path: "vial", ...VIAL },
    { path: "vial", ...VIAL },
  ]);
  await openNodeHid(hid);
  deepStrictEqual(opened, ["vial"]);
});

test("0 台と 2 台以上では、どれも開かずに止める", async () => {
  await rejects(openNodeHid(fakeHid([]).hid), /見つからない/);
  const two = fakeHid([
    { path: "usb", ...VIAL },
    { path: "ble", ...VIAL },
  ]);
  await rejects(openNodeHid(two.hid), /2 台見える/);
  deepStrictEqual(two.opened, []);
});

test("report ID 0 を付けた 33 byte を送り、返った 32 byte を応答にする", async () => {
  const handle = new FakeHandle();
  const session = new VialSession(await openNodeHid(fakeHid([{ path: "v", ...VIAL }], handle).hid));
  const response = session.request([0x01, 0x02], "test");
  handle.emit("data", Buffer.alloc(32, 7));
  deepStrictEqual([...(await response)], Array(32).fill(7));
  deepStrictEqual(handle.written, [[0, 1, 2, ...Array(30).fill(0)]]);
});

test("切断したら待っている要求を失敗させ、同じ handle へは二度と送らない", async () => {
  const handle = new FakeHandle();
  const session = new VialSession(await openNodeHid(fakeHid([{ path: "v", ...VIAL }], handle).hid));
  const disconnected = (error: unknown): boolean =>
    error instanceof DeviceIoError && error.reason === "disconnected";
  const pending = rejects(session.request([0x01], "pending"), disconnected);
  handle.emit("error", new Error("could not read from HID device"));
  await pending;
  await rejects(session.request([0x01], "after"), disconnected);
  strictEqual(handle.written.length, 1);
});

test("xz の definition を Node で開ける", async () => {
  const fixture = new URL("../../fixtures/cornix-lp/vial-definition-v1.12.json", import.meta.url);
  strictEqual(
    await decodeXzInNode(new Uint8Array(await readFile(`${fixture.pathname}.xz`))),
    await readFile(fixture, "utf8"),
  );
});
