/**
 * ルールを動かす子プロセスの入口。`run.ts` だけが起動する。
 *
 * ルールは、JavaScript の標準の機能しか無い文脈で動かす。`process` も `fetch` も `import` も
 * 届かないので、受け取った配列から結果を計算することしかできない。文脈をまたぐのは
 * JSON の文字列だけにし、外の object をたどって抜け出す道を作らない。
 */

import { stripTypeScriptTypes } from "node:module";
import { createContext, SourceTextModule } from "node:vm";
import { text } from "node:stream/consumers";

export interface SandboxInput {
  /** `kit.ts` と `rules.ts` の中身。 */
  readonly kit: string;
  readonly rules: string;
  /** `Keymap[]` の JSON。 */
  readonly keymaps: string;
}

const MAIN = `
import rules from "rules";
if (!Array.isArray(rules)) throw new Error("rules.ts は defineRules([...]) を export default する");
const names = new Set();
for (const rule of rules) {
  if (typeof rule?.name !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(rule.name))
    throw new Error("ルールの名前は英小文字、数字、- だけ: " + String(rule?.name));
  if (names.has(rule.name)) throw new Error("ルールの名前が重複している: " + rule.name);
  names.add(rule.name);
}
globalThis.result = JSON.stringify(JSON.parse(globalThis.input).flatMap((keymap) =>
  rules
    .filter((rule) => rule.devices === undefined || rule.devices.includes(keymap.device))
    .flatMap((rule) => {
      try {
        const found = rule.check(keymap);
        if (!Array.isArray(found)) throw new Error("check は違反の配列を返す");
        return found.map(({ message, at }) => ({
          device: keymap.device,
          rule: rule.name,
          severity: rule.severity === "error" ? "error" : "warning",
          message: String(message),
          ...(at === undefined ? {} : { at: { layer: String(at.layer), position: String(at.position) } }),
        }));
      } catch (error) {
        throw new Error(rule.name + ": " + (error?.message ?? String(error)));
      }
    }),
));
`;

const input = JSON.parse(await text(process.stdin)) as SandboxInput;
try {
  const context = createContext(Object.create(null) as object, {
    codeGeneration: { strings: false, wasm: false },
  });
  const load = (identifier: string, source: string): SourceTextModule =>
    new SourceTextModule(source, { context, identifier });
  // 同じ配列には必ず同じ結果を返させる。
  await run(load("setup", "delete globalThis.Date; delete Math.random;"));
  context["input"] = input.keymaps;
  const kit = load("keysync/rules", stripTypeScriptTypes(input.kit));
  const rules = load("rules.ts", stripTypeScriptTypes(input.rules));
  const main = load("main", MAIN);
  await main.link((specifier, referrer) => {
    if (specifier === "rules" && referrer === main) return rules;
    if (specifier === "keysync/rules") return kit;
    throw new Error(`rules.ts から import できるのは keysync/rules だけ: ${specifier}`);
  });
  await main.evaluate();
  process.stdout.write(JSON.stringify({ kind: "checked", found: String(context["result"]) }));
} catch (error) {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String(error.message)
      : String(error);
  process.stdout.write(JSON.stringify({ kind: "failed", message }));
}

async function run(module: SourceTextModule): Promise<void> {
  await module.link(() => {
    throw new Error("import は無い");
  });
  await module.evaluate();
}
