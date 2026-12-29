/**
 * 配列セットを正本にした workspace の保存先。
 *
 * `keysync.yaml` がある workspace では、`keymap.yaml`、`mac-keyboard.<layout>.yaml`、
 * `linux-keyboard.<layout>.yaml` をファイルとして持たない。読み込みのたびに今の配列セットから作り、
 * 書き込みは配列セットへ戻す。GUI、サーバー、CLI は今までの名前のまま読み書きでき、
 * 正本は 1 つに保たれる（ADR 0060）。
 *
 * `keysync.yaml` が無い workspace では、下の保存先へそのまま渡す。
 */

import { parseKeymapYaml } from "../core/keymap-yaml/parse.ts";
import { serializeKeymapYaml } from "../core/keymap-yaml/serialize.ts";
import { parseLinuxKeymapYaml } from "../core/linux-keymap/parse.ts";
import { serializeLinuxKeymapYaml } from "../core/linux-keymap/serialize.ts";
import { parseMacKeymapYaml } from "../core/mac-keymap/parse.ts";
import { serializeMacKeymapYaml } from "../core/mac-keymap/serialize.ts";
import type { MacKeyboardLayout } from "../core/mac-keymap/types.ts";
import { absorbCornix, compileCornix, createCornixDevice } from "../core/profile/cornix.ts";
import { absorbLinux, absorbMac, compileLinux, compileMac } from "../core/profile/host.ts";
import type { DeviceId } from "../core/profile/positions.ts";
import type { DeviceFiles, Profile } from "../core/profile/schema.ts";
import {
  linuxKeymapPath,
  macKeymapPath,
  sha256Hex,
  type Sha256Provider,
  WORKSPACE_LAYOUT,
} from "./layout.ts";
import {
  devicePath,
  loadProfileWorkspace,
  type ProfileWorkspace,
  profilePath,
  PROFILE_LAYOUT,
  serializeDevice,
  serializeProfile,
} from "./profile-files.ts";
import type { WorkspaceFileStore } from "./types.ts";

const LAYOUTS: readonly MacKeyboardLayout[] = ["ansi", "jis"];

/** 今までのファイル名と、対応する機器。 */
const VIEWS: ReadonlyMap<string, DeviceId> = new Map<string, DeviceId>([
  [WORKSPACE_LAYOUT.keymap, "cornix"],
  ...LAYOUTS.flatMap((layout): [string, DeviceId][] => [
    [macKeymapPath(layout), `mac-${layout}`],
    [linuxKeymapPath(layout), `linux-${layout}`],
  ]),
]);

export class ProfileWorkspaceStore implements WorkspaceFileStore {
  readonly #files: WorkspaceFileStore;
  readonly #crypto: Sha256Provider;
  /** 書き込みは読み直してから書くので、同じ保存先への書き込みを 1 本ずつにする。 */
  #writing: Promise<unknown> = Promise.resolve();

  constructor(files: WorkspaceFileStore, crypto: Sha256Provider) {
    this.#files = files;
    this.#crypto = crypto;
  }

