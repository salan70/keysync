import { deepEqual, equal, match, notEqual, ok, throws } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { MacKeymapDocument } from "../core/mac-keymap/types.ts";
import { macCells } from "../ui/board-cells.ts";
import { EMPTY_LABELS } from "../workspace/labels.ts";
import { drawKeymap, type KeymapPicture } from "./keymap-image.ts";
import { createLettering, type LetterFont } from "./lettering.ts";
import { imageColors } from "./theme.ts";

const css = await readFile(
  join(import.meta.dirname, "..", "ui", "styles", "tokens", "color.css"),
  "utf8",
);

/** 1 文字の幅が 500 で、絵文字を持たないフォント。path に文字を入れ、描いた順を読めるようにする。 */
const font: LetterFont = {
  unitsPerEm: 1000,
  capHeight: 700,
  hasGlyphForCodePoint: (codePoint) => codePoint < 0xfe00,
  layout: (text) => ({
    glyphs: [...text].map((character) => ({
      path: { toSVG: () => `M${character.codePointAt(0)}` },
    })),
    positions: [...text].map(() => ({ xAdvance: 500 })),
  }),
};

function picture(layers: MacKeymapDocument["layers"]): KeymapPicture {
  return {
    title: "Mac <ANSI>",
    labels: EMPTY_LABELS,
    layers: [...layers.keys()].map((number) => ({
      number,
      cells: macCells({ layout: "ansi", layers }, number, EMPTY_LABELS),
    })),
  };
}

test("配色は color.css の明暗それぞれの値を参照の先まで解決する", () => {
  const light = imageColors(css, "light");
  const dark = imageColors(css, "dark");
  deepEqual([...light.layers.keys()], [1, 2, 3, 4]);
  for (const color of [light.background, dark.background, ...dark.layers.values()]) {
    match(color, /^#[0-9a-f]{6}$/);
  }
  notEqual(light.background, dark.background);
  notEqual(light.layers.get(1), dark.layers.get(1));
  throws(() => imageColors("", "light"), /color-background/);
});

test("収まらない文字は幅に合わせて縮め、フォントに無い記号は線で描く", () => {
  const letters = createLettering(font);
  const style = { x: 0, y: 0, size: 40, fill: "#000000" };
  match(letters.draw("AB", style), /scale\(0\.04 -0\.04\)/);
  match(letters.draw("AB", { ...style, maxWidth: 20 }), /scale\(0\.02 -0\.02\)/);
  match(letters.draw("⌘", style), /stroke="#000000"/);
  equal(letters.measure("⌘A"), 0.82 + 0.5);
  equal(letters.missing.size, 0);
});

test("描けない文字は省いて報告し、絵文字の見た目を選ぶ文字は数えない", () => {
  const letters = createLettering(font);
  equal(letters.draw("👻\ufe0f", { x: 0, y: 0, size: 40, fill: "#000000" }), "");
  deepEqual([...letters.missing], ["👻"]);
});

test("レイヤーごとの図は、レイヤーとそこへ移るキーを同じ色で塗る", () => {
  const colors = imageColors(css, "light");
  const layers = new Map([
    [0, new Map([["caps_lock", "MO(2)"]])],
    [2, new Map([["h", "KC_LEFT"]])],
  ]);
  const svg = drawKeymap(picture(layers), "layers", colors, createLettering(font));
  equal(svg.split(`fill="${colors.layers.get(2)}"`).length - 1, 2);
  match(svg, /<title>Mac &lt;ANSI><\/title>/);
  ok(!svg.includes("<text"));
});

test("重ねた図は、下と違う割り当てだけを札にし、5 つ目からのレイヤーを省いたと書く", () => {
  const colors = imageColors(css, "light");
  const base = new Map([["h", "KC_X"]]);
  const draw = (upper: string, count = 1): string =>
    drawKeymap(
      picture(
        new Map([
          [0, base],
          ...Array.from({ length: count }, (_, index): [number, Map<string, string>] => [
            index + 1,
            new Map([["h", upper]]),
          ]),
        ]),
      ),
      "overview",
      colors,
      createLettering(font),
    );
  const fills = (svg: string): number => svg.split(`fill="${colors.layers.get(1)}"`).length - 1;
  equal(fills(draw("KC_X")), 1);
  equal(fills(draw("KC_LEFT")), 2);
  const omitted = `M${"省".codePointAt(0)}`;
  ok(!draw("KC_LEFT", 4).includes(omitted));
  ok(draw("KC_LEFT", 5).includes(omitted));
});
