/**
 * 提督AI（LLM など）がゲームに参加するための口。
 *
 * - admiral.ts: MCP の2つの道具「状況を見る」「命令を出す」の中身。
 * - llm-client.ts: ローカルLLM（Ollama、OpenAI 互換のサーバー）への問い合わせ。
 * - llm-governor.ts: 内政の委任と研究の選択。
 * - llm-admiral.ts: ローカルLLMの提督。つながらないときや返事が壊れているときは内蔵AIで続ける。
 * MCP サーバーとしての受け答え（外のAIがつなぐ口）は次の段階で作る。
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
export {
  DEFAULT_BASE_URL,
  LlmError,
  createLlmClient,
  type CompleteRequest,
  type FetchLike,
  type LlmClient,
  type LlmClientOptions,
  type LlmErrorKind,
  type LlmProvider,
  type ResponseLike,
} from "./llm-client.js";
export {
  DEFAULT_SYSTEM_PROMPT,
  LLM_PLACEHOLDER,
  LlmAdmiral,
  prepareModel,
  parseReply,
  replySchema,
  type AdmiralStatus,
  type LlmAdmiralOptions,
} from "./llm-admiral.js";
export { LlmGovernor } from "./llm-governor.js";
