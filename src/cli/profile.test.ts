import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { access, copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "./main.ts";

const CORNIX = join(import.meta.dirname, "../../fixtures/cornix-lp");
const MAC = join(import.meta.dirname, "../../fixtures/mac-keyboard/desired.yaml");

async function run(
  root: string | undefined,
  ...argv: string[]
): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const { log, error } = console;
  console.log = (text: string) => lines.push(text);
  console.error = (text: string) => lines.push(text);
  try {
    return {
      code: await main([...argv, ...(root === undefined ? [] : ["--workspace", root])], {}),
      text: "",
    };
  } finally {
    console.log = log;
    console.error = error;
    captured = lines.join("\n");
  }
}
let captured = "";

const ACTIONS = `schema: keysync/actions@1
actions:
  terminal:
    label: 端末
    description: 端末を画面の上から出す
    app: Ghostty
    send: { key: f13 }
  unused:
    label: 未使用
    description: まだ割り当てていない
    send: { key: f20 }
`;

test("取り込み、検査、別名保存、ショートカットの一覧が通る", async () => {
  const root = await mkdtemp(join(tmpdir(), "keysync-profile-cli-"));
  const { readdir } = await import("node:fs/promises");
  const definition = (await readdir(CORNIX)).find((name) => name.endsWith(".json"));
  ok(definition !== undefined);
  const vil = join(CORNIX, "baseline.vil");
  const imported = ["import", "vil", vil, "--definition", join(CORNIX, definition)];
  strictEqual((await run(root, ...imported)).code, 0, captured);
  await copyFile(MAC, join(root, "mac-keyboard.jis.yaml"));
  await writeFile(join(root, "actions.yaml"), ACTIONS);

  strictEqual((await run(root, "profile", "import")).code, 0, captured);
  deepStrictEqual(JSON.parse(captured).unused, ["keymap.yaml", "mac-keyboard.jis.yaml"]);
  await access(join(root, "keymap.yaml"));

  strictEqual((await run(root, "profile", "check")).code, 0, captured);
  const [checked] = JSON.parse(captured).profiles;
  deepStrictEqual(
    checked.devices.map((device: { id: string }) => device.id),
    ["cornix", "mac-jis"],
  );

  strictEqual((await run(root, "profile", "save", "trial")).code, 0, captured);
  strictEqual((await run(root, "profile", "save", "trial")).code, 1);
  strictEqual((await run(root, "profile", "list")).code, 0);
  strictEqual(JSON.parse(captured).active, "main");
  deepStrictEqual(
    JSON.parse(captured).profiles.map((profile: { name: string }) => profile.name),
    ["main", "trial"],
  );

  strictEqual((await run(root, "actions", "--json")).code, 0);
  const { actions } = JSON.parse(captured);
  strictEqual(actions[0].keycode, "KC_F13");
  ok(actions[0].assigned.length > 0);
  strictEqual((await run(root, "actions")).code, 0);
  match(captured, /どのキーにも割り当てていない/);

  // 既存のコマンドは、配列セットから作った設定をそのまま読む。
  strictEqual((await run(root, "validate")).code, 0, captured);

  const trial = join(root, "profiles/trial.yaml");
  await writeFile(trial, (await readFile(trial, "utf8")).replace("{ key: q }", "{ key: qq }"));
  strictEqual((await run(root, "profile", "check")).code, 1);
  const broken = JSON.parse(captured).profiles.find((entry: { ok: boolean }) => !entry.ok);
  strictEqual(broken.name, "trial");
  match(broken.errors[0], /profiles\/trial\.yaml: keys\.base\.q\.key/);

  await writeFile(
    trial,
    (await readFile(trial, "utf8")).replace("{ key: qq }", "{ action: missing }"),
  );
  strictEqual((await run(root, "profile", "check")).code, 1);
  match(captured, /keys\.base\.q: ショートカット missing が actions\.yaml に無い/);
});

test("ファイルの形を JSON Schema で出す", async () => {
  // workspace が無くても使える。
  strictEqual((await run(undefined, "schema", "profile")).code, 0);
  strictEqual(JSON.parse(captured).type, "object");
  strictEqual((await run(undefined, "schema", "unknown")).code, 1);
});

test("共通との違いが無い機器があっても取り込める", async () => {
  const root = await mkdtemp(join(tmpdir(), "keysync-profile-"));
  await copyFile(MAC, join(root, "mac-keyboard.jis.yaml"));
  await copyFile(
    join(import.meta.dirname, "../../fixtures/linux-keyboard/desired.yaml"),
    join(root, "linux-keyboard.jis.yaml"),
  );
  strictEqual((await run(root, "profile", "import")).code, 0, captured);
  strictEqual((await run(root, "profile", "check")).code, 0, captured);
});
