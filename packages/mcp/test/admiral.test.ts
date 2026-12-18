import { describe, expect, it } from "vitest";
import { createWorld, defaultUniverseConfig, step, type WorldState } from "@slow-armada/sim";
import { AdmiralPort, LIST_TTL_TICKS, observationToText } from "../src/index.js";

function fresh(seed = 3): WorldState {
  return createWorld(defaultUniverseConfig(seed));
}

describe("状況を見る", () => {
  it("自分の艦隊の状態と、番号つきの選べる命令を5つ前後返す", () => {
    const world = fresh();
    const port = new AdmiralPort(1);
    const fleet = world.fleets.find((f) => f.owner === 1)!;
    const o = port.observe(world, fleet.id)!;
    expect(o.fleet.id).toBe(fleet.id);
    expect(o.fleet.status).toBe("idle");
    expect(o.options.length).toBeGreaterThanOrEqual(3);
    expect(o.options.length).toBeLessThanOrEqual(6);
    expect(o.options.map((x) => x.number)).toEqual(o.options.map((_, i) => i + 1));
    expect(o.options.some((x) => x.command.type === "hold")).toBe(true);
    expect(o.options.some((x) => x.command.type === "moveFleet" && x.command.mode === "lane")).toBe(true);
    const text = observationToText(o);
    expect(text).toContain(o.listId);
    expect(text.length).toBeLessThan(1500);
  });

  it("点数戦の候補には勝利条件、所要時間と敵星系へ跳躍する選択肢がある", () => {
    const w = createWorld({ ...defaultUniverseConfig(8), map: "frontier", victory: "score" });
    const o = new AdmiralPort(0).observe(w, 0)!;
    const summary = observationToText(o);
    expect(summary).toContain("目標300点");
    expect(summary).toContain("秒");
    expect(
      o.options.some(
        (c) => c.command.type === "moveFleet" && c.command.mode === "jump" && c.command.target === 9,
      ),
    ).toBe(true);
  });
  it("実際に交戦している間だけ、使用可能な2戦術を提示する", () => {
    const w = createWorld({ ...defaultUniverseConfig(9), map: "frontier", victory: "score" });
    const port = new AdmiralPort(0);
    const options = () => port.observe(w, 0)!.options.filter((o) => o.command.type === "tactic");
    expect(options()).toHaveLength(0);
    w.fleets[2]!.position = { ...w.fleets[0]!.position };
    w.fleets[2]!.atSystem = 0;
    step(w);
    const choices = options();
    expect(choices).toHaveLength(2);
    step(w, [{ faction: 0, command: choices[0]!.command }]);
    expect(options()).toHaveLength(0);
  });
  it("ほかの勢力の艦隊は見られない", () => {
    const world = fresh();
    const port = new AdmiralPort(1);
    const other = world.fleets.find((f) => f.owner === 0)!;
    expect(port.observe(world, other.id)).toBeNull();
  });

  it("撃ち合い中は「撤退」と「戦い続ける」を選べる", () => {
    const world = fresh();
    const a = world.fleets.find((f) => f.owner === 0)!;
    const b = world.fleets.find((f) => f.owner === 1)!;
    b.position = { x: a.position.x + 10, y: a.position.y };
    b.atSystem = null;
    step(world);
    expect(b.inCombat).toBe(true);
    const o = new AdmiralPort(1).observe(world, b.id)!;
    expect(o.options.map((x) => x.command.type).sort()).toEqual(["hold", "retreat"]);
  });
});

describe("命令を出す", () => {
  it("今の一覧の番号を答えると、核の命令に直して返す", () => {
    const world = fresh();
    const port = new AdmiralPort(1);
    const fleet = world.fleets.find((f) => f.owner === 1)!;
    const o = port.observe(world, fleet.id)!;
    const r = port.decide(world, { listId: o.listId, fleetId: fleet.id, option: 1 });
    expect(r).toEqual({ ok: true, issued: { faction: 1, command: o.options[0]!.command } });
    // 渡した命令は核がそのまま受け付ける
    const events = step(world, r.ok ? [r.issued] : []);
    expect(events.some((e) => e.type === "commandRejected")).toBe(false);
  });

  it("一度使った一覧は受け付けない", () => {
    const world = fresh();
    const port = new AdmiralPort(1);
    const fleet = world.fleets.find((f) => f.owner === 1)!;
    const o = port.observe(world, fleet.id)!;
    port.decide(world, { listId: o.listId, fleetId: fleet.id, option: 1 });
    expect(port.decide(world, { listId: o.listId, fleetId: fleet.id, option: 1 })).toMatchObject({
      ok: false,
      reason: "consumed",
    });
  });

  it("別の艦隊の一覧、知らない一覧、ない番号は受け付けない", () => {
    const world = fresh();
    const port = new AdmiralPort(1);
    const [f1, f2] = world.fleets.filter((f) => f.owner === 1);
    const o = port.observe(world, f1!.id)!;
    expect(port.decide(world, { listId: o.listId, fleetId: f2!.id, option: 1 })).toMatchObject({
      reason: "otherFleet",
    });
    expect(port.decide(world, { listId: "nope", fleetId: f1!.id, option: 1 })).toMatchObject({
      reason: "unknownList",
    });
    expect(port.decide(world, { listId: o.listId, fleetId: f1!.id, option: 99 })).toMatchObject({
      reason: "unknownOption",
    });
  });

  it("古くなった一覧は受け付けない（時間切れ、新しい一覧、艦隊の状態が変わった）", () => {
    const world = fresh();
    const port = new AdmiralPort(1);
    const fleet = world.fleets.find((f) => f.owner === 1)!;

    const old = port.observe(world, fleet.id)!;
    port.observe(world, fleet.id);
    expect(port.decide(world, { listId: old.listId, fleetId: fleet.id, option: 1 })).toMatchObject({
      reason: "stale",
    });

    const o = port.observe(world, fleet.id)!;
    for (let i = 0; i <= LIST_TTL_TICKS; i++) step(world);
    expect(port.decide(world, { listId: o.listId, fleetId: fleet.id, option: 1 })).toMatchObject({
      reason: "stale",
    });

    const o2 = port.observe(world, fleet.id)!;
    const moveOpt = o2.options.find((x) => x.command.type === "moveFleet")!;
    step(world, [{ faction: 1, command: moveOpt.command }]); // 待機中 → 移動中
    expect(port.decide(world, { listId: o2.listId, fleetId: fleet.id, option: 1 })).toMatchObject({
      reason: "stale",
    });
  });

  it("今は実行できない命令は受け付けない", () => {
    const world = fresh();
    const port = new AdmiralPort(1);
    const a = world.fleets.find((f) => f.owner === 0)!;
    const b = world.fleets.find((f) => f.owner === 1)!;
    b.position = { x: a.position.x + 10, y: a.position.y };
    b.atSystem = null;
    step(world);
    const o = port.observe(world, b.id)!;
    const retreatOpt = o.options.find((x) => x.command.type === "retreat")!;
    // 返事を待つ間に自分の星系をすべて失った（状態は交戦中のまま）
    for (const s of world.systems) if (s.owner === 1) s.owner = 0;
    expect(port.decide(world, { listId: o.listId, fleetId: b.id, option: retreatOpt.number })).toMatchObject({
      ok: false,
      reason: "notExecutable",
      detail: "noRetreatTarget",
    });
  });
});
