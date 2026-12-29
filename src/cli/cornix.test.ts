import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseDefinition } from "../core/definition/parse.ts";
import { parseVil } from "../core/vil/parse.ts";
import { MockHidDevice, type MockResponder } from "../device/mock.ts";
import { baselineMockOptions, createVialResponder } from "../device/mock-vial.ts";
import {
  applyCornix,
  cornixCommand,
  planCornix,
  readCornixDesired,
  withCornixSession,
} from "./cornix.ts";
import { main, type ParsedArgs } from "./main.ts";

const FIXTURES = join(import.meta.dirname, "../../fixtures/cornix-lp");
const DEFINITION = join(FIXTURES, "vial-definition-v1.12.json");
const WRITES = [0x05, 0x0f, 0x13, 0x0a, 0x0b, 0x06, 0x15];

function isWrite(request: Uint8Array): boolean {
  if (request[0] !== 0xfe) return WRITES.includes(request[0] ?? 0);
  return (
    request[1] === 0x04 ||
    request[1] === 0x0b ||
    (request[1] === 0x0d && [0x02, 0x04].includes(request[2] ?? 0))
  );
}

/** baseline を持つ偽の Cornix LP。つなぎ直しても、書いた値は残る。 */
async function fakeCornix(wrap: (respond: MockResponder) => MockResponder = (respond) => respond) {
  const baseline = parseVil(await readFile(join(FIXTURES, "baseline.vil"), "utf8"));
  const definition = parseDefinition(await readFile(DEFINITION, "utf8"));
  const bytes = new Uint8Array(await readFile(`${DEFINITION}.xz`));
  const respond = wrap(createVialResponder(baselineMockOptions(baseline, definition, bytes)));
  const writes: number[][] = [];
  return {
    writes,
    open: async () =>
      new MockHidDevice((request) => {
        if (isWrite(request)) writes.push([...request.slice(0, 6)]);
        return respond(request);
      }),
  };
}

/** baseline の左上 2 キーを変えた workspace。 */
async function workspace(edit: (vil: string) => string = editTwoKeys): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "keysync-cornix-cli-"));
  const vil = join(root, "desired.vil");
  await writeFile(vil, edit(await readFile(join(FIXTURES, "baseline.vil"), "utf8")));
  const imported = await capture(() =>
    main(["import", "vil", vil, "--definition", DEFINITION, "--workspace", root]),
  );
  strictEqual(imported.code, 0, imported.text);
  return root;
}

function setKeys(text: string, keys: readonly string[]): string {
  const vil = JSON.parse(text);
  keys.forEach((key, col) => (vil.layout[0][0][col] = key));
  // uid は 64 bit で、JSON.parse では丸まる。元の表記を戻す。
  const uid = /"uid":\s*(\d+)/.exec(text)?.[1] ?? "";
  return JSON.stringify(vil).replace(/"uid":[^,]+/, `"uid":${uid}`);
}
function editTwoKeys(text: string): string {
  return setKeys(text, ["KC_F13", "KC_F14"]);
}

