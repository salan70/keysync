/** 配列セットとショートカットの CLI。実機には触れない。 */

import { webcrypto } from "node:crypto";
import { z } from "zod";
import { parseDefinition } from "../core/definition/parse.ts";
import { parseKeymapYaml } from "../core/keymap-yaml/parse.ts";
import { validateLinuxKeymap } from "../core/linux-keymap/validate.ts";
import { validateMacKeymap } from "../core/mac-keymap/validate.ts";
import { listActionUses } from "../core/profile/actions.ts";
import { compileCornix } from "../core/profile/cornix.ts";
import { compileLinux, compileMac } from "../core/profile/host.ts";
import { importProfile } from "../core/profile/import.ts";
import { encodeSend, NAME_PATTERN } from "../core/profile/key-value.ts";
import { presentDevices } from "../core/profile/assignments.ts";
import type { DeviceId } from "../core/profile/positions.ts";
import { PROFILE_FILE_SCHEMAS } from "../core/profile/schema.ts";
import type { Diagnostic } from "../core/validation/types.ts";
import { validateKeymap } from "../core/validation/validate.ts";
import { checkRules } from "../rules/run.ts";
import { parseLabelsYaml } from "../workspace/labels.ts";
import {
  linuxKeymapPath,
  macKeymapPath,
  readDefinitionBinding,
  WORKSPACE_LAYOUT,
} from "../workspace/layout.ts";
import { readLinuxKeymapFor } from "../workspace/linux-keymap-file.ts";
import { readMacKeymapFor } from "../workspace/mac-keymap-file.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import {
  activeProfileName,
  listProfiles,
  loadProfileWorkspace,
  type ProfileWorkspace,
  PROFILE_LAYOUT,
  profilePath,
  readActions,
  saveProfileAs,
  serializeProfile,
  writeImportedWorkspace,
} from "../workspace/profile-files.ts";
import { absorbView } from "../workspace/profile-store.ts";
import type { WorkspaceFileStore } from "../workspace/types.ts";
import type { ParsedArgs } from "./main.ts";

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

export async function profileCommand(root: string, args: ParsedArgs): Promise<number> {
  const store = new NodeWorkspaceStore(root);
  const [action, name] = args._;
  if (action === "import") {
    return await importCommand(root, store, args.name === undefined ? "main" : String(args.name));
  }
  if (action === "list") {
    print({
      workspace: root,
      active: (await activeProfileName(store)) ?? null,
      profiles: (await listProfiles(store)).map((profile) => ({
        name: profile,
        path: profilePath(profile),
      })),
    });
    return 0;
  }
  if (action === "save" && name !== undefined) {
    const path = await saveProfileAs(store, name, { overwrite: args.overwrite === true });
    print({ workspace: root, saved: { name, path } });
    return 0;
  }
  if (action === "check") return await checkCommand(root, store);
  throw new Error("keysync profile import [--name <name>]|list|save <name>|check が必要");
}

/**
 * 今の設定ファイルから配列セットを作る。
 *
 * 元のファイルは消さない。取り込んだ後に読まれなくなるファイルを `unused` に出し、消すかは任せる。
 */
async function importCommand(
  root: string,
  store: WorkspaceFileStore,
  name: string,
): Promise<number> {
  profilePath(name);
  if ((await activeProfileName(store)) !== undefined) {
    throw new Error(`${PROFILE_LAYOUT.workspace} が既にある。取り込みは最初の 1 回だけ行う`);
  }
  const keymapText = await store.readText(WORKSPACE_LAYOUT.keymap);
  const cornix = keymapText === undefined ? undefined : parseKeymapYaml(keymapText);
  const macAnsi = await readMacKeymapFor(store, "ansi");
  const macJis = await readMacKeymapFor(store, "jis");
  const linuxAnsi = await readLinuxKeymapFor(store, "ansi");
  const linuxJis = await readLinuxKeymapFor(store, "jis");
  const paths: [DeviceId, string][] = [
    ...(cornix === undefined ? [] : [["cornix", WORKSPACE_LAYOUT.keymap] as [DeviceId, string]]),
    ...(macAnsi === undefined ? [] : [["mac-ansi", macAnsi.path] as [DeviceId, string]]),
    ...(macJis === undefined ? [] : [["mac-jis", macJis.path] as [DeviceId, string]]),
    ...(linuxAnsi === undefined ? [] : [["linux-ansi", linuxAnsi.path] as [DeviceId, string]]),
    ...(linuxJis === undefined ? [] : [["linux-jis", linuxJis.path] as [DeviceId, string]]),
  ];
  if (paths.length === 0) {
    throw new Error(
      `取り込む設定が無い（${WORKSPACE_LAYOUT.keymap}、${macKeymapPath("ansi")}、${linuxKeymapPath("ansi")} など）`,
    );
  }

  const actions = await readActions(store);
  const imported = importProfile(
    {
      ...(cornix === undefined ? {} : { cornix }),
      ...(macAnsi === undefined ? {} : { "mac-ansi": macAnsi.document }),
      ...(macJis === undefined ? {} : { "mac-jis": macJis.document }),
      ...(linuxAnsi === undefined ? {} : { "linux-ansi": linuxAnsi.document }),
      ...(linuxJis === undefined ? {} : { "linux-jis": linuxJis.document }),
    },
    actions,
    await layerNames(store),
  );
  // 元のファイルを書き戻しても何も変わらなければ、動作を落とさずに取り込めている。
  // 空の節の有無は書き出すと消えるので、書き出した形で比べる。
  const expected = JSON.stringify([serializeProfile(imported.profile), imported.devices]);
  for (const [id, path] of paths) {
    const text = (await store.readText(path)) ?? "";
    const again = absorbView({ name, actions, ...imported }, id, text);
    if (JSON.stringify([serializeProfile(again.profile), again.devices]) !== expected) {
      throw new Error(`${path} を取り込むと内容が変わるため中止した`);
    }
  }
  const written = await writeImportedWorkspace(store, { name, ...imported });
  print({
    workspace: root,
    profile: name,
    written,
    unused: paths.map(([, path]) => path),
    note: "unused のファイルは今後読まない。内容は配列セットへ移したので、Git に残っていれば消してよい",
  });
  return 0;
}

