// fixture の設定で Web UI を開き、画面ごとに PNG を撮る。
//
// 見た目を変えたあとの自己レビューに使う。基準画像との比較はしない。
// 一時 workspace と偽の kanata だけを使い、実機、OS のキー設定、本物の workspace には触れない。
// Playwright はリポジトリの依存に入れず、環境に入っているものを使う（docs/development/cloud.md）。
//
// 使い方: tsx tools/shoot-ui.ts [画面名...] [--theme light|dark] [--size 1440x900] [--out <dir>]

import { webcrypto } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { main as keysync } from "../src/cli/main.ts";
import type { KanataHost } from "../src/kanata/node.ts";
import { createMacApi } from "../src/server/mac-api.ts";
import { createUiServer, UI_HOST } from "../src/server/main.ts";
import { createWorkspaceApi } from "../src/server/workspace-api.ts";

const FIXTURES = resolve(import.meta.dirname, "..", "fixtures");

/** キーボードごとの、編集欄を撮るときに選ぶキーと、「⋯」から開く画面。 */
const TARGETS = {
  cornix: { key: "1,2", panels: ["overview", "behaviors", "validation", "device", "files"] },
  "mac-jis": { key: "s", panels: ["validation", "device", "typing", "files"] },
} as const;
const SHOTS: readonly {
  readonly name: string;
  readonly target: string;
  /** 開くまでに押すもの。 */
  readonly clicks: readonly string[];
}[] = Object.entries(TARGETS).flatMap(([name, { key, panels }]) => {
  const target = name.replace("mac-", "");
  return [
    { name: `${name}-keymap`, target, clicks: [] },
    { name: `${name}-editor`, target, clicks: [`[data-key="${key}"]`] },
    {
      name: `${name}-shortcuts`,
      target,
      clicks: [`[data-key="${key}"]`, "#set-shortcuts", '[data-keycode="SGUI(KC_V)"]'],
    },
    ...panels.map((panel) => ({
      name: `${name}-${panel}`,
      target,
      clicks: ["[data-more]", `[data-panel="${panel}"]`],
    })),
  ];
});

/** 使う分だけの Playwright の型。依存に入れないため、型もここに置く。 */
interface Page {
  goto(url: string): Promise<unknown>;
  on(event: "pageerror", listener: (error: Error) => void): void;
  locator(selector: string): {
    click(): Promise<void>;
  };
  evaluate(script: string): Promise<unknown>;
  screenshot(options: { path: string; animations: "disabled" }): Promise<unknown>;
  close(): Promise<void>;
}
interface Browser {
  newPage(options: {
    viewport: { width: number; height: number };
    deviceScaleFactor: number;
    colorScheme: "light" | "dark";
    locale: string;
    reducedMotion: "reduce";
  }): Promise<Page>;
  close(): Promise<void>;
}

function loadChromium(): { launch(): Promise<Browser> } {
  try {
    // NODE_PATH に置かれた共有の Playwright も見つけるため、ESM の import ではなく require で読む。
    return createRequire(import.meta.url)("playwright").chromium;
  } catch {
    throw new Error("Playwright が見つからない。NODE_PATH で置き場所を指す");
  }
}

/** kanata が入っていない環境のふりをする。 */
const noKanata: KanataHost = {
  check: async () => undefined,
  reload: async () => ({ kind: "not-running" }),
  reachable: async () => false,
  binary: async () => undefined,
  keyboards: async () => undefined,
};

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      theme: { type: "string", default: "light" },
      size: { type: "string", default: "1440x900" },
      out: { type: "string" },
    },
  });
  const theme = values.theme;
  if (theme !== "light" && theme !== "dark") throw new Error("--theme は light か dark");
  const size = /^(\d+)x(\d+)$/.exec(values.size);
  if (size === null) throw new Error("--size は 1440x900 の形");
  const unknown = positionals.filter((name) => !SHOTS.some((shot) => shot.name === name));
  if (unknown.length > 0) {
    const names = SHOTS.map((shot) => shot.name).join("、");
    throw new Error(`知らない画面: ${unknown.join("、")}（使える名前: ${names}）`);
  }
  const shots = SHOTS.filter((shot) => positionals.length === 0 || positionals.includes(shot.name));
  const chromium = loadChromium();
  const out =
    values.out === undefined
      ? await mkdtemp(join(tmpdir(), "keysync-shots-"))
      : resolve(values.out);
  await mkdir(out, { recursive: true });

  const root = await mkdtemp(join(tmpdir(), "keysync-shoot-"));
  const server = await serve(root);
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    for (const shot of shots) {
      const page = await browser.newPage({
        viewport: { width: Number(size[1]), height: Number(size[2]) },
        deviceScaleFactor: 2,
        colorScheme: theme,
        locale: "ja-JP",
        reducedMotion: "reduce",
      });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(server.origin);
      await page.locator(`[data-target="${shot.target}"]`).click();
      for (const selector of shot.clicks) await page.locator(selector).click();
      // キーの文字は font の読み込み前に測られるので、読み込み後に測り直させる。
      await page.evaluate(`document.fonts.ready.then(() => {
        window.dispatchEvent(new Event("resize"));
        return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      })`);
      const path = join(out, `${shot.name}-${theme}.png`);
      await page.screenshot({ path, animations: "disabled" });
      console.log(path);
      if (errors.length > 0) throw new Error(`${shot.name} の画面でエラー: ${errors.join(" / ")}`);
      await page.close();
    }
  } finally {
    await browser?.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  }
}

/** fixture の workspace を作り、空いている port で画面を配る。 */
async function serve(root: string): Promise<{ origin: string; close: () => void }> {
  const cornix = join(FIXTURES, "cornix-lp");
  const imported = await keysync([
    "import",
    "vil",
    join(cornix, "baseline.vil"),
    "--definition",
    join(cornix, "vial-definition-v1.12.json"),
    "--workspace",
    root,
  ]);
  if (imported !== 0) throw new Error("fixture を workspace に入れられない");
  await copyFile(
    join(FIXTURES, "mac-keyboard", "desired.yaml"),
    join(root, "mac-keyboard.jis.yaml"),
  );
  await copyFile(join(FIXTURES, "profile", "actions.yaml"), join(root, "actions.yaml"));
  const workspace = createWorkspaceApi({ root });
  const mac = createMacApi({
    root,
    config: join(root, "live", "kanata.kbd"),
    karabiner: join(root, "live", "karabiner.json"),
    host: noKanata,
    detectLayout: async () => "jis",
    crypto: webcrypto,
  });
  const port = await freePort();
  const origin = `http://${UI_HOST}:${port}`;
  const server = createUiServer({
    origin,
    api: async (path, body) => (await workspace(path, body)) ?? (await mac(path, body)),
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail).listen(port, UI_HOST, done);
  });
  return { origin, close: () => server.close() };
}

/** API は origin を port まで照合するので、待ち受ける前に port を決める。 */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, UI_HOST, done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return port;
}

try {
  await main();
} catch (error) {
  console.error(`shoot: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
