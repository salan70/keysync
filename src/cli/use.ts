/**
 * 配列セットの切り替え（ADR 0063）。
 *
 * このマシンのキーボードへ反映し、確かめてから `keysync.yaml` の指定を変える。反映に失敗したら
 * 元の設定へ戻し、指定は変えない。反映の手順は `mac apply`、`linux apply` と同じものを通る。
 */

import { webcrypto } from "node:crypto";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { presentDevices } from "../core/profile/assignments.ts";
import { compileLinux, compileMac } from "../core/profile/host.ts";
import type { DeviceId } from "../core/profile/positions.ts";
import type { MacKeyboardLayout } from "../core/mac-keymap/types.ts";
import type { Diagnostic } from "../core/validation/types.ts";
import {
  createKanataHost,
  defaultKanataConfigPath,
  type KanataHost,
  writeFileAtomic,
} from "../kanata/node.ts";
import { defaultKarabinerConfigPath } from "../karabiner/node.ts";
import { applyLinuxPlan, planLinuxApplyAt } from "../linux/apply-service.ts";
import { createKeydHost, KEYD_CONFIG_PATH, type KeydHost } from "../linux/keyd.ts";
import { applyMacPlan, planMacApplyAt, readOptional } from "../mac/apply-service.ts";
import { detectBuiltInLayout } from "../mac/keyboard-type.ts";
import { linuxKeymapPath, macKeymapPath, sha256Hex } from "../workspace/layout.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import {
  activeProfileName,
  loadProfileWorkspace,
  type ProfileWorkspace,
  setActiveProfile,
} from "../workspace/profile-files.ts";
import { renderView } from "../workspace/profile-store.ts";
import type { ParsedArgs } from "./main.ts";

/** テストから実物の kanata、keyd、OS の判定を外すための注入口。 */
export interface UseDeps {
  readonly kanataHost?: KanataHost;
  readonly keydHost?: KeydHost;
  readonly platform?: NodeJS.Platform;
}

/** 反映か、元へ戻す操作の結果。`detail` はそのまま出力へ載せる。 */
interface Outcome {
  readonly ok: boolean;
  readonly detail: object;
}

/** このマシンのキーボード 1 種類への反映。作った時点では OS の設定に触れていない。 */
interface HostPlan {
  readonly device: DeviceId;
  /** 計画の表示。差分と診断を含む。 */
  readonly summary: object;
  /** 反映できない理由。無ければ反映できる。 */
  readonly blocked?: string;
  /** 確認した内容が変わっていないことを確かめるための値。 */
  readonly identity: readonly unknown[];
  apply(): Promise<Outcome>;
  /** 計画を作った時点の設定へ戻す。 */
  restore(): Promise<Outcome>;
}

export async function useCommand(
  root: string,
  args: ParsedArgs,
  deps: UseDeps = {},
): Promise<number> {
  const [name] = args._;
  if (name === undefined) throw new Error("keysync use <name> [--confirm <fingerprint>] が必要");
  const store = new NodeWorkspaceStore(root);
  const from = await activeProfileName(store);
  if (from === undefined) {
    throw new Error("keysync.yaml が無い。keysync profile import で今の設定から作る");
  }
  const next = await loadProfileWorkspace(store, name);
  const host = await planHost(root, next, args, deps);
  const others = await otherDevices(store, from, next, host?.device);
  const header = { workspace: root, from, to: name, target: host?.summary ?? null, others };
  if (host?.blocked !== undefined) {
    print(header);
    throw new Error(`${host.blocked}。${from} のまま変えていない`);
  }

  const fingerprint = await fingerprintOf([from, name, host?.identity ?? null, others]);
  if (args.confirm === undefined) {
    print({ ...header, fingerprint, confirm: confirmCommand(name, args, fingerprint) });
    return 0;
  }
  if (String(args.confirm) !== fingerprint) {
    throw new Error(
      `fingerprint が一致しない: expected=${fingerprint} actual=${String(args.confirm)}`,
    );
  }

  const applied = await host?.apply();
  if (host !== undefined && applied?.ok === false) {
    const restored = await host.restore();
    print({ ...header, active: from, applied: applied.detail, restored });
    console.error(failure(from, restored));
    return 1;
  }
  try {
    await setActiveProfile(store, name);
  } catch (error) {
    if (host !== undefined) console.error(failure(from, await host.restore()));
    throw error;
  }
  print({ ...header, active: name, applied: applied?.detail ?? null });
  return 0;
}

