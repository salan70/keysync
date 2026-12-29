import { deepStrictEqual, match, strictEqual } from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { KanataHost } from "../kanata/node.ts";
import { WORKSPACE_API } from "../server/protocol.ts";
import { createWorkspaceApi } from "../server/workspace-api.ts";
import { deviceRules } from "../rules/run.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import { loadProfileWorkspace } from "../workspace/profile-files.ts";
import { main } from "./main.ts";

const MAC = join(import.meta.dirname, "../../fixtures/mac-keyboard/desired.yaml");
const BROKEN = `import { defineRules } from "keysync/rules";
export default defineRules([
  { name: "always", severity: "error", check: () => [{ message: "必ず違反" }] },
]);`;

function silence(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, "log", (text: string) => lines.push(text));
  t.mock.method(console, "error", (text: string) => lines.push(text));
  return lines;
}

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "keysync-lint-"));
  await copyFile(MAC, join(root, "mac-keyboard.jis.yaml"));
  strictEqual(await main(["profile", "import", "--workspace", root]), 0);
  return root;
}

test("lint --init は見本を作って検査し、既にある rules.ts は書き換えない", async (t) => {
  const lines = silence(t);
  const root = await workspace();
  strictEqual(await main(["lint", "--workspace", root]), 1);
  match(lines.at(-1) ?? "", /--init/);

  strictEqual(await main(["lint", "--init", "--workspace", root]), 0);
  const { summary, devices } = JSON.parse(lines.at(-1) ?? "");
  deepStrictEqual(summary, { error: 0, warning: 0, information: 0 });
  deepStrictEqual(devices, [{ id: "mac-jis", diagnostics: [] }]);

  await writeFile(join(root, "rules.ts"), BROKEN);
  strictEqual(await main(["lint", "--init", "--workspace", root]), 1);
  strictEqual(await readFile(join(root, "rules.ts"), "utf8"), BROKEN);
});

test("error の違反は lint、profile check、mac diff、mac apply を止め、画面の API にも出る", async (t) => {
  const lines = silence(t);
  const root = await workspace();
  await writeFile(join(root, "rules.ts"), BROKEN);
  const config = join(root, "kanata.kbd");
  const karabiner = join(root, "karabiner.json");
  const target = ["--workspace", root, "--layout", "jis", "--config", config];
  for (const command of [
    ["lint", "--workspace", root],
    ["profile", "check", "--workspace", root],
    ["mac", "diff", ...target, "--karabiner", karabiner],
    ["mac", "apply", ...target, "--karabiner", karabiner],
  ]) {
    lines.length = 0;
    strictEqual(await main(command), 1, command.join(" "));
    match(lines.join("\n"), /rules\/always/);
  }
  const response = await createWorkspaceApi({ root })(WORKSPACE_API.lint, {});
  if (response?.kind !== "lint") throw new Error("lint の応答ではない");
  strictEqual(response.devices?.["mac-jis"]?.[0]?.code, "rules/always");
});

test("rules.ts が無ければ、画面の API は null を返す", async (t) => {
  silence(t);
  const root = await workspace();
  deepStrictEqual(await createWorkspaceApi({ root })(WORKSPACE_API.lint, {}), {
    kind: "lint",
    devices: null,
  });
});

test("配列セットを渡すと、今使っているものではなく渡したものを検査する", async (t) => {
  silence(t);
  const root = await workspace();
  await writeFile(
    join(root, "rules.ts"),
    `import { defineRules } from "keysync/rules";
export default defineRules([
  { name: "layers", check: (keymap) => [{ message: keymap.layers.join() }] },
]);`,
  );
  const current = await loadProfileWorkspace(new NodeWorkspaceStore(root));
  const other = {
    ...current,
    profile: { ...current.profile, layers: ["other"], keys: {}, devices: {} },
  };
  strictEqual((await deviceRules(root, "mac-jis", other))[0]?.message, "other");
  strictEqual((await deviceRules(root, "mac-jis"))[0]?.message, current.profile.layers.join());
});

test("--profile で、今使っていない配列セットを検査して画像にできる", async (t) => {
  const lines = silence(t);
  const root = await workspace();
  strictEqual(await main(["profile", "save", "trial", "--workspace", root]), 0);
  const path = join(root, "profiles/trial.yaml");
  await writeFile(
    path,
    (await readFile(path, "utf8")).replace("layers:", "description: 案\nlayers:"),
  );
  await writeFile(
    join(root, "rules.ts"),
    `import { defineRules } from "keysync/rules";
export default defineRules([{ name: "ok", check: () => [] }]);`,
  );
  strictEqual(await main(["lint", "--profile", "trial", "--workspace", root]), 0);
  strictEqual(await main(["lint", "--profile", "none", "--workspace", root]), 1);
  match(lines.at(-1) ?? "", /profiles\/none\.yaml/);
  strictEqual(await main(["image", "--profile", "trial", "--workspace", root]), 0);
  deepStrictEqual(await readdir(join(root, "images")), ["trial"]);
  match(await readFile(join(root, "images/trial/README.md"), "utf8"), /mac-jis-overview/);
});

test("generate の --out は絶対 path をそのまま使う", async (t) => {
  silence(t);
  const root = await workspace();
  const out = await mkdtemp(join(tmpdir(), "keysync-out-"));
  await copyFile(
    join(import.meta.dirname, "../../fixtures/linux-keyboard/desired.yaml"),
    join(out, "linux-keyboard.jis.yaml"),
  );
  const kanata = join(out, "a", "kanata.kbd");
  const kanataHost = { check: async () => undefined } as unknown as KanataHost;
  const mac = ["mac", "generate", "--layout", "jis", "--out", kanata, "--workspace", root];
  strictEqual(await main(mac, { kanataHost }), 0);
  match(await readFile(kanata, "utf8"), /deflayermap/);
  const keyd = join(root, "keyd.conf");
  strictEqual(await main(["linux", "generate", "--out", keyd, "--workspace", out]), 0);
  match(await readFile(keyd, "utf8"), /\[main\]/);
});
