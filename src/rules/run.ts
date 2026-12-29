/**
 * workspace の `rules.ts` で配列セットを検査する。
 *
 * 型を検査してから、ファイルにも通信にも触れない子プロセスで動かす（ADR 0062）。
 */

import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { presentDevices } from "../core/profile/assignments.ts";
import { DEVICE_IDS, type DeviceId } from "../core/profile/positions.ts";
import { createDiagnostic, type Diagnostic } from "../core/validation/types.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import {
  activeProfileName,
  loadProfileWorkspace,
  PROFILE_LAYOUT,
  type ProfileWorkspace,
} from "../workspace/profile-files.ts";
import { ruleKeymap, ruleSubject } from "./keymap.ts";
import type { SandboxInput } from "./sandbox.ts";

/** workspace の直下に置く、ルールのファイル。 */
export const RULES_FILE = "rules.ts";

const REPOSITORY = resolve(import.meta.dirname, "..", "..");
const KIT = join(import.meta.dirname, "kit.ts");
const SANDBOX = join(import.meta.dirname, "sandbox.ts");
/** 終わらないルールを止めるまでの時間（ms）。 */
const TIME_LIMIT = 5000;

/** 機器ごとの診断。 */
export type RuleDiagnostics = ReadonlyMap<DeviceId, readonly Diagnostic[]>;

interface Found {
  readonly device: DeviceId;
  readonly rule: string;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly at?: { readonly layer: string; readonly position: string };
}

/** 型の検査は時間がかかるので、直前と同じ中身ならやり直さない。 */
let typed: { readonly source: string; readonly errors: Promise<string> } | undefined;

/**
 * 今使っている配列セットを検査する。`rules.ts` が無ければ `undefined`。
 *
 * 配列セットの無い workspace に `rules.ts` だけがあるときは、検査できないので error にする。
 */
export async function checkActiveRules(root: string): Promise<RuleDiagnostics | undefined> {
  if ((await readRules(root)) === undefined) return undefined;
  const store = new NodeWorkspaceStore(root);
  if ((await activeProfileName(store)) === undefined) {
    return failed(DEVICE_IDS, `${PROFILE_LAYOUT.workspace} が無い。keysync profile import で作る`);
  }
  return await checkRules(root, await loadProfileWorkspace(store));
}

/** 機器 1 台ぶんの診断。`workspace` を省くと、今使っている配列セット。反映の手順が使う。 */
export async function deviceRules(
  root: string,
  device: DeviceId,
  workspace?: ProfileWorkspace,
): Promise<readonly Diagnostic[]> {
  const found = await (workspace === undefined
    ? checkActiveRules(root)
    : checkRules(root, workspace));
  return found?.get(device) ?? [];
}

/**
 * 配列セットを `rules.ts` で検査する。`rules.ts` が無ければ `undefined`。
 *
 * ルールを動かせなかったときは、すべての機器に error を 1 件ずつ返す。検査していない配列を、
 * 違反が無いものとして扱わせないためである。
 */
export async function checkRules(
  root: string,
  workspace: ProfileWorkspace,
): Promise<RuleDiagnostics | undefined> {
  const source = await readRules(root);
  if (source === undefined) return undefined;
  const { profile, actions } = workspace;
  const devices = presentDevices(workspace.devices);
  try {
    if (typed?.source !== source) typed = { source, errors: typeErrors(source) };
    const errors = await typed.errors;
    if (errors !== "") throw new Error(errors);
    const found = await runSandbox({
      kit: await readFile(KIT, "utf8"),
      rules: source,
      keymaps: JSON.stringify(devices.map((device) => ruleKeymap(profile, actions, device))),
    });
    return new Map(
      devices.map((device) => [
        device,
        found
          .filter((violation) => violation.device === device)
          .map(({ rule, severity, message, at }) =>
            createDiagnostic(
              `rules/${rule}`,
              severity,
              ruleSubject(device, profile.layers, at),
              message,
              { message },
            ),
          ),
      ]),
    );
  } catch (error) {
    return failed(devices, error instanceof Error ? error.message : String(error));
  }
}

function failed(devices: readonly DeviceId[], reason: string): RuleDiagnostics {
  const message = `${RULES_FILE} で検査できない: ${reason}`;
  const failure = createDiagnostic("rules/failed", "error", { kind: "document" }, message, {
    message,
  });
  return new Map(devices.map((device) => [device, [failure]]));
}

async function readRules(root: string): Promise<string | undefined> {
  try {
    return await readFile(join(root, RULES_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** 型の誤り。無ければ空文字列。 */
async function typeErrors(source: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "keysync-rules-"));
  try {
    await writeFile(join(directory, RULES_FILE), source);
    await writeFile(
      join(directory, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "esnext",
          module: "esnext",
          moduleResolution: "bundler",
          erasableSyntaxOnly: true,
          lib: ["es2023"],
          types: [],
          paths: { "keysync/rules": [KIT] },
        },
        files: [RULES_FILE],
      }),
    );
    return await new Promise((done, fail) => {
      execFile(
        join(REPOSITORY, "node_modules", ".bin", "tsc"),
        ["--project", directory, "--pretty", "false"],
        { cwd: directory },
        (error, stdout) => {
          if (error === null) done("");
          else if (stdout.trim() !== "") done(stdout.trim());
          else fail(error);
        },
      );
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function runSandbox(input: SandboxInput): Promise<readonly Found[]> {
  const child = spawn(
    process.execPath,
    [
      "--permission",
      `--allow-fs-read=${SANDBOX}`,
      "--experimental-vm-modules",
      "--disallow-code-generation-from-strings",
      "--no-warnings",
      SANDBOX,
    ],
    { env: {}, stdio: ["pipe", "pipe", "pipe"], timeout: TIME_LIMIT, killSignal: "SIGKILL" },
  );
  const closed = new Promise<NodeJS.Signals | null>((done, fail) => {
    child.once("error", fail);
    child.once("close", (_, signal) => done(signal));
  });
  // 先に止まった子プロセスへ書くと EPIPE になる。理由は終了の結果から伝える。
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify(input));
  const [output, errors, signal] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    closed,
  ]);
  if (signal !== null) throw new Error(`${TIME_LIMIT / 1000} 秒以内に終わらない`);
  if (output === "") throw new Error(errors.trim() || "結果が無い");
  const result = JSON.parse(output) as
    | { readonly kind: "checked"; readonly found: string }
    | { readonly kind: "failed"; readonly message: string };
  if (result.kind === "failed") throw new Error(result.message);
  return JSON.parse(result.found) as readonly Found[];
}
