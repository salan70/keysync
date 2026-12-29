/**
 * `keysync use` の検証。
 *
 * kanata、keyd、sudo、Cornix LP は必ず偽物を注入し、OS の判定も固定する。実物には触れない。
 */

import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseDefinition } from "../core/definition/parse.ts";
import { parseLinuxKeymapYaml } from "../core/linux-keymap/parse.ts";
import { parseMacKeymapYaml } from "../core/mac-keymap/parse.ts";
import { importProfile } from "../core/profile/import.ts";
import { EMPTY_ACTIONS } from "../core/profile/schema.ts";
import { parseVil } from "../core/vil/parse.ts";
import { MockHidDevice, type MockResponder } from "../device/mock.ts";
import { baselineMockOptions, createVialResponder } from "../device/mock-vial.ts";
import type { KanataHost, KanataReload, KanataResult } from "../kanata/node.ts";
import type { KeydHost, KeydResult } from "../linux/keyd.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import {
  loadProfileWorkspace,
  saveProfileAs,
  serializeProfile,
  setActiveProfile,
  writeImportedWorkspace,
} from "../workspace/profile-files.ts";
import { main } from "./main.ts";
import { useCommand, type UseDeps } from "./use.ts";

const FIXTURES = join(import.meta.dirname, "../../fixtures");
const CORNIX = join(FIXTURES, "cornix-lp");
const DEFINITION = join(CORNIX, "vial-definition-v1.12.json");
const OLD_CONFIG = ";; 以前の設定\n";

interface Fixture {
  readonly root: string;
  readonly config: string;
}

async function capture(run: () => Promise<number>): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const { log, error } = console;
  console.log = (text: string) => lines.push(text);
  console.error = () => {};
  try {
    return { code: await run(), text: lines.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

/** Mac と Linux の配列セット `main` と、`q` だけが違う `trial` を持つ workspace。 */
async function workspace(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "keysync-use-"));
  const store = new NodeWorkspaceStore(root);
  const read = (path: string) => readFile(join(FIXTURES, path), "utf8");
  const imported = importProfile(
    {
      "mac-jis": parseMacKeymapYaml(await read("mac-keyboard/desired.yaml")),
      "linux-jis": parseLinuxKeymapYaml(await read("linux-keyboard/desired.yaml")),
    },
    EMPTY_ACTIONS,
    ["base"],
  );
  await writeImportedWorkspace(store, { name: "main", ...imported });
  await saveProfileAs(store, "trial");
  const trial = join(root, "profiles/trial.yaml");
  const text = await readFile(trial, "utf8");
  const changed = text.replace("\nkeys:\n  base:\n", "\nkeys:\n  base:\n    q: { key: w }\n");
  ok(changed !== text);
  await writeFile(trial, changed);
  await writeFile(
    join(root, "keysync.yaml"),
    "# 使う配列\nschema: keysync/workspace@1\nprofile: main\n",
  );
  const config = join(root, "live.conf");
  await writeFile(config, OLD_CONFIG);
  return { root, config };
}

function kanata(
  options: { check?: KanataResult | null; reloads?: KanataReload[] } = {},
): KanataHost & { calls: string[] } {
  const calls: string[] = [];
  const reloads = [...(options.reloads ?? [])];
  return {
    calls,
    async check() {
      return options.check === null ? undefined : (options.check ?? { ok: true, output: "" });
    },
    async reload() {
      calls.push("reload");
      return reloads.shift() ?? { kind: "reloaded" };
    },
    reachable: async () => true,
    binary: async () => "kanata",
    keyboards: async () => [],
  };
}

function keyd(
  options: { install?: KeydResult; reloads?: KeydResult[] } = {},
): KeydHost & { calls: string[] } {
  const calls: string[] = [];
  const reloads = [...(options.reloads ?? [])];
  return {
    calls,
    check: async () => ({ ok: true, output: "" }),
    async install(source, target) {
      calls.push("install");
      if (options.install !== undefined) return options.install;
      await writeFile(target, await readFile(source, "utf8"));
      return { ok: true, output: "" };
    },
    async reload() {
      calls.push("reload");
      return reloads.shift() ?? { ok: true, output: "" };
    },
  };
}

async function use(
  { root, config }: Fixture,
  deps: UseDeps,
  name: string,
  confirm?: string,
): Promise<{ code: number; out: any }> {
  const { code, text } = await capture(() =>
    useCommand(
      root,
      {
        _: [name],
        layout: "jis",
        config,
        karabiner: join(FIXTURES, "mac-keyboard/karabiner-baseline.json"),
        ...(confirm === undefined ? {} : { confirm }),
      },
      deps,
    ),
  );
  return { code, out: text === "" ? undefined : JSON.parse(text) };
}

