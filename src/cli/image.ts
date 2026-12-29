/** `keysync image`。使っている配列か、`--profile` の配列セットを、機器ごとの画像にする。 */

import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { create } from "fontkit";
import { parseDefinition } from "../core/definition/parse.ts";
import { parseKeymapYaml } from "../core/keymap-yaml/parse.ts";
import { createKeycodeTable } from "../core/keycode/table.ts";
import { buildKeymapView } from "../core/model/keymap-view.ts";
import { DEVICE_IDS, type DeviceId } from "../core/profile/positions.ts";
import type { MacKeymapDocument } from "../core/mac-keymap/types.ts";
import { analyzeReachability } from "../core/validation/reachability.ts";
import { drawKeymap, type KeymapPicture } from "../image/keymap-image.ts";
import { createLettering, type Lettering } from "../image/lettering.ts";
import { IMAGE_THEMES, imageColors } from "../image/theme.ts";
import { cornixCells, macCells } from "../ui/board-cells.ts";
import {
  EMPTY_LABELS,
  parseLabelsYaml,
  withActionLabels,
  type WorkspaceLabels,
} from "../workspace/labels.ts";
import { readDefinitionBinding, WORKSPACE_LAYOUT } from "../workspace/layout.ts";
import { readLinuxKeymapFor } from "../workspace/linux-keymap-file.ts";
import { readMacKeymapFor } from "../workspace/mac-keymap-file.ts";
import { NodeWorkspaceStore } from "../workspace/node.ts";
import { openWorkspace } from "../workspace/open.ts";
import {
  activeProfileName,
  loadProfileWorkspace,
  type ProfileWorkspace,
  readImageSettings,
} from "../workspace/profile-files.ts";
import { profileReader } from "../workspace/profile-store.ts";
import type { WorkspaceFileStore } from "../workspace/types.ts";
import type { ParsedArgs } from "./main.ts";

type Reader = Pick<WorkspaceFileStore, "readText" | "readBytes">;

const STYLES = resolve(import.meta.dirname, "..", "ui", "styles", "tokens");
/**
 * PNG の横幅（px）。重ねた図は文字が小さいので、スマホで拡大してもにじまない幅にする。
 * 縦に長い図は、Git に置いても重くならないよう（1 枚 500 KB 未満が目安）幅を抑える。
 */
const PNG_WIDTH = { overview: 2000, layers: 1300 } as const;
/** 一覧の先頭に置く印。この印の無い README.md は、人が書いたものとみなして上書きしない。 */
const INDEX_MARK = "<!-- keysync image が作る。直接編集しない -->";
const VIEW_NAMES = { overview: "全レイヤーを重ねた図", layers: "レイヤーごとの図" } as const;

export async function imageCommand(root: string, args: ParsedArgs): Promise<number> {
  const files = new NodeWorkspaceStore(root);
  const active = await activeProfileName(files);
  const name = args.profile === undefined ? active : String(args.profile);
  const workspace = name === undefined ? undefined : await loadProfileWorkspace(files, name);
  const store: Reader =
    workspace === undefined ? openWorkspace(root) : profileReader(files, workspace);
  const settings = await readImageSettings(store);
  const theme =
    args.theme === undefined
      ? settings.theme
      : IMAGE_THEMES.find((candidate) => candidate === args.theme);
  if (theme === undefined) throw new Error("--theme は light か dark");
  const out = resolve(
    root,
    String(args.out ?? (name === active ? "images" : join("images", String(name)))),
  );
  const output = new NodeWorkspaceStore(out);
  const index = await output.readText("README.md");
  if (index !== undefined && !index.startsWith(INDEX_MARK)) {
    throw new Error(`${join(out, "README.md")} は keysync が作ったものではないので上書きしない`);
  }

  const labels = await imageLabels(store, workspace);
  const pictures = (
    await Promise.all(
      (settings.devices ?? DEVICE_IDS).map(async (id) => {
        const picture = await readPicture(store, id, labels);
        return picture === undefined ? [] : [{ id, picture }];
      }),
    )
  ).flat();
  if (pictures.length === 0) throw new Error("画像にできる配列が無い");

  const colors = imageColors(await readFile(join(STYLES, "color.css"), "utf8"), theme);
  const letters = await readLettering();
  const written: string[] = [];
  const sections: string[] = [];
  for (const { id, picture } of pictures) {
    sections.push(`## ${picture.title}`);
    for (const view of settings.views) {
      const svg = drawKeymap(picture, view, colors, letters);
      for (const format of settings.formats) {
        const name = `${id}-${view}.${format}`;
        await (format === "svg"
          ? output.writeText(name, svg)
          : output.writeBytes(
              name,
              new Resvg(svg, {
                fitTo: { mode: "width", value: PNG_WIDTH[view] },
                font: { loadSystemFonts: false },
              })
                .render()
                .asPng(),
            ));
        written.push(name);
      }
      sections.push(`![${VIEW_NAMES[view]}](./${id}-${view}.${settings.formats[0]})`);
    }
  }
  await output.writeText("README.md", `${[INDEX_MARK, "# キー配列", ...sections].join("\n\n")}\n`);
  written.push("README.md");
  if (letters.missing.size > 0) {
    console.error(
      `keysync: 画像に出せない文字を省いた: ${[...letters.missing].join(" ")}（絵文字は使えない）`,
    );
  }
  console.log(JSON.stringify({ directory: out, theme, written }, null, 2));
  return 0;
}

