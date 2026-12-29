/**
 * 基準値と、そこから変えた分だけを持つ形との変換。
 *
 * 配列セットは変えた分だけを持つので、ある配列セットの編集が基準値やほかの配列セットへ及ばない。
 */

/** 番号 → 値。変えた番号だけを持つ。 */
export type Sparse<T> = Record<string, T>;

export function applySparse<T>(base: readonly T[], overrides: Sparse<T> | undefined): T[] {
  const next = [...base];
  for (const index of Object.keys(overrides ?? {})
    .map(Number)
    .sort((a, b) => a - b)) {
    if (index > next.length) throw new Error(`番号 ${next.length} を飛ばして ${index} がある`);
    next[index] = overrides?.[String(index)] as T;
  }
  return next;
}

export function diffSparse<T>(
  label: string,
  base: readonly T[],
  next: readonly T[],
): Sparse<T> | undefined {
  if (next.length < base.length) {
    throw new Error(`${label} の数が基準の ${base.length} より少ない: ${next.length}`);
  }
  const changed = next.flatMap((value, index) =>
    index < base.length && sameJson(base[index], value) ? [] : [[String(index), value] as const],
  );
  return changed.length === 0 ? undefined : Object.fromEntries(changed);
}

export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
