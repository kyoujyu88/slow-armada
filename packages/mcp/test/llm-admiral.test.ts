import { describe, expect, it } from "vitest";
import {
  builtinAiCommands,
  createWorld,
  defaultUniverseConfig,
  step,
  type IssuedCommand,
  type SimEvent,
  type WorldState,
} from "@slow-armada/sim";
import {
  LIST_TTL_TICKS,
  LLM_PLACEHOLDER,
  LlmAdmiral,
  LlmError,
  prepareModel,
  parseReply,
  type CompleteRequest,
  type LlmClient,
} from "../src/index.js";

const AI = 1;

/** 届いた問い合わせを覚え、answer の決めた返事を返すにせもののLLM。 */
class MockLlm implements LlmClient {
  readonly label = "テスト用LLM";
  readonly requests: CompleteRequest[] = [];
  held: ((text: string) => void)[] = [];
  constructor(public answer: (req: CompleteRequest) => Promise<string> | "hold") {}
  complete(req: CompleteRequest): Promise<string> {
    this.requests.push(req);
    const a = this.answer(req);
    if (a === "hold") return new Promise((resolve) => this.held.push(resolve));
    return a;
  }
}

/** 一覧の最初の番号を選ぶ返事。 */
function pickFirst(req: CompleteRequest): Promise<string> {
  const s = req.schema as { properties: Record<string, { enum: unknown[] }> };
  return Promise.resolve(
    JSON.stringify({
      listId: s.properties["listId"]!.enum[0],
      fleetId: s.properties["fleetId"]!.enum[0],
      option: s.properties["option"]!.enum[0],
    }),
  );
}

// 模擬クライアントの Promise 完了までイベントループを回す。OS のタイマー精度に依存させない。
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function fresh(seed = 3): WorldState {
  return createWorld(defaultUniverseConfig(seed));
}

/** 人間側（勢力0）は何もしない。n 刻み進め、敵の提督が出した命令を集める。 */
async function run(world: WorldState, admiral: LlmAdmiral, ticks: number) {
  const issued: IssuedCommand[] = [];
  const rejected: SimEvent[] = [];
  let events: SimEvent[] = [];
  for (let i = 0; i < ticks && !world.result; i++) {
    const cmds = admiral.tick(world, events);
    issued.push(...cmds);
    events = step(world, cmds);
    rejected.push(...events.filter((e) => e.type === "commandRejected"));
    await flush();
  }
  return { issued, rejected };
}

