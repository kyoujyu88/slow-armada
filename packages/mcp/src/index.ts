/**
 * MCP の口（まだ中身なし）。
 *
 * ここには、AI に渡す状況の要約と、AI から受け取る命令の受け口を置く予定。
 * 道具の一覧・入力と出力・要約に入れる項目は仕様書で未決なので、まだ何も決めていない。
 *
 * 守ること:
 * - シミュレーション核（@slow-armada/sim）の公開されたものだけを使い、画面には依存しない。
 * - AI からの命令は核の Command に直して渡す。核の状態を直接書き換えない。
 */
import type { Command, WorldState } from "@slow-armada/sim";

/** 将来の MCP の口が満たす形の目安（仮）。中身は MCP の道具一覧が決まってから作る。 */
export interface AgentPort {
  /** AI に見せる状況。形は未決。 */
  observe(state: WorldState): unknown;
  /** AI の返事を核の命令に直す。読めない返事は null（既定の動きで続ける想定）。 */
  toCommand(reply: unknown): Command | null;
}
