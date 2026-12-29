/**
 * 文字を SVG の path に変える。
 *
 * 画像を開く環境にフォントが無くても同じ見た目になるよう、`<text>` を使わない。
 * ⌘ などの記号は Web UI のフォントに無いので、ここで線として描く。
 */

/** 文字の形と送り幅を返すもの。`fontkit` の Font から、使う分だけを抜き出す。 */
export interface LetterFont {
  readonly unitsPerEm: number;
  readonly capHeight: number;
  hasGlyphForCodePoint(codePoint: number): boolean;
  layout(text: string): {
    readonly glyphs: readonly { readonly path: { toSVG(): string } }[];
    readonly positions: readonly { readonly xAdvance: number }[];
  };
}

interface Symbol {
  readonly width: number;
  /** em を 1000 とした線。y は下向きで、0 が baseline。 */
  readonly path: string;
}

/** 絵文字をつなぐ文字と、見た目を選ぶ文字。 */
const INVISIBLE: ReadonlySet<string> = new Set(["\u200d", "\ufe0e", "\ufe0f"]);

const SYMBOL_EM = 1000;
const SYMBOL_STROKE = 80;

const SYMBOLS: Readonly<Record<string, Symbol>> = {
  "⌘": {
    width: 820,
    path: [
      "M280 -509H540V-249H280Z",
      "M280 -509H185A95 95 0 1 1 280 -604Z",
      "M540 -509V-604A95 95 0 1 1 635 -509Z",
      "M540 -249H635A95 95 0 1 1 540 -154Z",
      "M280 -249V-154A95 95 0 1 1 185 -249Z",
    ].join(""),
  },
  "⌥": { width: 820, path: "M80 -620H290L530 -138H740M490 -620H740" },
  "⌃": { width: 700, path: "M130 -270L350 -500L570 -270" },
  "⇧": { width: 800, path: "M400 -700L100 -390H250V-80H550V-390H700Z" },
  "⇪": { width: 800, path: "M400 -740L100 -450H250V-230H550V-450H700ZM250 -80H550" },
  "⌫": { width: 920, path: "M310 -630H830V-128H310L80 -379ZM460 -490L680 -268M680 -490L460 -268" },
  "⏎": { width: 860, path: "M740 -620V-330H120M300 -510L120 -330L300 -150" },
  "⇥": { width: 840, path: "M80 -379H620M440 -560L620 -379L440 -198M750 -590V-168" },
};

interface Run {
  readonly symbol: Symbol | undefined;
  readonly text: string;
}

/** 記号と、フォントで描く続きの文字に分ける。 */
function runs(text: string): readonly Run[] {
  const result: Run[] = [];
  let plain = "";
  for (const character of text) {
    const symbol = SYMBOLS[character];
    if (symbol === undefined) {
      plain += character;
      continue;
    }
    if (plain !== "") result.push({ symbol: undefined, text: plain });
    plain = "";
    result.push({ symbol, text: character });
  }
  if (plain !== "") result.push({ symbol: undefined, text: plain });
  return result;
}

export interface LetterStyle {
  readonly x: number;
  /** 大文字の高さの中央。 */
  readonly y: number;
  readonly size: number;
  readonly fill: string;
  /** これより広ければ、収まるまで文字を小さくする。 */
  readonly maxWidth?: number;
  readonly anchor?: "start" | "middle" | "end";
}

export interface Lettering {
  /** `size` を 1 としたときの幅。 */
  measure(text: string): number;
  draw(text: string, style: LetterStyle): string;
  /** 描けなかった文字。絵文字など、フォントに無いもの。 */
  readonly missing: ReadonlySet<string>;
}

export function createLettering(font: LetterFont): Lettering {
  const missing = new Set<string>();
  /** フォントに無い文字を除く。残すと、意味の無い四角が並ぶ。 */
  const drawable = (text: string): string =>
    [...text]
      .filter((character) => {
        if (SYMBOLS[character] !== undefined) return true;
        if (font.hasGlyphForCodePoint(character.codePointAt(0) ?? 0)) return true;
        // 絵文字の見た目を選ぶだけの文字は、無くても意味が変わらない。
        if (!INVISIBLE.has(character)) missing.add(character);
        return false;
      })
      .join("");
  const advance = (run: Run): number =>
    run.symbol === undefined
      ? font.layout(run.text).positions.reduce((sum, { xAdvance }) => sum + xAdvance, 0) /
        font.unitsPerEm
      : run.symbol.width / SYMBOL_EM;
  const measure = (text: string): number =>
    runs(drawable(text)).reduce((sum, run) => sum + advance(run), 0);

  return {
    missing,
    measure,
    draw(text, { x, y, size, fill, maxWidth, anchor = "middle" }) {
      const unitWidth = measure(text);
      if (unitWidth === 0) return "";
      const scale = maxWidth === undefined ? size : Math.min(size, maxWidth / unitWidth);
      const shift = { start: 0, middle: 0.5, end: 1 }[anchor] * unitWidth * scale;
      const baseline = y + (font.capHeight / font.unitsPerEm / 2) * scale;
      let left = x - shift;
      const parts: string[] = [];
      for (const run of runs(drawable(text))) {
        if (run.symbol === undefined) {
          const { glyphs, positions } = font.layout(run.text);
          const unit = scale / font.unitsPerEm;
          let pen = 0;
          glyphs.forEach((glyph, index) => {
            const path = glyph.path.toSVG();
            if (path !== "") {
              parts.push(
                `<path transform="translate(${round(left + pen * unit)} ${round(baseline)}) scale(${round(unit)} ${round(-unit)})" d="${path}"/>`,
              );
            }
            pen += positions[index]?.xAdvance ?? 0;
          });
        } else {
          const unit = round(scale / SYMBOL_EM);
          parts.push(
            `<path transform="translate(${round(left)} ${round(baseline)}) scale(${unit})" d="${run.symbol.path}" fill="none" stroke="${fill}" stroke-width="${SYMBOL_STROKE}" stroke-linejoin="round" stroke-linecap="round"/>`,
          );
        }
        left += advance(run) * scale;
      }
      return `<g fill="${fill}">${parts.join("")}</g>`;
    },
  };
}

/** 同じ入力から同じ文字列を作るため、座標の桁をそろえる。 */
function round(value: number): number {
  return Number(value.toFixed(4));
}