function failure(from: string, restored: Outcome): string {
  return restored.ok
    ? `keysync: 切り替えに失敗したため、元の設定へ戻した。使う配列セットは ${from} のまま`
    : `keysync: 切り替えに失敗し、元の設定へも戻せなかった。使う配列セットは ${from} のまま。keysync use ${from} で反映し直す`;
}

/** このマシンで反映できる機器の計画。配列セットに対象の機器が無ければ `undefined`。 */
async function planHost(
  root: string,
  workspace: ProfileWorkspace,
  args: ParsedArgs,
  deps: UseDeps,
): Promise<HostPlan | undefined> {
  const platform = deps.platform ?? process.platform;
  if (platform === "darwin") return await planMac(root, workspace, args, deps);
  if (platform === "linux") return await planLinux(root, workspace, args, deps);
  return undefined;
}

async function planMac(
  root: string,
  workspace: ProfileWorkspace,
  args: ParsedArgs,
  deps: UseDeps,
): Promise<HostPlan | undefined> {
  const { profile, actions, devices } = workspace;
  if (devices["mac-ansi"] === undefined && devices["mac-jis"] === undefined) return undefined;
  const layout = layoutArg(args) ?? (await detectBuiltInLayout());
  if (layout === undefined) {
    throw new Error("内蔵キーボードの配列を検出できない。--layout ansi|jis を指定する");
  }
  const id = `mac-${layout}` as const;
  const device = devices[id];
  if (device === undefined) return undefined;
  const host = deps.kanataHost ?? createKanataHost();
  const config = args.config === undefined ? defaultKanataConfigPath() : resolve(`${args.config}`);
  const compiled = compileMac(profile, actions, id, device);
  const target = {
    root,
    profile: workspace,
    layout,
    path: macKeymapPath(layout),
    document: compiled.document,
    config,
    karabiner:
      args.karabiner === undefined ? defaultKarabinerConfigPath() : resolve(`${args.karabiner}`),
    host,
  };
  const planning = await planMacApplyAt(target);
  const common = describe(id, config, compiled.diagnostics, planning);
  if (planning.kind === "invalid") return { ...common, ...NOT_APPLICABLE };
  return {
    ...common,
    ...blockedBy("kanata", planning.check),
    async apply() {
      const result = await applyMacPlan(target, planning);
      return { ok: result.verify && result.reload?.kind !== "failed", detail: result };
    },
    async restore() {
      if (planning.current === undefined) await rm(config, { force: true });
      else await writeFileAtomic(config, planning.current);
      const reload = planning.current === undefined ? null : await host.reload();
      return { ok: reload?.kind !== "failed", detail: { config, reload } };
    },
  };
}

async function planLinux(
  root: string,
  workspace: ProfileWorkspace,
  args: ParsedArgs,
  deps: UseDeps,
): Promise<HostPlan | undefined> {
  const { profile, actions, devices } = workspace;
  const present = (["ansi", "jis"] as const).filter(
    (layout) => devices[`linux-${layout}`] !== undefined,
  );
  if (present.length === 0) return undefined;
  const layout = layoutArg(args) ?? (present.length === 1 ? present[0] : undefined);
  if (layout === undefined) {
    throw new Error("Linux の設定の配列を決められない。--layout ansi|jis を指定する");
  }
  const id = `linux-${layout}` as const;
  const device = devices[id];
  if (device === undefined) return undefined;
  const host = deps.keydHost ?? createKeydHost();
  const config = args.config === undefined ? KEYD_CONFIG_PATH : resolve(`${args.config}`);
  const compiled = compileLinux(profile, actions, id, device);
  const target = {
    root,
    profile: workspace,
    layout,
    path: linuxKeymapPath(layout),
    document: compiled.document,
    config,
    host,
  };
  const planning = await planLinuxApplyAt(target);
  const common = describe(id, config, compiled.diagnostics, planning);
  if (planning.kind === "invalid") return { ...common, ...NOT_APPLICABLE };
  let backup: string | null = null;
  return {
    ...common,
    ...blockedBy("keyd", planning.check),
    async apply() {
      const result = await applyLinuxPlan(target, planning);
      backup = result.backup;
      return {
        ok: result.install.ok && result.reload?.ok === true && result.verify,
        detail: result,
      };
    },
    async restore() {
      // sudo を断ったときなど、書き込む前に止まっていれば戻すものは無い。
      if ((await readOptional(config)) === planning.current) {
        return { ok: true, detail: { config, unchanged: true } };
      }
      if (backup === null) {
        return { ok: false, detail: { config, reason: "元の設定ファイルが無かった" } };
      }
      const install = await host.install(join(root, backup), config);
      const reload = install.ok ? await host.reload() : null;
      return { ok: reload?.ok === true, detail: { config, install, reload } };
    },
  };
}

