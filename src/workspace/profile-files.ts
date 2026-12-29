/**
 * 配列セットを置くファイルの配置と読み書き。
 *
 * ```text
 * keysync.yaml          今使う配列セット
 * profiles/<name>.yaml  配列セット
 * actions.yaml          ショートカットの名前と意味
 * devices/<id>.yaml     機器ごとの情報と基準値
 * ```
 */

import { parseDocument } from "yaml";
import { missingActions } from "../core/profile/actions.ts";
import type { DeviceId } from "../core/profile/positions.ts";
import { DEVICE_IDS } from "../core/profile/positions.ts";
import {
  type Actions,
  actionsSchema,
  cornixDeviceSchema,
  type DeviceFiles,
  EMPTY_ACTIONS,
  type ImageSettings,
  imageSettingsSchema,
  linuxDeviceSchema,
  macDeviceSchema,
  type Profile,
  PROFILE_NAME,
  profileSchema,
  type Workspace,
  workspaceSchema,
} from "../core/profile/schema.ts";
import {
  parseProfileFile,
  ProfileFileError,
  serializeProfile,
  stringifyFile,
} from "../core/profile/yaml.ts";
import type { WorkspaceFileStore } from "./types.ts";

export { serializeProfile };

export const PROFILE_LAYOUT = {
  workspace: "keysync.yaml",
  actions: "actions.yaml",
  profiles: "profiles",
  devices: "devices",
} as const;

export function profilePath(name: string): string {
  if (!PROFILE_NAME.test(name)) {
    throw new ProfileFileError(
      `配列セットの名前は英小文字、数字、ハイフンだけ（64 文字まで）: ${name}`,
    );
  }
  return `${PROFILE_LAYOUT.profiles}/${name}.yaml`;
}

export function devicePath(id: DeviceId): string {
  return `${PROFILE_LAYOUT.devices}/${id}.yaml`;
}

/** 今使っている配列セットと、それを機器の設定へ変えるのに要るもの一式。 */
export interface ProfileWorkspace {
  readonly name: string;
  readonly profile: Profile;
  readonly actions: Actions;
  readonly devices: DeviceFiles;
}

type Reader = Pick<WorkspaceFileStore, "readText">;

/** 配列セットを読む。`name` を省くと `keysync.yaml` が指すもの。 */
export async function loadProfileWorkspace(
  store: Reader,
  name?: string,
): Promise<ProfileWorkspace> {
  const current = name ?? (await activeProfileName(store));
  if (current === undefined) {
    throw new ProfileFileError(
      `${PROFILE_LAYOUT.workspace} が無い。keysync profile import で今の設定から作る`,
    );
  }
  const path = profilePath(current);
  const text = await store.readText(path);
  if (text === undefined) throw new ProfileFileError(`${path} が見つからない`);
  const [actions, devices] = await Promise.all([readActions(store), readDevices(store)]);
  const profile = parseProfileFile<Profile>(path, text, profileSchema);
  const missing = missingActions(profile, actions);
  if (missing.length > 0) {
    throw new ProfileFileError(missing.map((message) => `${path}: ${message}`).join("\n"));
  }
  return {
    name: current,
    profile,
    actions,
    devices,
  };
}

/** 今使っている配列セットの名前。配列セットを使っていない workspace では `undefined`。 */
export async function activeProfileName(store: Reader): Promise<string | undefined> {
  return (await readWorkspaceFile(store))?.profile;
}

/**
 * 今使う配列セットを `name` に変える。ほかの項目とコメントは残す。
 *
 * 反映が済んだ後に呼ぶ。先に書くと、反映に失敗したとき指定だけが変わる（ADR 0063）。
 */
export async function setActiveProfile(
  store: Pick<WorkspaceFileStore, "readText" | "writeText">,
  name: string,
): Promise<void> {
  profilePath(name);
  if ((await activeProfileName(store)) === name) return;
  const text = await store.readText(PROFILE_LAYOUT.workspace);
  if (text === undefined) throw new ProfileFileError(`${PROFILE_LAYOUT.workspace} が無い`);
  const document = parseDocument(text);
  document.set("profile", name);
  await store.writeText(PROFILE_LAYOUT.workspace, document.toString({ lineWidth: 0 }));
}

