import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { main } from "./main.ts";

const MAC = join(import.meta.dirname, "../../fixtures/mac-keyboard/desired.yaml");

async function macWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "keysync-image-"));
  await copyFile(MAC, join(root, "mac-keyboard.jis.yaml"));
  return root;
}

function silence(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, "log", (text: string) => lines.push(text));
  t.mock.method(console, "error", (text: string) => lines.push(text));
  return lines;
}

test("設定のある機器だけを画像にし、一覧から参照する。2 回作っても同じになる", async (t) => {
  silence(t);
  const root = await macWorkspace();
  strictEqual(await main(["image", "--workspace", root]), 0);
  const images = join(root, "images");
  deepStrictEqual((await readdir(images)).sort(), [
    "README.md",
    "mac-jis-layers.png",
    "mac-jis-overview.png",
  ]);
  const png = await readFile(join(images, "mac-jis-overview.png"));
  strictEqual(png.subarray(1, 4).toString("latin1"), "PNG");
  strictEqual(png.readUInt32BE(16), 2000);
  match(await readFile(join(images, "README.md"), "utf8"), /\(\.\/mac-jis-overview\.png\)/);

  strictEqual(await main(["image", "--workspace", root]), 0);
  ok(png.equals(await readFile(join(images, "mac-jis-overview.png"))));
});

test("見せ方は keysync.yaml の images に従う", async (t) => {
  silence(t);
  const root = await macWorkspace();
  strictEqual(await main(["profile", "import", "--workspace", root]), 0);
  await writeFile(
    join(root, "keysync.yaml"),
    "schema: keysync/workspace@1\nprofile: main\nimages: { theme: dark, views: [layers], formats: [svg] }\n",
  );
  strictEqual(await main(["image", "--workspace", root]), 0);
  deepStrictEqual((await readdir(join(root, "images"))).sort(), [
    "README.md",
    "mac-jis-layers.svg",
  ]);
});

test("人が書いた README.md は上書きしない", async (t) => {
  const lines = silence(t);
  const root = await macWorkspace();
  await writeFile(join(root, "README.md"), "# 手書き\n");
  strictEqual(await main(["image", "--out", ".", "--workspace", root]), 1);
  match(lines.join("\n"), /上書きしない/);
  strictEqual(await readFile(join(root, "README.md"), "utf8"), "# 手書き\n");
});