/** error があって反映できない計画。`blocked` があるので `apply` と `restore` は呼ばれない。 */
const NOT_APPLICABLE = {
  blocked: "切り替え先の配列に error がある",
  apply: () => Promise.reject(new Error("error のある配列は反映しない")),
  restore: () => Promise.reject(new Error("反映していない")),
};

function describe(
  device: DeviceId,
  config: string,
  compiled: readonly Diagnostic[],
  planning: Awaited<ReturnType<typeof planMacApplyAt> | ReturnType<typeof planLinuxApplyAt>>,
): Pick<HostPlan, "device" | "summary" | "identity"> {
  const { plan } = planning;
  const planned = planning.kind === "planned" ? planning : undefined;
  return {
    device,
    summary: {
      device,
      config,
      changed: plan.changed,
      entries: plan.entries,
      diagnostics: [...compiled, ...plan.diagnostics],
      generated: planned?.generated ?? null,
      check: planned?.check ?? null,
    },
    identity: [device, config, plan.fingerprint, planned?.current ?? null],
  };
}

function blockedBy(
  tool: string,
  check: { readonly ok: boolean; readonly output: string } | undefined,
): { readonly blocked?: string } {
  if (check === undefined) return { blocked: `${tool} が見つからない` };
  return check.ok ? {} : { blocked: `${tool} の検査が通らない: ${check.output}` };
}

/** ここでは反映しない機器と、切り替えで内容が変わるか。読めない配列セットへは切り替えない。 */
async function otherDevices(
  store: NodeWorkspaceStore,
  from: string,
  next: ProfileWorkspace,
  applied: DeviceId | undefined,
): Promise<readonly { readonly device: DeviceId; readonly changed: boolean | null }[]> {
  // 今の配列セットが壊れていても、別の配列セットへは移れるようにする。
  const current = await loadProfileWorkspace(store, from).catch(() => undefined);
  return presentDevices(next.devices)
    .filter((device) => device !== applied)
    .map((device) => {
      const after = renderView(next, device);
      return {
        device,
        changed: current === undefined ? null : renderView(current, device) !== after,
      };
    });
}

function layoutArg(args: ParsedArgs): MacKeyboardLayout | undefined {
  const value = args.layout;
  if (value === undefined || value === "ansi" || value === "jis") return value;
  throw new Error(`--layout が未対応: ${String(value)}`);
}

/** 計画と同じ対象を指す確認のコマンド。渡された引数を落とすと、別の対象の計画になる。 */
function confirmCommand(name: string, args: ParsedArgs, fingerprint: string): string {
  const passed = ["workspace", "layout", "config", "karabiner"].flatMap((key) =>
    args[key] === undefined ? [] : [`--${key} ${JSON.stringify(args[key])}`],
  );
  return ["keysync use", name, ...passed, "--confirm", fingerprint].join(" ");
}

async function fingerprintOf(parts: readonly unknown[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(["use-v1", ...parts]));
  return `use-v1-${(await sha256Hex(bytes, webcrypto)).slice(0, 16)}`;
}

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}