async function active({ root }: Fixture): Promise<string> {
  const { text } = await capture(() => main(["profile", "list", "--workspace", root]));
  return JSON.parse(text).active;
}

test("確認の前は差分だけを出し、確認すると反映してから指定を変える", async () => {
  const fixture = await workspace();
  const host = kanata();
  const deps: UseDeps = { platform: "darwin", kanataHost: host };

  const planned = await use(fixture, deps, "trial");
  strictEqual(planned.code, 0);
  strictEqual(planned.out.from, "main");
  strictEqual(planned.out.targets[0].device, "mac-jis");
  strictEqual(planned.out.targets[0].changed, true);
  deepStrictEqual(planned.out.others, [{ device: "linux-jis", changed: true }]);
  match(planned.out.confirm, /^keysync use trial .*--confirm use-v1-[0-9a-f]{16}$/);
  strictEqual(await readFile(fixture.config, "utf8"), OLD_CONFIG);
  strictEqual(await active(fixture), "main");

  const applied = await use(fixture, deps, "trial", planned.out.fingerprint);
  strictEqual(applied.code, 0);
  strictEqual(applied.out.active, "trial");
  deepStrictEqual(host.calls, ["reload"]);
  strictEqual(await active(fixture), "trial");
  strictEqual(
    await readFile(join(fixture.root, "keysync.yaml"), "utf8"),
    "# 使う配列\nschema: keysync/workspace@1\nprofile: trial\n",
  );

  // `mac diff` から見ても、切り替えた配列セットが反映済みになっている。
  const { text } = await capture(() =>
    main(
      ["mac", "diff", "--workspace", fixture.root, "--layout", "jis", "--config", fixture.config],
      { kanataHost: host },
    ),
  );
  strictEqual(JSON.parse(text).changed, false);
});

test("Mac の読み直しに失敗したら元の設定へ戻し、指定は変えない", async () => {
  const fixture = await workspace();
  const host = kanata({ reloads: [{ kind: "failed", output: "bad" }] });
  const deps: UseDeps = { platform: "darwin", kanataHost: host };
  const { out } = await use(fixture, deps, "trial");
  const result = await use(fixture, deps, "trial", out.fingerprint);
  strictEqual(result.code, 1);
  strictEqual(result.out.active, "main");
  strictEqual(result.out.restored[0].ok, true);
  deepStrictEqual(host.calls, ["reload", "reload"]);
  strictEqual(await readFile(fixture.config, "utf8"), OLD_CONFIG);
  strictEqual(await active(fixture), "main");
});

test("指定を書けなければ、反映した設定を元へ戻す", async () => {
  const fixture = await workspace();
  const host = kanata();
  const pointer = join(fixture.root, "keysync.yaml");
  const breaking: KanataHost = {
    ...host,
    async reload() {
      // 反映している間に、書き込めない状態にする。
      if (host.calls.length === 0) {
        await rm(pointer);
        await mkdir(pointer);
      }
      return await host.reload();
    },
  };
  const deps: UseDeps = { platform: "darwin", kanataHost: breaking };
  const { out } = await use(fixture, deps, "trial");
  await rejects(use(fixture, deps, "trial", out.fingerprint));
  deepStrictEqual(host.calls, ["reload", "reload"]);
  strictEqual(await readFile(fixture.config, "utf8"), OLD_CONFIG);
});

test("Linux は keyd の読み直しに失敗したら backup から戻す", async () => {
  const fixture = await workspace();
  const host = keyd({ reloads: [{ ok: false, output: "bad" }] });
  const deps: UseDeps = { platform: "linux", keydHost: host };
  const { out } = await use(fixture, deps, "trial");
  strictEqual(out.targets[0].device, "linux-jis");
  const result = await use(fixture, deps, "trial", out.fingerprint);
  strictEqual(result.code, 1);
  strictEqual(result.out.restored[0].ok, true);
  deepStrictEqual(host.calls, ["install", "reload", "install", "reload"]);
  strictEqual(await readFile(fixture.config, "utf8"), OLD_CONFIG);
  strictEqual(await active(fixture), "main");

  const retried = await use(fixture, deps, "trial", out.fingerprint);
  strictEqual(retried.code, 0);
  strictEqual(await active(fixture), "trial");
});

test("sudo を断ったときは、戻すための sudo をもう一度求めない", async () => {
  const fixture = await workspace();
  const host = keyd({ install: { ok: false, output: "sudo" } });
  const deps: UseDeps = { platform: "linux", keydHost: host };
  const { out } = await use(fixture, deps, "trial");
  strictEqual((await use(fixture, deps, "trial", out.fingerprint)).code, 1);
  deepStrictEqual(host.calls, ["install"]);
  strictEqual(await active(fixture), "main");
});

