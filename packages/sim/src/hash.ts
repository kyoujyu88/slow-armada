import type { WorldState } from "./types.js";

/**
 * 状態の指紋（FNV-1a 32bit）。同じ状態なら同じ値になる。
 * 決定性のテストや、将来サーバーとPCで状態がずれていないかの確認に使う。
 */
export function hashState(state: WorldState): string {
  const text = JSON.stringify(state);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** 保存用の複製。状態は素のデータだけなので JSON を通しても変わらない。 */
export function cloneState(state: WorldState): WorldState {
  return JSON.parse(JSON.stringify(state)) as WorldState;
}
