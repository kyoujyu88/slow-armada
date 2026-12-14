/**
 * ローカルLLMへの問い合わせ（提督AIの返事をもらうところ）。
 *
 * 仕様書「AIとMCP」の案どおり、命令は自由文でなく JSON スキーマで縛った形で答えてもらう。
 * つなぎ先は2種類:
 * - ollama: Ollama の /api/chat（format に JSON スキーマを渡す）
 * - openai: OpenAI 互換の /v1/chat/completions（response_format に json_schema を渡す。
 *   llama.cpp の llama-server、LM Studio などが受ける）
 *
 * ブラウザでも Node でも動くよう、fetch・AbortController・タイマーは globalThis から借りる
 * （この包みは画面の型にもサーバーの型にも依存しない）。テストでは fetch を差し替える。
 */

/** 返事の受け取りに使う最小限の形。ブラウザと Node の Response はどちらもこれを満たす。 */
export interface ResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface AbortSignalLike {
  readonly aborted: boolean;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignalLike },
) => Promise<ResponseLike>;

export interface CompleteRequest {
  system: string;
  user: string;
  /** 返事を縛る JSON スキーマ。 */
  schema: object;
  /** 待つ時間（ミリ秒）。過ぎたら timeout で失敗する。 */
  timeoutMs: number;
}

/** 失敗の種類。unreachable と http はつながらない扱い、timeout と badReply は返事の失敗。 */
export type LlmErrorKind = "unreachable" | "http" | "timeout" | "badReply";

export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

export interface LlmClient {
  /** 画面などに出す短い名前（「Ollama qwen3:8b」など）。 */
  readonly label: string;
  /** 返事の本文（JSON の文字列のはず）を返す。失敗したら LlmError を投げる。 */
  complete(req: CompleteRequest): Promise<string>;
}

export type LlmProvider = "ollama" | "openai";

export interface LlmClientOptions {
  provider: LlmProvider;
  /** つなぎ先の土台の URL。省くと ollama は http://localhost:11434、openai は http://localhost:8080。 */
  baseUrl?: string;
  model: string;
  /** 返事のばらつき（仮の値 0.2）。 */
  temperature?: number;
  /**
   * Ollama の考えるモデル（thinking）で、考える手順を使うかどうか。
   * 省くと送らない（モデルの既定のまま）。小さいモデルで速く答えさせたいときは false。
   */
  think?: boolean;
  fetch?: FetchLike;
}

export const DEFAULT_BASE_URL: Record<LlmProvider, string> = {
  ollama: "http://localhost:11434",
  openai: "http://localhost:8080",
};

interface Globals {
  fetch?: FetchLike;
  AbortController?: new () => { signal: AbortSignalLike; abort(): void };
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

const G = globalThis as unknown as Globals;

export function createLlmClient(opts: LlmClientOptions): LlmClient {
  const baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL[opts.provider]).replace(/\/+$/, "");
  const temperature = opts.temperature ?? 0.2;
  const providerName = opts.provider === "ollama" ? "Ollama" : "OpenAI互換";
  return {
    label: `${providerName} ${opts.model}`,
    async complete(req) {
      const doFetch = opts.fetch ?? G.fetch;
      if (!doFetch) throw new LlmError("unreachable", "この環境には fetch がない");
      const messages = [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ];
      const url = opts.provider === "ollama" ? `${baseUrl}/api/chat` : `${baseUrl}/v1/chat/completions`;
      const body =
        opts.provider === "ollama"
          ? {
              model: opts.model,
              messages,
              stream: false,
              format: req.schema,
              options: { temperature },
              ...(opts.think === undefined ? {} : { think: opts.think }),
            }
          : {
              model: opts.model,
              messages,
              temperature,
              stream: false,
              response_format: {
                type: "json_schema",
                json_schema: { name: "decide", strict: true, schema: req.schema },
              },
            };

      const json = await withTimeout(req.timeoutMs, async (signal) => {
        let res: ResponseLike;
        try {
          res = await doFetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            ...(signal ? { signal } : {}),
          });
        } catch (e) {
          if (signal?.aborted) throw new LlmError("timeout", `${req.timeoutMs}ミリ秒たっても返事がない`);
          throw new LlmError("unreachable", `${url} につながらない: ${String(e)}`);
        }
        if (!res.ok) throw new LlmError("http", `${url} が ${res.status} を返した`);
        try {
          return await res.json();
        } catch {
          throw new LlmError("badReply", "返事が JSON でない");
        }
      });

      const content =
        opts.provider === "ollama" ? pick(json, ["message", "content"]) : pick(json, ["choices", 0, "message", "content"]);
      if (typeof content !== "string") throw new LlmError("badReply", "返事に本文がない");
      return content;
    },
  };
}

function pick(value: unknown, path: (string | number)[]): unknown {
  let cur = value;
  for (const key of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

/** 決まった時間で打ち切る。AbortController があれば通信も止める。 */
async function withTimeout<T>(ms: number, run: (signal: AbortSignalLike | undefined) => Promise<T>): Promise<T> {
  const controller = G.AbortController ? new G.AbortController() : null;
  let handle: unknown;
  const timer = new Promise<never>((_, reject) => {
    handle = G.setTimeout?.(() => {
      controller?.abort();
      reject(new LlmError("timeout", `${ms}ミリ秒たっても返事がない`));
    }, ms);
  });
  try {
    return await Promise.race([run(controller?.signal), timer]);
  } finally {
    G.clearTimeout?.(handle);
  }
}