/** 表示用の layer 名のうち、配列セットの名前に使えるものを引き継ぐ。 */
async function layerNames(store: WorkspaceFileStore): Promise<readonly string[]> {
  const text = await store.readText(WORKSPACE_LAYOUT.labels);
  const labels = text === undefined ? new Map<number, string>() : parseLabelsYaml(text).layers;
  const names: string[] = [];
  for (let layer = 0; layer <= Math.max(0, ...labels.keys()); layer++) {
    const label =
      labels
        .get(layer)
        ?.toLowerCase()
        .replaceAll(/[\s-]+/g, "_") ?? "";
    const fallback = layer === 0 ? "base" : `layer${layer}`;
    names.push(NAME_PATTERN.test(label) && !names.includes(label) ? label : fallback);
  }
  return names;
}

/** 保存してあるすべての配列セットを、機器ごとの設定へ変換して検査する。 */
async function checkCommand(root: string, store: WorkspaceFileStore): Promise<number> {
  const active = await activeProfileName(store);
  if (active === undefined) throw new Error(`${PROFILE_LAYOUT.workspace} が無い`);
  const names = [...new Set([active, ...(await listProfiles(store))])];
  const profiles = await Promise.all(
    names.map(async (name) => {
      try {
        const workspace = await loadProfileWorkspace(store, name);
        const rules = await checkRules(root, workspace);
        const devices = await Promise.all(
          presentDevices(workspace.devices).map(async (id) => ({
            id,
            diagnostics: [...(await diagnose(store, workspace, id)), ...(rules?.get(id) ?? [])],
          })),
        );
        const ok = devices.every(({ diagnostics }) =>
          diagnostics.every(({ severity }) => severity !== "error"),
        );
        return { name, ok, devices };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { name, ok: false, errors: message.split("\n") };
      }
    }),
  );
  print({ workspace: root, active, profiles });
  return profiles.every(({ ok }) => ok) ? 0 : 1;
}

async function diagnose(
  store: WorkspaceFileStore,
  { profile, actions, devices }: ProfileWorkspace,
  id: DeviceId,
): Promise<readonly Diagnostic[]> {
  if (id === "cornix") {
    if (devices.cornix === undefined) return [];
    const { document, binding } = compileCornix(profile, actions, devices.cornix);
    const definition = parseDefinition(
      await readDefinitionBinding(
        store,
        binding.definitionPath,
        binding.definitionDigest,
        webcrypto,
      ),
    );
    return validateKeymap(document, definition).diagnostics;
  }
  if (id === "mac-ansi" || id === "mac-jis") {
    const device = devices[id];
    if (device === undefined) return [];
    const { document, diagnostics } = compileMac(profile, actions, id, device);
    return [...diagnostics, ...validateMacKeymap(document).diagnostics];
  }
  const device = devices[id];
  if (device === undefined) return [];
  const { document, diagnostics } = compileLinux(profile, actions, id, device);
  return [...diagnostics, ...validateLinuxKeymap(document).diagnostics];
}

/** ショートカットの一覧。既定は人が読む形、`--json` は AI とスクリプト向け。 */
export async function actionsCommand(root: string, args: ParsedArgs): Promise<number> {
  const workspace = await loadProfileWorkspace(new NodeWorkspaceStore(root));
  const uses = listActionUses(workspace.profile, workspace.actions, workspace.devices);
  const actions = Object.entries(workspace.actions.actions).map(([name, action]) => ({
    name,
    label: action.label,
    description: action.description,
    app: action.app ?? null,
    keycode: encodeSend(action.send),
    assigned: uses.filter((use) => use.action === name).map(({ action: _, ...place }) => place),
  }));
  if (args.json === true) {
    print({ workspace: root, profile: workspace.name, actions });
    return 0;
  }
  if (actions.length === 0) {
    console.log(`${PROFILE_LAYOUT.actions} にショートカットが無い`);
    return 0;
  }
  for (const action of actions) {
    const app = action.app === null ? "" : `（${action.app}）`;
    console.log(`${action.name}  ${action.label}${app}  ${action.keycode}`);
    console.log(`  ${action.description}`);
    for (const { device, layer, position, gesture } of action.assigned) {
      console.log(`  ${device}: ${layer} の ${position}（${gesture}）`);
    }
    if (action.assigned.length === 0) console.log("  どのキーにも割り当てていない");
  }
  return 0;
}

/** ファイルの形を JSON Schema で出す。エディタの補完と、AI が書く前の確認に使う。 */
export function schemaCommand(args: ParsedArgs): number {
  const kind = args._[0] ?? "";
  if (!Object.hasOwn(PROFILE_FILE_SCHEMAS, kind)) {
    throw new Error(
      `keysync schema <種類> が必要: ${Object.keys(PROFILE_FILE_SCHEMAS).join("、")}`,
    );
  }
  print(z.toJSONSchema(PROFILE_FILE_SCHEMAS[kind as keyof typeof PROFILE_FILE_SCHEMAS]));
  return 0;
}