describe("ローカルLLMの提督", () => {
  it.each([true, false])("委任した第2艦隊だけがLLMと代行AIの対象になる（接続 %s）", async (connected) => {
    const world = createWorld({ ...defaultUniverseConfig(1), map: "frontier", victory: "score" });
    const llm = new MockLlm(connected ? pickFirst : () => Promise.reject(new LlmError("unreachable", "切断")));
    const admiral = new LlmAdmiral(0, llm, { retryAfterTicks: 12 }, new Set([1]));
    // 通常航行での進出と15秒の占領を終え、次の判断が生じるまで待つ。
    const { issued, rejected } = await run(world, admiral, 500);
    expect(llm.requests.length).toBeGreaterThan(1);
    for (const req of llm.requests) {
      expect(req.schema).toMatchObject({ properties: { fleetId: { enum: [1] } } });
    }
    expect(admiral.status().mode).toBe(connected ? "llm" : "fallback");
    expect(issued.length).toBeGreaterThan(0);
    expect(issued.every((c) => c.faction === 0 && c.command.fleetId === 1)).toBe(true);
    expect(world.fleets[0]!.order.kind).toBe("idle");
    expect(world.fleets[0]!.atSystem).toBe(world.factions[0]!.home);
    expect(rejected).toEqual([]);
  });

  it("状況の要約と、番号だけに縛ったスキーマで聞き、返事を核の命令にする", async () => {
    const world = fresh();
    const llm = new MockLlm(pickFirst);
    const admiral = new LlmAdmiral(AI, llm);

    // 1刻み目は聞くだけで、返事はまだない。LLM に任せた艦隊に内蔵AIは命令を出さない
    expect(admiral.tick(world, [])).toEqual([]);
    expect(llm.requests).toHaveLength(1);
    const req = llm.requests[0]!;
    expect(req.user).toContain("選べる命令:");
    expect(req.system).toContain("JSON");
    const schema = req.schema as { properties: Record<string, { enum: unknown[] }> };
    expect(schema.properties["option"]!.enum.length).toBeGreaterThanOrEqual(3);
    expect(req.timeoutMs).toBe(LLM_PLACEHOLDER.timeoutMs);

    await flush();
    const cmds = admiral.tick(world, step(world, []));
    expect(cmds).toHaveLength(1);
    expect(cmds[0]!.faction).toBe(AI);
    expect(admiral.status()).toMatchObject({ mode: "llm", decided: 1, label: "テスト用LLM" });
  });

  it("同時に聞くのは1つずつで、毎刻みは聞かない", async () => {
    const world = fresh();
    const llm = new MockLlm(() => "hold");
    const admiral = new LlmAdmiral(AI, llm);
    for (let i = 0; i < 50; i++) admiral.tick(world, step(world, []));
    expect(llm.requests).toHaveLength(1);

    const quiet = new MockLlm(pickFirst);
    const w2 = fresh();
    const a2 = new LlmAdmiral(AI, quiet);
    await run(w2, a2, 3000);
    // 2艦隊が30秒ごとに考え直しても、出来事のぶんを足して数十回におさまる
    expect(quiet.requests.length).toBeLessThan(80);
  });

  it("つながらなければ、すぐ内蔵AIに切り替えて知らせる", async () => {
    const world = fresh();
    const llm = new MockLlm(() => Promise.reject(new LlmError("unreachable", "接続が拒否された")));
    const admiral = new LlmAdmiral(AI, llm);
    admiral.tick(world, step(world, []));
    await flush();
    const cmds = admiral.tick(world, step(world, []));
    expect(admiral.status()).toMatchObject({ mode: "fallback", reason: "ローカルLLMにつながらない" });
    expect(cmds).toEqual(builtinAiCommands(world, AI));
    expect(cmds.length).toBeGreaterThan(0);
    expect(admiral.takeNotes()[0]).toContain("内蔵AIに切り替えました");
  });

  it("読めない返事が続いたら内蔵AIに切り替え、それまでも失敗した艦隊は内蔵AIが動かす", async () => {
    const world = fresh();
    const llm = new MockLlm(() => Promise.resolve("わかりません"));
    const admiral = new LlmAdmiral(AI, llm);
    const first = await run(world, admiral, 3);
    expect(admiral.status().mode).toBe("llm");
    expect(admiral.status().failed).toBeGreaterThanOrEqual(1);
    // 失敗した艦隊には内蔵AIの命令が出ている
    expect(first.issued.length).toBeGreaterThan(0);
    // 艦隊が着くなどして聞き直すたびに失敗し、3回続いたところで切り替わる
    await run(world, admiral, 3000);
    expect(admiral.status()).toMatchObject({ mode: "fallback", reason: "ローカルLLMの返事がうまくいかない" });
  });

  it("切り替えたあとも、しばらくしたらもう一度試し、返事が戻ればLLMに戻す", async () => {
    const world = fresh();
    let up = false;
    const llm = new MockLlm((req) =>
      up ? pickFirst(req) : Promise.reject(new LlmError("unreachable", "まだ起動していない")),
    );
    const admiral = new LlmAdmiral(AI, llm, { retryAfterTicks: 20 });
    await run(world, admiral, 5);
    expect(admiral.status().mode).toBe("fallback");
    const before = llm.requests.length;
    await run(world, admiral, 10);
    expect(llm.requests.length).toBe(before); // まだ試さない
    up = true;
    await run(world, admiral, 30);
    expect(admiral.status().mode).toBe("llm");
    expect(admiral.takeNotes().some((n) => n.includes("ローカルLLMに戻しました"))).toBe(true);
  });

  it("考えている間に状況が変わったら、古い返事は使わずに聞き直す", async () => {
    const world = fresh();
    const llm = new MockLlm(() => "hold");
    const admiral = new LlmAdmiral(AI, llm);
    admiral.tick(world, []);
    const asked = llm.requests[0]!;
    const fleetId = (asked.schema as { properties: Record<string, { enum: number[] }> }).properties["fleetId"]!
      .enum[0]!;
    // 返事を待つ間に、その艦隊の目の前へ敵艦隊を出して撃ち合いにする
    const fleet = world.fleets[fleetId]!;
    const enemy = world.fleets.find((f) => f.owner !== AI)!;
    enemy.position = { x: fleet.position.x + 10, y: fleet.position.y };
    enemy.atSystem = null;
    const events = step(world, []);
    expect(fleet.inCombat).toBe(true);
    void pickFirst(asked).then((t) => llm.held[0]!(t));
    await flush();
    const cmds = admiral.tick(world, events);
    expect(cmds.filter((c) => c.command.fleetId === fleetId && c.command.type === "moveFleet")).toEqual([]);
    expect(admiral.status().mode).toBe("llm");
    // 撃ち合いの方を先に聞き直している
    const again = llm.requests.at(-1)!;
    expect(again.user).toContain("交戦中");
  });

  it("返事が一覧の期限より遅れても失敗とは数えず、使える命令が届くまで内蔵AIが動かす", async () => {
    const world = fresh();
    const llm = new MockLlm(() => "hold");
    const admiral = new LlmAdmiral(AI, llm);
    await run(world, admiral, 1);
    const asked = llm.requests[0]!;
    const fleetId = (asked.schema as { properties: Record<string, { enum: number[] }> }).properties["fleetId"]!
      .enum[0]!;
    // 画面の4倍速で10秒ほど考えたつもりで、一覧の期限を越えるまで返事を待たせる
    const waiting = await run(world, admiral, LIST_TTL_TICKS + 50);
    expect(waiting.issued.filter((c) => c.command.fleetId === fleetId)).toEqual([]);
    void pickFirst(asked).then((t) => llm.held[0]!(t));
    await flush();
    // 古い返事は使わず聞き直す。聞き直しの返事を待つ間も、この艦隊は内蔵AIが動かす
    const after = await run(world, admiral, 50);
    expect(llm.requests.length).toBeGreaterThan(1);
    expect(after.issued.some((c) => c.command.fleetId === fleetId)).toBe(true);
    expect(admiral.status()).toMatchObject({ mode: "llm", failed: 0 });
  });

  it("読める形でも一覧にない番号が続いたら内蔵AIに切り替え、試し直しでも戻ったことにしない", async () => {
    const world = fresh();
    const llm = new MockLlm((req) => {
      const s = req.schema as { properties: Record<string, { enum: unknown[] }> };
      return Promise.resolve(
        JSON.stringify({
          listId: s.properties["listId"]!.enum[0],
          fleetId: s.properties["fleetId"]!.enum[0],
          option: 99,
        }),
      );
    });
    const admiral = new LlmAdmiral(AI, llm, { retryAfterTicks: 20 });
    for (let i = 0; i < 30 && admiral.status().mode === "llm" && !world.result; i++)
      await run(world, admiral, 100);
    expect(admiral.status()).toMatchObject({ mode: "fallback", reason: "ローカルLLMの返事がうまくいかない" });
    admiral.takeNotes();
    const before = llm.requests.length;
    await run(world, admiral, 100);
    expect(llm.requests.length).toBeGreaterThan(before); // 試し直してはいる
    expect(admiral.status().mode).toBe("fallback");
    expect(admiral.takeNotes().some((n) => n.includes("戻しました"))).toBe(false);
  });

  it("番号の外の返事は受け付けない", () => {
    expect(parseReply('```json\n{"listId":"1-2-3-4","fleetId":2,"option":"3"}\n```')).toEqual({
      listId: "1-2-3-4",
      fleetId: 2,
      option: 3,
    });
    expect(parseReply("3")).toBeNull();
    expect(parseReply('{"listId":1,"fleetId":2,"option":3}')).toBeNull();
  });

  it("1番ばかり選ぶLLMでも、核に受け付けられない命令は出さずに遊び続けられる", async () => {
    const world = fresh(11);
    const admiral = new LlmAdmiral(AI, new MockLlm(pickFirst));
    const { rejected } = await run(world, admiral, 4000);
    expect(rejected).toEqual([]);
    expect(admiral.status().decided).toBeGreaterThan(2);
    expect(admiral.status().failed).toBe(0);
  });
});

describe("出航前のモデル準備", () => {
  it("戦況を渡さずに提督と同じ応答形式を確認できる", async () => {
    const client = new MockLlm(pickFirst);
    await prepareModel(client);
    expect(client.requests).toHaveLength(1);
    expect(client.requests[0]!.timeoutMs).toBeGreaterThan(LLM_PLACEHOLDER.timeoutMs);
    expect(client.requests[0]!.user).not.toContain("ソレイユ");
  });
  it("正常なHTTP応答でもテストの命令番号が違えば成功としない", async () => {
    const client = new MockLlm(async () => JSON.stringify({ listId: "check", fleetId: 0, option: 3 }));
    await expect(prepareModel(client)).rejects.toMatchObject({ kind: "badReply" });
  });
});