  async readText(path: string): Promise<string | undefined> {
    const device = await this.#viewOf(path);
    if (device === undefined) return await this.#files.readText(path);
    if (device === "hidden") return undefined;
    return renderView(await loadProfileWorkspace(this.#files), device);
  }

  async writeText(path: string, text: string): Promise<void> {
    const run = async (): Promise<void> => {
      const device = await this.#viewOf(path);
      if (device === undefined) return await this.#files.writeText(path, text);
      if (device === "hidden") throw new Error(`${path} は配列セットのある workspace では使わない`);
      const workspace = await loadProfileWorkspace(this.#files);
      const next = absorbView(workspace, device, text);
      const name = profilePath(workspace.name);
      await this.#writeIfChanged(devicePath(device), serializeDevice(next.devices, device));
      await this.#writeIfChanged(name, serializeProfile(next.profile));
    };
    const result = this.#writing.then(run, run);
    this.#writing = result.catch(() => undefined);
    await result;
  }

  async readBytes(path: string): Promise<Uint8Array | undefined> {
    if ((await this.#viewOf(path)) === undefined) return await this.#files.readBytes(path);
    const text = await this.readText(path);
    return text === undefined ? undefined : new TextEncoder().encode(text);
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    if ((await this.#viewOf(path)) === undefined) return await this.#files.writeBytes(path, bytes);
    await this.writeText(path, new TextDecoder().decode(bytes));
  }

  async stat(
    path: string,
  ): Promise<{ readonly modifiedAt: number; readonly contentHash?: string } | undefined> {
    const device = await this.#viewOf(path);
    if (device === undefined) return await this.#files.stat(path);
    const bytes = await this.readBytes(path);
    if (bytes === undefined || device === "hidden") return undefined;
    const { name } = await loadProfileWorkspace(this.#files);
    const sources = await Promise.all(
      [PROFILE_LAYOUT.workspace, PROFILE_LAYOUT.actions, profilePath(name), devicePath(device)].map(
        (source) => this.#files.stat(source),
      ),
    );
    return {
      modifiedAt: Math.max(...sources.map((source) => source?.modifiedAt ?? 0)),
      contentHash: await sha256Hex(bytes, this.#crypto),
    };
  }

  async ensureDirectory(path: string): Promise<void> {
    await this.#files.ensureDirectory(path);
  }

  async listFiles(directory: string): Promise<readonly string[]> {
    const names = await this.#files.listFiles(directory);
    if (directory !== "" || !names.includes(PROFILE_LAYOUT.workspace)) return names;
    const { devices } = await loadProfileWorkspace(this.#files);
    const views = [...VIEWS].flatMap(([path, device]) =>
      devices[device] === undefined ? [] : [path],
    );
    return [
      ...names.filter((name) => !VIEWS.has(name) && name !== WORKSPACE_LAYOUT.legacyMacKeymap),
      ...views,
    ].sort();
  }

  async remove(path: string): Promise<void> {
    if ((await this.#viewOf(path)) !== undefined) throw new Error(`${path} は消せない`);
    await this.#files.remove(path);
  }

  /** 配列セットから作るファイルなら機器の id。旧名の Mac 設定は、無いものとして扱う。 */
  async #viewOf(path: string): Promise<DeviceId | "hidden" | undefined> {
    const device =
      path === WORKSPACE_LAYOUT.legacyMacKeymap ? ("hidden" as const) : VIEWS.get(path);
    if (device === undefined) return undefined;
    return (await this.#files.stat(PROFILE_LAYOUT.workspace)) === undefined ? undefined : device;
  }

  async #writeIfChanged(path: string, text: string): Promise<void> {
    if ((await this.#files.readText(path)) !== text) await this.#files.writeText(path, text);
  }
}

/** 今使っているものに限らず、渡した配列セットを今までのファイル名で読む。書き込みはできない。 */
export function profileReader(
  files: Pick<WorkspaceFileStore, "readText" | "readBytes">,
  workspace: ProfileWorkspace,
): Pick<WorkspaceFileStore, "readText" | "readBytes"> {
  return {
    readText: async (path) => {
      const device = VIEWS.get(path);
      return device === undefined ? await files.readText(path) : renderView(workspace, device);
    },
    readBytes: (path) => files.readBytes(path),
  };
}

/** 今の配列セットを、機器の設定ファイルの形で書き出す。機器のファイルが無ければ `undefined`。 */
export function renderView(workspace: ProfileWorkspace, id: DeviceId): string | undefined {
  const { profile, actions, devices } = workspace;
  if (id === "cornix") {
    if (devices.cornix === undefined) return undefined;
    const { document, binding } = compileCornix(profile, actions, devices.cornix);
    return serializeKeymapYaml(document, binding);
  }
  if (id === "mac-ansi" || id === "mac-jis") {
    const device = devices[id];
    return device === undefined
      ? undefined
      : serializeMacKeymapYaml(compileMac(profile, actions, id, device).document);
  }
  const device = devices[id];
  return device === undefined
    ? undefined
    : serializeLinuxKeymapYaml(compileLinux(profile, actions, id, device).document);
}

/** 機器の設定ファイルの内容を、配列セットと機器のファイルへ戻す。 */
export function absorbView(
  workspace: ProfileWorkspace,
  id: DeviceId,
  text: string,
): { readonly profile: Profile; readonly devices: DeviceFiles } {
  const { profile, actions, devices } = workspace;
  if (id === "cornix") {
    const { document, binding } = parseKeymapYaml(text);
    const cornix = devices.cornix ?? createCornixDevice({ document, binding });
    const next = absorbCornix(profile, actions, { ...devices, cornix }, { document, binding });
    return { profile: next.profile, devices: { ...devices, cornix: next.device } };
  }
  const requireLayout = (layout: MacKeyboardLayout): void => {
    if (!id.endsWith(layout)) throw new Error(`layout 宣言が ${layout} で、${id} と一致しない`);
  };
  if (id === "mac-ansi" || id === "mac-jis") {
    const document = parseMacKeymapYaml(text);
    requireLayout(document.layout);
    const next = absorbMac(profile, actions, devices, id, document);
    return { profile: next.profile, devices: { ...devices, [id]: next.device } };
  }
  const document = parseLinuxKeymapYaml(text);
  requireLayout(document.layout);
  const next = absorbLinux(profile, actions, devices, id, document);
  return { profile: next.profile, devices: { ...devices, [id]: next.device } };
}
