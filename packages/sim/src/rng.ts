/**
 * 決定的な疑似乱数（mulberry32）。
 *
 * 核の中では Math.random を使わず、状態に持たせたこの乱数だけを使う。
 * 状態は 32bit 整数ひとつなので、セーブにもそのまま入る。
 */
export interface RngState {
  seed: number;
}

export function createRng(seed: number): RngState {
  return { seed: seed >>> 0 };
}

/** 次の 32bit 符号なし整数を返し、状態を進める。 */
export function nextUint32(rng: RngState): number {
  rng.seed = (rng.seed + 0x6d2b79f5) >>> 0;
  let t = rng.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** 0 以上 max 未満の整数。 */
export function nextInt(rng: RngState, max: number): number {
  return nextUint32(rng) % max;
}