async function capture(run: () => Promise<number>): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const { log, error } = console;
  console.log = (text: string) => lines.push(text);
  console.error = (text: string) => lines.push(text);
  try {
    return { code: await run(), text: lines.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

async function cornix(
  root: string,
  device: Awaited<ReturnType<typeof fakeCornix>>,
  words: string[],
  options: Omit<ParsedArgs, "_"> = {},
) {
  const { code, text } = await capture(() =>
    cornixCommand(root, { _: words, ...options }, device.open),
  );
  return { code, out: JSON.parse(text) };
}

async function backups(root: string): Promise<readonly string[]> {
  return await readdir(join(root, "keysync/backups")).catch(() => []);
}

test("diff は実機との差分だけを出し、書かず、控えも作らない", async () => {
  const root = await workspace();
  const device = await fakeCornix();
  const { code, out } = await cornix(root, device, ["diff"]);
  strictEqual(code, 0);
  strictEqual(out.changed, 2);
  strictEqual(out.entries[0].after, "KC_F13");
  match(out.entries[0].place, /左手 1 段目/);
  strictEqual(out.fingerprint, undefined);
  deepStrictEqual(device.writes, []);
  deepStrictEqual(await backups(root), []);
});

test("apply は確認するまで書かず、同じ fingerprint を渡すと差分だけを書く", async () => {
  const root = await workspace();
  const device = await fakeCornix();
  const planned = await cornix(root, device, ["apply"]);
  strictEqual(planned.code, 0);
  strictEqual(device.writes.length, 0);
  ok((await backups(root)).includes("latest.vil"));

  const applied = await cornix(root, device, ["apply"], { confirm: planned.out.fingerprint });
  strictEqual(applied.code, 0);
  deepStrictEqual(applied.out.applied, { kind: "completed", verified: 2, remaining: 0 });
  deepStrictEqual(
    device.writes.map((write) => write.slice(0, 4)),
    [
      [0x05, 0, 0, 0],
      [0x05, 0, 0, 1],
    ],
  );
  // 控えは書く前の状態を持つ。
  const backup = parseVil(await readFile(join(root, applied.out.backup), "utf8"));
  const baseline = parseVil(await readFile(join(FIXTURES, "baseline.vil"), "utf8"));
  deepStrictEqual(backup.layout, baseline.layout);

  // もう一度実行しても、書くものは無い。
  const again = await cornix(root, device, ["apply"], { confirm: planned.out.fingerprint });
  deepStrictEqual([again.code, again.out.changed, device.writes.length], [0, 0, 2]);
});

test("確認のあとに設定が変わったら 1 件も書かない", async () => {
  const root = await workspace();
  const device = await fakeCornix();
  const { out } = await cornix(root, device, ["apply"]);
  const path = join(root, "keymap.yaml");
  await writeFile(path, (await readFile(path, "utf8")).replace("KC_F14", "KC_F15"));
  await rejects(
    cornixCommand(root, { _: ["apply"], confirm: out.fingerprint }, device.open),
    /fingerprint が一致しない/,
  );
  await rejects(
    cornixCommand(root, { _: ["apply"], confirm: true }, device.open),
    /fingerprint が一致しない/,
  );
  deepStrictEqual(device.writes, []);
});

test("確認のあとに実機が変わったら 1 件も書かない", async () => {
  const root = await workspace();
  const { out } = await cornix(root, await fakeCornix(), ["apply"]);
  const other = await workspace((text) => setKeys(text, ["KC_F20"]));
  const device = await fakeCornix();
  const plan = await cornix(other, device, ["apply"]);
  await cornix(other, device, ["apply"], { confirm: plan.out.fingerprint });
  strictEqual(device.writes.length, 1);
  await rejects(
    cornixCommand(root, { _: ["apply"], confirm: out.fingerprint }, device.open),
    /fingerprint が一致しない/,
  );
  strictEqual(device.writes.length, 1);
});

test("応答があっても読み直した値が違えば、残りを書かずに止める", async () => {
  const root = await workspace();
  // 応答だけ返し、書いた値を捨てる機器。
  const device = await fakeCornix(
    (respond) => (request) => (isWrite(request) ? new Uint8Array(32) : respond(request)),
  );
  const { out } = await cornix(root, device, ["apply"]);
  const applied = await cornix(root, device, ["apply"], { confirm: out.fingerprint });
  strictEqual(applied.code, 1);
  strictEqual(applied.out.applied.kind, "aborted");
  strictEqual(applied.out.applied.verified, 0);
  strictEqual(device.writes.length, 1);
});

test("途中で切れたら確かめた件数だけを返し、やり直すと残りの差分だけになる", async () => {
  const root = await workspace();
  let current: MockHidDevice | undefined;
  let cut = true;
  const device = await fakeCornix((respond) => (request) => {
    if (cut && isWrite(request) && request[3] === 1) {
      queueMicrotask(() => current?.disconnect());
      return undefined;
    }
    return respond(request);
  });
  const open = async (): Promise<MockHidDevice> => (current = await device.open());
  const { out } = await cornix(root, { ...device, open }, ["apply"]);
  const applied = await cornix(root, { ...device, open }, ["apply"], { confirm: out.fingerprint });
  strictEqual(applied.code, 1);
  deepStrictEqual([applied.out.applied.kind, applied.out.applied.verified], ["aborted", 1]);
  match(applied.out.next, /差分を取り直す/);

  cut = false;
  strictEqual((await cornix(root, device, ["diff"])).out.changed, 1);
});

test("warning は承認するまで止め、承認は workspace に残る", async () => {
  // 入ると戻れない layer は warning になる。
  const root = await workspace((text) => setKeys(text, ["TO(9)"]));
  const device = await fakeCornix();
  const blocked = await cornix(root, device, ["apply"]);
  strictEqual(blocked.code, 1);
  strictEqual(blocked.out.fingerprint, undefined);
  const [warning] = blocked.out.diagnostics;
  deepStrictEqual([warning.severity, warning.acknowledged], ["warning", false]);

  strictEqual((await cornix(root, device, ["acknowledge", warning.id])).code, 0);
  const planned = await cornix(root, device, ["apply"]);
  strictEqual(planned.out.diagnostics[0].acknowledged, true);
  ok(planned.out.fingerprint);
  deepStrictEqual(device.writes, []);
});

test("書き込む前の状態を目標にすると、同じ経路で元に戻せる", async () => {
  const root = await workspace();
  const device = await fakeCornix();
  const desired = await readCornixDesired(root);
  await withCornixSession(device.open, async (session) => {
    const first = await planCornix(session, desired);
    ok(first.plan);
    strictEqual(
      (await applyCornix(session, first.plan, first.plan.fingerprint, desired)).kind,
      "completed",
    );
    const before = { ...desired, document: first.read.document, rules: [] };
    const back = await planCornix(session, before);
    ok(back.plan);
    deepStrictEqual(await applyCornix(session, back.plan, back.plan.fingerprint, before), {
      kind: "completed",
      verified: 2,
      remaining: 0,
    });
  });
});

test("配列セットの workspace でも、使っているセットとの差分を出す", async () => {
  const root = await workspace();
  strictEqual((await capture(() => main(["profile", "import", "--workspace", root]))).code, 0);
  const { out } = await cornix(root, await fakeCornix(), ["diff"]);
  deepStrictEqual([out.profile, out.changed], ["main", 2]);
});

test("利用者のルールの error は書き込みを止める", async () => {
  const root = await workspace();
  strictEqual((await capture(() => main(["profile", "import", "--workspace", root]))).code, 0);
  await writeFile(join(root, "rules.ts"), "これは TypeScript ではない");
  const device = await fakeCornix();
  const { code, out } = await cornix(root, device, ["apply"]);
  strictEqual(code, 1);
  strictEqual(out.diagnostics[0].severity, "error");
  strictEqual(out.fingerprint, undefined);
  deepStrictEqual(await backups(root), []);
  strictEqual(device.writes.length, 0);
});