async function readLettering(): Promise<Lettering> {
  const font = create(await readFile(join(STYLES, "fonts", "LINESeedJP-Bold.woff2")));
  if (!("layout" in font)) throw new Error("フォントを 1 書体として読めない");
  return createLettering(font);
}

/** 表示名。配列セットの layer 名とショートカット名を、`labels.yaml` より優先する。 */
async function imageLabels(
  store: Reader,
  workspace: ProfileWorkspace | undefined,
): Promise<WorkspaceLabels> {
  const text = await store.readText(WORKSPACE_LAYOUT.labels);
  const labels = text === undefined ? EMPTY_LABELS : parseLabelsYaml(text);
  if (workspace === undefined) return labels;
  const { profile, actions } = workspace;
  const layers = profile.layers.flatMap((name, layer): [number, string][] =>
    // 取り込みが補った名前は番号と同じ情報しか持たない。
    name === `layer${layer}` ? [] : [[layer, name]],
  );
  return withActionLabels({ ...labels, layers: new Map([...labels.layers, ...layers]) }, actions);
}

async function readPicture(
  store: Reader,
  id: DeviceId,
  labels: WorkspaceLabels,
): Promise<KeymapPicture | undefined> {
  switch (id) {
    case "cornix":
      return readCornixPicture(store, labels);
    case "mac-ansi":
      return hostPicture("Mac ANSI", (await readMacKeymapFor(store, "ansi"))?.document, labels);
    case "mac-jis":
      return hostPicture("Mac JIS", (await readMacKeymapFor(store, "jis"))?.document, labels);
    case "linux-ansi":
      return hostPicture("Linux ANSI", (await readLinuxKeymapFor(store, "ansi"))?.document, labels);
    case "linux-jis":
      return hostPicture("Linux JIS", (await readLinuxKeymapFor(store, "jis"))?.document, labels);
  }
}

async function readCornixPicture(
  store: Reader,
  labels: WorkspaceLabels,
): Promise<KeymapPicture | undefined> {
  const text = await store.readText(WORKSPACE_LAYOUT.keymap);
  if (text === undefined) return undefined;
  const { document, binding } = parseKeymapYaml(text);
  const definition = parseDefinition(
    await readDefinitionBinding(store, binding.definitionPath, binding.definitionDigest, webcrypto),
  );
  const view = buildKeymapView(document, definition);
  const table = createKeycodeTable(definition, view.capacities);
  const layers = [...analyzeReachability(document).reachable].sort((a, b) => a - b);
  return {
    title: "Cornix LP",
    labels,
    layers: layers.map((number) => ({
      number,
      cells: cornixCells(view, document, number, labels, table),
    })),
  };
}

/** Linux の設定は、位置と keycode の語彙と `layers` の形が Mac と同じなので、同じ盤面で描く。 */
function hostPicture(
  title: string,
  document: Pick<MacKeymapDocument, "layout" | "layers"> | undefined,
  labels: WorkspaceLabels,
): KeymapPicture | undefined {
  if (document === undefined) return undefined;
  const layers = [...new Set([0, ...document.layers.keys()])].sort((a, b) => a - b);
  return {
    title,
    labels,
    layers: layers.map((number) => ({ number, cells: macCells(document, number, labels) })),
  };
}