test("確認した後に配列か OS の設定が変わっていれば反映しない", async () => {
  const fixture = await workspace();
  const host = kanata();
  const deps: UseDeps = { platform: "darwin", kanataHost: host };
  const { out } = await use(fixture, deps, "trial");
  await writeFile(fixture.config, ";; 別の設定\n");
  await rejects(use(fixture, deps, "trial", out.fingerprint), /fingerprint が一致しない/);
  deepStrictEqual(host.calls, []);
  strictEqual(await active(fixture), "main");
});

test("検査が通らない、kanata が無い、配列セットが無いときは切り替えない", async () => {
  const fixture = await workspace();
  const cases: [string, KanataHost][] = [
    ["trial", kanata({ check: { ok: false, output: "bad" } })],
    ["trial", kanata({ check: null })],
    ["missing", kanata()],
  ];
  for (const [name, kanataHost] of cases) {
    await rejects(use(fixture, { platform: "darwin", kanataHost }, name));
  }
  strictEqual(await active(fixture), "main");
});

test("対象の機器が無いマシンでは指定だけを変え、同じ名前なら反映し直す", async () => {
  const fixture = await workspace();
  const elsewhere: UseDeps = { platform: "freebsd" };
  const planned = await use(fixture, elsewhere, "trial");
  deepStrictEqual(planned.out.targets, []);
  strictEqual((await use(fixture, elsewhere, "trial", planned.out.fingerprint)).code, 0);
  strictEqual(await active(fixture), "trial");

  // 指定を Git で受け取った別のマシンは、同じ名前で自分のキーボードへ反映する。
  const host = kanata();
  const deps: UseDeps = { platform: "darwin", kanataHost: host };
  const again = await use(fixture, deps, "trial");
  strictEqual(again.out.targets[0].changed, true);
  strictEqual((await use(fixture, deps, "trial", again.out.fingerprint)).code, 0);
  deepStrictEqual(host.calls, ["reload"]);
});

test("今の配列セットが壊れていても、別の配列セットへ移れる", async () => {
  const fixture = await workspace();
  await writeFile(join(fixture.root, "profiles/main.yaml"), "broken: true\n");
  const deps: UseDeps = { platform: "darwin", kanataHost: kanata() };
  const { out } = await use(fixture, deps, "trial");
  deepStrictEqual(out.others, [{ device: "linux-jis", changed: null }]);
  strictEqual((await use(fixture, deps, "trial", out.fingerprint)).code, 0);
  strictEqual(await active(fixture), "trial");
});

test("ルールは、今のセットではなく切り替え先のセットに当てる", async () => {
  const fixture = await workspace();
  await writeFile(
    join(fixture.root, "rules.ts"),
    `import { assigned, defineRules } from "keysync/rules";
export default defineRules([
  { name: "q", severity: "error", check: assigned(["q"], { layer: "base" }) },
]);`,
  );
  const deps: UseDeps = { platform: "darwin", kanataHost: kanata() };
  await rejects(use(fixture, deps, "trial"), /error がある/);
  strictEqual(await active(fixture), "main");

  // 違反のあるセットを使っていても、違反の無いセットへは移れる。
  await setActiveProfile(new NodeWorkspaceStore(fixture.root), "trial");
  const { out } = await use(fixture, deps, "main");
  strictEqual((await use(fixture, deps, "main", out.fingerprint)).code, 0);
  strictEqual(await active(fixture), "main");
});

/** baseline のままの偽の Cornix LP。書いた値は、つなぎ直しても残る。 */
async function fakeCornix(wrap: (respond: MockResponder) => MockResponder = (respond) => respond) {
  const vil = parseVil(await readFile(join(CORNIX, "baseline.vil"), "utf8"));
  const definition = parseDefinition(await readFile(DEFINITION, "utf8"));
  const bytes = new Uint8Array(await readFile(`${DEFINITION}.xz`));
  const respond = wrap(createVialResponder(baselineMockOptions(vil, definition, bytes)));
  const keys: number[][] = [];
  return {
    keys,
    open: async () =>
      new MockHidDevice((request) => {
        if (request[0] === 0x05) keys.push([...request.slice(1, 6)]);
        return respond(request);
      }),
  };
}

