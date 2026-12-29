/**
 * `keysync use` の検証。
 *
 * kanata、keyd、sudo は必ず偽物を注入し、OS の判定も固定する。実物には触れない。
 */

import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseLinuxKeymapYaml } from "../core/linux-keymap/parse.ts";
import { parseMacKeymapYaml } from "../core/mac-keymap/parse.ts";
import { importProfile } from "../core/profile/import.ts";
import { EMPTY_ACTIONS } from "../core/profile/schema.ts";
import type { KanataHost, KanataReload, KanataResult } from "../kanata/node.ts";
import type { KeydHost, KeydResult } from "../linux/keyd.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import {
  saveProfileAs,
  setActiveProfile,
  writeImportedWorkspace,
} from "../workspace/profile-files.ts";
import { main } from "./main.ts";
import { useCommand, type UseDeps } from "./use.ts";

const FIXTURES = join(import.meta.dirname, "../../fixtures");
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
  strictEqual(planned.out.target.device, "mac-jis");
  strictEqual(planned.out.target.changed, true);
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
  strictEqual(result.out.restored.ok, true);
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
  strictEqual(out.target.device, "linux-jis");
  const result = await use(fixture, deps, "trial", out.fingerprint);
  strictEqual(result.code, 1);
  strictEqual(result.out.restored.ok, true);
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
  strictEqual(planned.out.target, null);
  strictEqual((await use(fixture, elsewhere, "trial", planned.out.fingerprint)).code, 0);
  strictEqual(await active(fixture), "trial");

  // 指定を Git で受け取った別のマシンは、同じ名前で自分のキーボードへ反映する。
  const host = kanata();
  const deps: UseDeps = { platform: "darwin", kanataHost: host };
  const again = await use(fixture, deps, "trial");
  strictEqual(again.out.target.changed, true);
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
