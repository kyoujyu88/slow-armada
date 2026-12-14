import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { LlmError, createLlmClient, type FetchLike } from "../src/index.js";

const schema = { type: "object" };

function recorder(response: unknown, status = 200) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    return { ok: status >= 200 && status < 300, status, json: async () => response };
  };
  return { calls, fetch };
}

describe("ローカルLLMへの問い合わせ", () => {
  it("Ollama には /api/chat へ、スキーマを format に入れて聞く", async () => {
    const r = recorder({ message: { role: "assistant", content: '{"option":1}' } });
    const client = createLlmClient({ provider: "ollama", model: "qwen3:8b", fetch: r.fetch, think: false });
    const text = await client.complete({ system: "s", user: "u", schema, timeoutMs: 1000 });
    expect(text).toBe('{"option":1}');
    expect(client.label).toBe("Ollama qwen3:8b");
    expect(r.calls[0]!.url).toBe("http://localhost:11434/api/chat");
    expect(r.calls[0]!.body).toMatchObject({
      model: "qwen3:8b",
      stream: false,
      format: schema,
      think: false,
      messages: [
        { role: "system", content: "s" },
        { role: "user", content: "u" },
      ],
    });
  });

  it("OpenAI 互換には /v1/chat/completions へ、response_format の json_schema で聞く", async () => {
    const r = recorder({ choices: [{ message: { content: '{"option":2}' } }] });
    const client = createLlmClient({ provider: "openai", baseUrl: "http://127.0.0.1:1234/", model: "m", fetch: r.fetch });
    expect(await client.complete({ system: "s", user: "u", schema, timeoutMs: 1000 })).toBe('{"option":2}');
    expect(r.calls[0]!.url).toBe("http://127.0.0.1:1234/v1/chat/completions");
    expect(r.calls[0]!.body).toMatchObject({
      model: "m",
      response_format: { type: "json_schema", json_schema: { schema } },
    });
    expect(r.calls[0]!.body).not.toHaveProperty("think");
  });

  it("つながらない・エラーの番号・時間切れ・本文なしを分けて知らせる", async () => {
    const kind = async (fetch: FetchLike, timeoutMs = 1000) => {
      const client = createLlmClient({ provider: "ollama", model: "m", fetch });
      try {
        await client.complete({ system: "", user: "", schema, timeoutMs });
        return "ok";
      } catch (e) {
        expect(e).toBeInstanceOf(LlmError);
        return (e as LlmError).kind;
      }
    };
    expect(await kind(async () => Promise.reject(new TypeError("fetch failed")))).toBe("unreachable");
    expect(await kind(recorder({}, 404).fetch)).toBe("http");
    expect(await kind(() => new Promise(() => {}), 20)).toBe("timeout");
    expect(await kind(recorder({ message: {} }).fetch)).toBe("badReply");
    expect(
      await kind(async () => ({ ok: true, status: 200, json: async () => Promise.reject(new SyntaxError("x")) })),
    ).toBe("badReply");
  });
});

describe("本物の通信（手元に立てた、Ollama のふりをするサーバー）", () => {
  it("fetch で聞いて答えを受け取り、遅いときは時間切れにする", async () => {
    let slow = false;
    const seen: unknown[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        seen.push(JSON.parse(body));
        const reply = () => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: { role: "assistant", content: '{"option":1}' }, done: true }));
        };
        if (slow) setTimeout(reply, 300);
        else reply();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const client = createLlmClient({ provider: "ollama", baseUrl: `http://127.0.0.1:${port}`, model: "m" });
      expect(await client.complete({ system: "s", user: "u", schema, timeoutMs: 2000 })).toBe('{"option":1}');
      expect(seen[0]).toMatchObject({ model: "m", format: schema, stream: false });
      slow = true;
      await expect(client.complete({ system: "s", user: "u", schema, timeoutMs: 50 })).rejects.toMatchObject({
        kind: "timeout",
      });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
