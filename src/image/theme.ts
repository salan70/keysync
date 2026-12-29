/**
 * 画像の配色。Web UI の `color.css` から読み、画像だけの色を持たない。
 *
 * レイヤーの色と、そのレイヤーへ移るキーの色が、画面と画像で必ず一致する。
 */

export const IMAGE_THEMES = ["light", "dark"] as const;
export type ImageTheme = (typeof IMAGE_THEMES)[number];

export interface ImageColors {
  readonly background: string;
  readonly key: string;
  readonly ink: string;
  readonly mutedInk: string;
  /** 割り当ての無いキーと、色の決まっていないレイヤーの面。 */
  readonly empty: string;
  /** レイヤー番号ごとの面の色。Web UI と同じく 1〜4 だけにある。 */
  readonly layers: ReadonlyMap<number, string>;
  readonly onLayer: string;
}

export function imageColors(css: string, theme: ImageTheme): ImageColors {
  const tokens = new Map<string, string>();
  for (const [, selector = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const themed = /\[data-theme="(\w+)"\]/.exec(selector)?.[1];
    if (themed !== undefined && themed !== theme) continue;
    for (const [, name = "", value = ""] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
      tokens.set(name, value.trim());
    }
  }
  const resolve = (name: string): string => {
    const value = tokens.get(name);
    const reference = /^var\(--([\w-]+)\)$/.exec(value ?? "")?.[1];
    if (reference !== undefined) return resolve(reference);
    if (value === undefined || !/^#[0-9a-f]{6}$/i.test(value)) {
      throw new Error(`color.css の --${name} を色として読めない`);
    }
    return value;
  };
  return {
    background: resolve("color-background"),
    key: resolve("color-surface"),
    ink: resolve("color-on-surface"),
    mutedInk: resolve("color-on-surface-variant"),
    empty: resolve("color-surface-container"),
    layers: new Map([1, 2, 3, 4].map((layer) => [layer, resolve(`color-layer-${layer}`)])),
    onLayer: resolve("color-on-layer"),
  };
}