/** Cornix LP と Mac の配列セット。`trial` は両方の `q` が違う。 */
async function workspaceWithCornix(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "keysync-use-cornix-"));
  await writeFile(
    join(root, "mac-keyboard.jis.yaml"),
    await readFile(join(FIXTURES, "mac-keyboard/desired.yaml"), "utf8"),
  );
  for (const argv of [
    ["import", "vil", join(CORNIX, "baseline.vil"), "--definition", DEFINITION],
    ["profile", "import"],
    ["profile", "save", "trial"],
  ]) {
    const { code, text } = await capture(() => main([...argv, "--workspace", root]));
    strictEqual(code, 0, text);
  }
  const store = new NodeWorkspaceStore(root);
  const { profile } = await loadProfileWorkspace(store, "trial");
  profile.keys.base = { ...profile.keys.base, q: { key: "f13" } };
  for (const section of Object.values(profile.devices)) delete section?.keys?.base?.q;
  await writeFile(join(root, "profiles/trial.yaml"), serializeProfile(profile));
  const config = join(root, "live.conf");
  await writeFile(config, OLD_CONFIG);
  return { root, config };
}

test("Mac と Cornix LP をまとめて切り替え、元のセットへも戻れる", async () => {
  const fixture = await workspaceWithCornix();
  const device = await fakeCornix();
  const deps: UseDeps = { platform: "darwin", kanataHost: kanata(), openCornix: device.open };
  const planned = await use(fixture, deps, "trial");
  deepStrictEqual(
    planned.out.targets.map((target: any) => target.device),
    ["mac-jis", "cornix"],
  );
  strictEqual(planned.out.targets[1].changed, 1);
  deepStrictEqual(planned.out.others, []);
  deepStrictEqual(device.keys, []);

  const applied = await use(fixture, deps, "trial", planned.out.fingerprint);
  strictEqual(applied.code, 0);
  strictEqual(device.keys.length, 1);
  match(applied.out.applied[1].detail.backup, /^keysync\/backups\/.*\.vil$/);
  strictEqual(await active(fixture), "trial");

  const back = await use(fixture, deps, "main");
  strictEqual((await use(fixture, deps, "main", back.out.fingerprint)).code, 0);
  strictEqual(device.keys.length, 2);
  strictEqual(await active(fixture), "main");
});

test("Cornix LP への書き込みが失敗したら、先に反映した Mac も元へ戻す", async () => {
  const fixture = await workspaceWithCornix();
  // 応答だけ返し、書いた値を捨てる機器。
  const device = await fakeCornix(
    (respond) => (request) => (request[0] === 0x05 ? new Uint8Array(32) : respond(request)),
  );
  const host = kanata();
  const deps: UseDeps = { platform: "darwin", kanataHost: host, openCornix: device.open };
  const { out } = await use(fixture, deps, "trial");
  const result = await use(fixture, deps, "trial", out.fingerprint);
  strictEqual(result.code, 1);
  deepStrictEqual(
    result.out.restored.map(({ device: id, ok: done }: any) => [id, done]),
    [
      ["cornix", true],
      ["mac-jis", true],
    ],
  );
  deepStrictEqual(host.calls, ["reload", "reload"]);
  strictEqual(await readFile(fixture.config, "utf8"), OLD_CONFIG);
  strictEqual(await active(fixture), "main");
});

test("書き込みの途中で Cornix LP が切れても Mac は戻し、戻せなかったことを示す", async () => {
  const fixture = await workspaceWithCornix();
  let current: MockHidDevice | undefined;
  const device = await fakeCornix((respond) => (request) => {
    if (request[0] !== 0x05) return respond(request);
    queueMicrotask(() => {
      if (current === undefined) return;
      // 実物と同じく、切れた機器は開き直せない。
      current.open = () => Promise.reject(new Error("切断された"));
      current.disconnect();
    });
    return undefined;
  });
  const openCornix = async () => (current = await device.open());
  const deps: UseDeps = { platform: "darwin", kanataHost: kanata(), openCornix };
  const { out } = await use(fixture, deps, "trial");
  const result = await use(fixture, deps, "trial", out.fingerprint);
  strictEqual(result.code, 1);
  deepStrictEqual(
    result.out.restored.map(({ ok: done }: any) => done),
    [false, true],
  );
  strictEqual(await readFile(fixture.config, "utf8"), OLD_CONFIG);
  strictEqual(await active(fixture), "main");
});

test("Cornix LP がつながっていなければ理由を示し、確認後につながったら確認からやり直す", async () => {
  const fixture = await workspaceWithCornix();
  const absent: UseDeps = {
    platform: "darwin",
    kanataHost: kanata(),
    openCornix: () => Promise.reject(new Error("見つからない")),
  };
  const { out } = await use(fixture, absent, "trial");
  deepStrictEqual(out.others, [{ device: "cornix", changed: true, reason: "見つからない" }]);

  const device = await fakeCornix();
  await rejects(
    use(fixture, { ...absent, openCornix: device.open }, "trial", out.fingerprint),
    /fingerprint が一致しない/,
  );
  deepStrictEqual(device.keys, []);

  strictEqual((await use(fixture, absent, "trial", out.fingerprint)).code, 0);
  strictEqual(await active(fixture), "trial");
});
