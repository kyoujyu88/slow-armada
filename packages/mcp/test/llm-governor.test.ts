import { describe, expect, it } from "vitest";
import { createWorld, defaultUniverseConfig, step } from "@slow-armada/sim";
import {
  LlmGovernor,
  LIST_TTL_TICKS,
  LLM_PLACEHOLDER,
  type CompleteRequest,
  type LlmClient,
} from "../src/index.js";

const fresh = () => createWorld({ ...defaultUniverseConfig(1), map: "frontier", victory: "score" });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function packet(req: CompleteRequest, option: number) {
  const schema = req.schema as { properties: { listId: { enum: string[] } } };
  return JSON.stringify({ listId: schema.properties.listId.enum[0], option });
}
function client(complete: LlmClient["complete"]): LlmClient {
  return { label: "mock", complete };
}

describe("内政のローカルLLM委任", () => {
  it("手持ちに収まる未開発星系の施設と研究を番号で指示。支払と着工はシミュレーションが決める", async () => {
    const w = fresh(),
      calls: CompleteRequest[] = [];
    const ai = new LlmGovernor(
      0,
      client(async (req) => {
        calls.push(req);
        return packet(req, calls.length === 1 ? 3 : 1);
      }),
    );
    for (let i = 0; i < 150; i++) {
      const result = ai.tick(w);
      const events = step(w, [], result.builds, result.research);
      expect(events.some((e) => e.type === "buildRejected" || e.type === "researchRejected")).toBe(false);
      await flush();
    }
    expect(calls).toHaveLength(2);
    expect(calls[0]!.user).toContain("研究所");
    expect(calls[1]!.user).toContain("航行工学");
    expect(w.campaign!.colonies[0]!.facility).toBe("lab");
    expect(w.campaign!.accounts[0]).toMatchObject({ field: "drive", credits: 25 });
    expect(w.campaign!.accounts[1]!.field).toBeUndefined();
  });
  it.each(["manual", "captured", "broke"] as const)(
    "返事の間に変わった星系や残高を再検証する %s",
    async (change) => {
      const w = fresh(),
        ai = new LlmGovernor(
          0,
          client(async (req) => packet(req, 1)),
        );
      ai.tick(w);
      if (change === "manual") w.campaign!.colonies[0]!.facility = "dock";
      if (change === "captured") w.systems[0]!.owner = 1;
      if (change === "broke") w.campaign!.accounts[0]!.credits = 1;
      await flush();
      expect(ai.tick(w)).toEqual({ builds: [], research: [] });
    },
  );
  it("無効な番号なら代行し、再接続後も使用済みの施設を壊さない", async () => {
    const w = fresh();
    let count = 0;
    const ai = new LlmGovernor(
      0,
      client(async (req) => packet(req, ++count === 1 ? 999 : 2)),
    );
    ai.tick(w);
    await flush();
    const action = ai.tick(w);
    expect(action.builds[0]!.facility).toBe("industry");
    expect(ai.status()).toContain("内蔵AI");
    w.tick = LLM_PLACEHOLDER.retryAfterTicks;
    ai.tick(w);
    await flush();
    w.campaign!.colonies[0]!.facility = "industry";
    expect(ai.tick(w).builds).toEqual([]);
    expect(ai.status()).toBe("mock");
    expect(ai.takeNotes()).toHaveLength(2);
  });
  it("ゲーム内で一覧の期限を過ぎたら現実の応答を待たず内蔵AIへ切り替える", () => {
    const w = fresh(),
      ai = new LlmGovernor(
        0,
        client(() => new Promise(() => {})),
      );
    ai.tick(w);
    w.tick = LIST_TTL_TICKS + 10;
    expect(ai.tick(w).builds[0]!.facility).toBe("industry");
    expect(ai.status()).toContain("内蔵AI");
  });
});
