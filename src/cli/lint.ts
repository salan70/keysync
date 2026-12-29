/** 配列セットを利用者のルールで検査する CLI（ADR 0062）。実機にも OS の設定にも触れない。 */

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { summarize } from "../core/validation/types.ts";
import { checkActiveRules, checkRules, RULES_FILE } from "../rules/run.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import { loadProfileWorkspace } from "../workspace/profile-files.ts";
import type { ParsedArgs } from "./main.ts";

const SAMPLE = `import { assigned, defineRules, letters } from "keysync/rules";

export default defineRules([
  {
    name: "letters",
    severity: "error",
    check: assigned(letters),
  },
]);
`;

export async function lintCommand(root: string, args: ParsedArgs): Promise<number> {
  if (args.init === true) {
    // 既にあるファイルは上書きしない。
    await writeFile(join(root, RULES_FILE), SAMPLE, { flag: "wx" });
  }
  const found = await (args.profile === undefined
    ? checkActiveRules(root)
    : checkRules(
        root,
        await loadProfileWorkspace(new NodeWorkspaceStore(root), String(args.profile)),
      ));
  if (found === undefined) {
    throw new Error(`${RULES_FILE} が無い。keysync lint --init で見本を作る`);
  }
  const summary = summarize([...found.values()].flat());
  console.log(
    JSON.stringify(
      {
        workspace: root,
        rules: RULES_FILE,
        summary,
        devices: [...found].map(([id, diagnostics]) => ({ id, diagnostics })),
      },
      null,
      2,
    ),
  );
  return summary.error > 0 ? 1 : 0;
}
