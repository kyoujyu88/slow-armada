/**
 * 提督AI（LLM など）がゲームに参加するための口。
 *
 * いまあるのは、MCP の2つの道具「状況を見る」「命令を出す」の中身（admiral.ts）。
 * MCP サーバーとしての受け答えと、ローカルLLMへのつなぎ込みは次の段階で作る。
 *
 * 守ること:
 * - シミュレーション核（@slow-armada/sim）の公開されたものだけを使い、画面には依存しない。
 * - AI からの命令は核の Command に直して渡す。核の状態を直接書き換えない。
 */
export {
  AdmiralPort,
  DECIDE_REPLY_SCHEMA,
  LIST_TTL_TICKS,
  observationToText,
  type DecideReply,
  type DecideResult,
  type Observation,
  type Option,
} from "./admiral.js";
