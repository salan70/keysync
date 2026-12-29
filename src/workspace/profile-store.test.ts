import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseMacKeymapYaml } from "../core/mac-keymap/parse.ts";
import { serializeMacKeymapYaml } from "../core/mac-keymap/serialize.ts";
import { importProfile } from "../core/profile/import.ts";
import { EMPTY_ACTIONS } from "../core/profile/schema.ts";
import { NodeWorkspaceStore } from "./node.ts";
import { openWorkspace } from "./open.ts";
import { saveProfileAs, writeImportedWorkspace } from "./profile-files.ts";
import { WorkspaceConflictError, writeTextIfUnchanged } from "./types.ts";

const MAC = "mac-keyboard.jis.yaml";

function macText(assignments: Readonly<Record<string, string>>): string {
  return serializeMacKeymapYaml({
    layout: "jis",
    devices: [{ builtIn: true }],
    tappingTermMs: 200,
    flowTapTermMs: 0,
    layers: new Map([[0, new Map(Object.entries(assignments))]]),
  });
}

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "keysync-profile-"));
  const imported = importProfile(
    { "mac-jis": parseMacKeymapYaml(macText({ a: "KC_B" })) },
    EMPTY_ACTIONS,
    [],
  );
  await writeImportedWorkspace(new NodeWorkspaceStore(root), { name: "main", ...imported });
  return root;
}

test("配列セットのある workspace では、機器の設定ファイルを配列セットから作る", async () => {
  const root = await workspace();
  const store = openWorkspace(root);
  strictEqual(await store.readText(MAC), macText({ a: "KC_B" }));
  strictEqual(await store.readText("keymap.yaml"), undefined);
  deepStrictEqual(await store.listFiles(""), ["keysync.yaml", MAC]);
  strictEqual(await new NodeWorkspaceStore(root).readText(MAC), undefined);
});

test("機器の設定ファイルへの書き込みは、今の配列セットだけを変える", async () => {
  const root = await workspace();
  await saveProfileAs(new NodeWorkspaceStore(root), "before");
  const kept = await readFile(join(root, "profiles/before.yaml"), "utf8");
  const device = await readFile(join(root, "devices/mac-jis.yaml"), "utf8");
  const store = openWorkspace(root);
  await store.writeText(MAC, macText({ a: "KC_C", s: "KC_D" }));
  strictEqual(await store.readText(MAC), macText({ a: "KC_C", s: "KC_D" }));
  strictEqual(await readFile(join(root, "profiles/before.yaml"), "utf8"), kept);
  strictEqual(await readFile(join(root, "devices/mac-jis.yaml"), "utf8"), device);
});

test("同時に書き込んでも、どちらの変更も残る", async () => {
  const root = await workspace();
  const store = openWorkspace(root);
  await Promise.all([
    store.writeText(MAC, macText({ a: "KC_C" })),
    store.writeText("mac-keyboard.ansi.yaml", macText({ s: "KC_D" }).replace("jis", "ansi")),
  ]);
  strictEqual(await store.readText(MAC), macText({ a: "KC_C" }));
  // 新しく足した機器は、共通の割り当てではなく書き込んだ内容どおりになる。
  strictEqual(
    await store.readText("mac-keyboard.ansi.yaml"),
    macText({ s: "KC_D" }).replace("jis", "ansi"),
  );
});

test("配列セットを直接編集すると、GUI の保存は外部変更として止まる", async () => {
  const root = await workspace();
  const store = openWorkspace(root);
  const token = await store.stat(MAC);
  ok(token?.contentHash !== undefined);
  const path = join(root, "profiles/main.yaml");
  await writeFile(path, (await readFile(path, "utf8")).replace("key: b", "key: z"));
  await rejects(
    writeTextIfUnchanged(store, MAC, macText({ a: "KC_C" }), token),
    WorkspaceConflictError,
  );
});

test("読めない配列セットは、書き込まずに落とす", async () => {
  const root = await workspace();
  const path = join(root, "profiles/main.yaml");
  await writeFile(path, "schema: keysync/profile@1\n");
  const store = openWorkspace(root);
  await rejects(store.readText(MAC), /profiles\/main\.yaml: layers/);
  await rejects(store.writeText(MAC, macText({ a: "KC_C" })), /profiles\/main\.yaml/);
  strictEqual(await readFile(path, "utf8"), "schema: keysync/profile@1\n");
});

test("配列セットの無い workspace では、今までどおりファイルを読み書きする", async () => {
  const root = await mkdtemp(join(tmpdir(), "keysync-profile-"));
  const store = openWorkspace(root);
  await store.writeText("mac-keyboard.yaml", "x");
  await store.writeText(MAC, "壊れていてもそのまま");
  strictEqual(await readFile(join(root, MAC), "utf8"), "壊れていてもそのまま");
  strictEqual(await store.readText("mac-keyboard.yaml"), "x");
});