/** 画像の見せ方。`keysync.yaml` に無ければ既定の値。 */
export async function readImageSettings(store: Reader): Promise<ImageSettings> {
  return (await readWorkspaceFile(store))?.images ?? imageSettingsSchema.parse({});
}

async function readWorkspaceFile(store: Reader): Promise<Workspace | undefined> {
  const text = await store.readText(PROFILE_LAYOUT.workspace);
  return text === undefined
    ? undefined
    : parseProfileFile<Workspace>(PROFILE_LAYOUT.workspace, text, workspaceSchema);
}

export async function readActions(store: Reader): Promise<Actions> {
  const text = await store.readText(PROFILE_LAYOUT.actions);
  return text === undefined
    ? EMPTY_ACTIONS
    : parseProfileFile<Actions>(PROFILE_LAYOUT.actions, text, actionsSchema);
}

async function readDevices(store: Reader): Promise<DeviceFiles> {
  const entries = await Promise.all(
    DEVICE_IDS.map(async (id) => {
      const path = devicePath(id);
      const text = await store.readText(path);
      if (text === undefined) return [];
      const schema =
        id === "cornix"
          ? cornixDeviceSchema
          : id.startsWith("mac-")
            ? macDeviceSchema
            : linuxDeviceSchema;
      return [[id, parseProfileFile<DeviceFiles[DeviceId]>(path, text, schema)] as const];
    }),
  );
  return Object.fromEntries(entries.flat()) as DeviceFiles;
}

export function serializeDevice(devices: DeviceFiles, id: DeviceId): string {
  const device = devices[id];
  if (device === undefined) throw new Error(`${id} の機器のファイルが無い`);
  return stringifyFile(device);
}

/** 保存してある配列セットの名前。 */
export async function listProfiles(
  store: Pick<WorkspaceFileStore, "listFiles">,
): Promise<readonly string[]> {
  const names = await store.listFiles(PROFILE_LAYOUT.profiles);
  return names
    .filter((name) => name.endsWith(".yaml"))
    .map((name) => name.slice(0, -".yaml".length))
    .filter((name) => PROFILE_NAME.test(name))
    .sort();
}

/** 今の配列セットを、別の名前で保存する。今使うものは変えない。 */
export async function saveProfileAs(
  store: Pick<WorkspaceFileStore, "readText" | "writeText">,
  name: string,
  options: { readonly overwrite?: boolean } = {},
): Promise<string> {
  const path = profilePath(name);
  const workspace = await loadProfileWorkspace(store);
  if (workspace.name === name) throw new ProfileFileError(`${name} は今使っている配列セット`);
  if (options.overwrite !== true && (await store.readText(path)) !== undefined) {
    throw new ProfileFileError(`${path} は既にある。上書きするなら --overwrite を付ける`);
  }
  await store.writeText(path, serializeProfile(workspace.profile));
  return path;
}

/** 取り込んだ配列セットを書き出す。`keysync.yaml` を最後に書き、途中で止まっても元の設定が効くようにする。 */
export async function writeImportedWorkspace(
  store: Pick<WorkspaceFileStore, "writeText">,
  imported: Pick<ProfileWorkspace, "name" | "profile" | "devices">,
): Promise<readonly string[]> {
  const files: [string, string][] = [
    ...DEVICE_IDS.filter((id) => imported.devices[id] !== undefined).map((id): [string, string] => [
      devicePath(id),
      serializeDevice(imported.devices, id),
    ]),
    [profilePath(imported.name), serializeProfile(imported.profile)],
    [
      PROFILE_LAYOUT.workspace,
      stringifyFile({ schema: "keysync/workspace@1", profile: imported.name }),
    ],
  ];
  for (const [path, text] of files) await store.writeText(path, text);
  return files.map(([path]) => path);
}
