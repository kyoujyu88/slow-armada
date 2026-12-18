import { describe, expect, it } from "vitest";
import { createShips, PLACEHOLDER, retreatTarget, step } from "../src/index.js";
import { makeWorld, move, retreat, run, runUntil } from "./helpers.js";

/** 撃ち合っている最中の2艦隊（0番が勢力0、1番が勢力1）。 */
function duel(opts: { hazards?: Parameters<typeof makeWorld>[0]["hazards"]; ships0?: number; ships1?: number } = {}) {
  const world = makeWorld({
    systems: [[0, 0, 0], [-400, 0, 0], [800, 0, 1]],
    hazards: opts.hazards ?? [],
    fleets: [
      { owner: 0, ships: opts.ships0 ?? 5, pos: { x: 300, y: 0 } },
      { owner: 1, ships: opts.ships1 ?? 5, pos: { x: 330, y: 0 } },
    ],
  });
  step(world); // 撃ち合いに入る
  return world;
}

describe("撃ち合い", () => {
  it("近づいた敵どうしは自動で撃ち合い、隻数が減っていく", () => {
    const world = duel({ ships0: 5, ships1: 3 });
    expect(world.fleets[0]!.inCombat).toBe(true);
    const events = runUntil(world, (ev) => ev.some((e) => e.type === "fleetDestroyed"));
    expect(events).toContainEqual(expect.objectContaining({ type: "fleetDestroyed", fleetId: 1 }));
    expect(world.fleets[0]!.ships).toBeGreaterThan(0);
    expect(world.fleets[0]!.ships).toBeLessThan(5);
  });

  it("星系で待機している艦隊も、近づいた艦隊と撃ち合う", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, 1]],
      fleets: [{ owner: 0, at: 0 }, { owner: 1, at: 1 }],
    });
    step(world, [move(0, 0, 1)]);
    const events = runUntil(world, (ev) => ev.some((e) => e.type === "combatStarted"));
    expect(events).toContainEqual(expect.objectContaining({ type: "combatStarted", fleetId: 1 }));
    expect(world.fleets[1]!.atSystem).toBe(1);
    // 撃ち合っている間は動かない
    const pos = { ...world.fleets[0]!.position };
    run(world, 10);
    expect(world.fleets[0]!.position).toEqual(pos);
  });

  it("同じ力の艦隊が同じ刻みに沈むと、引き分けで決着する", () => {
    const world = duel();
    const events = runUntil(world, (ev) => ev.some((e) => e.type === "matchEnded"));
    expect(events).toContainEqual(expect.objectContaining({ type: "matchEnded", winner: null }));
    expect(world.result?.winner).toBeNull();
  });
});

describe("撤退", () => {
  it("撃ち合っていないときは撤退できない", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, 1]],
      fleets: [{ owner: 0, at: 0 }, { owner: 1, at: 1 }],
    });
    const events = step(world, [retreat(0, 0)]);
    expect(events).toContainEqual(expect.objectContaining({ type: "commandRejected", reason: "notInCombat" }));
  });

  it("ための間は撃てず動けず、敵からは撃たれ続け、終わると一番近い自分の星系へ跳ぶ", () => {
    const world = duel();
    const before = world.fleets[1]!.hp;
    const pos = { ...world.fleets[0]!.position };
    step(world, [retreat(0, 0), move(0, 0, 1)]);
    expect(world.fleets[0]!.retreat?.phase).toBe("charging");
    run(world, PLACEHOLDER.retreatChargeTicks - 2);
    expect(world.fleets[0]!.retreat?.phase).toBe("charging");
    expect(world.fleets[0]!.position).toEqual(pos);
    // 撃っていないので、相手の耐久は撤退を始める前の刻みのまま
    expect(world.fleets[1]!.hp).toBe(before);
    expect(world.fleets[0]!.hp).toBeLessThan(5 * PLACEHOLDER.shipHp);
    const events = run(world, 1);
    expect(events).toContainEqual(expect.objectContaining({ type: "retreatJumped", fleetId: 0, systemId: 0 }));
    expect(world.fleets[0]!.inCombat).toBe(false);
    const arrived = runUntil(world, (ev) => ev.some((e) => e.type === "retreatArrived"));
    expect(arrived).toContainEqual(expect.objectContaining({ type: "retreatArrived", systemId: 0 }));
    expect(world.fleets[0]!.atSystem).toBe(0);
  });

  it("暗黒空間の中では撤退できない", () => {
    const world = duel({ hazards: [{ kind: "dark", x: 300, y: 0, r: 100 }] });
    const events = step(world, [retreat(0, 0)]);
    expect(events).toContainEqual(expect.objectContaining({ type: "commandRejected", reason: "darkSpace" }));
  });

  it("自分の勢力の星系が一つもないときは撤退できない", () => {
    const world = duel();
    for (const s of world.systems) if (s.owner === 0) s.owner = null;
    const events = step(world, [retreat(0, 0)]);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "commandRejected", reason: "noRetreatTarget" }),
    );
  });

  it("暗礁宙域の中の星系は撤退先に選ばない", () => {
    const world = duel({ hazards: [{ kind: "reef", x: 0, y: 0, r: 50 }] });
    expect(retreatTarget(world, world.fleets[0]!)?.id).toBe(1);
  });

  it("撤退先は超空間に入る時点で決め直す", () => {
    const world = duel();
    step(world, [retreat(0, 0)]);
    world.systems[0]!.owner = 1; // ための間に一番近い星系を奪われた
    const events = run(world, PLACEHOLDER.retreatChargeTicks);
    expect(events).toContainEqual(expect.objectContaining({ type: "retreatJumped", systemId: 1 }));
  });

  it("ための間に自分の星系が一つもなくなったら、撤退せずに撃ち合いを続ける", () => {
    const world = duel();
    step(world, [retreat(0, 0)]);
    for (const s of world.systems) if (s.owner === 0) s.owner = 1;
    const events = run(world, PLACEHOLDER.retreatChargeTicks);
    expect(events).toContainEqual(expect.objectContaining({ type: "retreatCancelled", fleetId: 0 }));
    expect(world.fleets[0]!.retreat).toBeNull();
    expect(world.fleets[0]!.inCombat).toBe(true);
  });

  it("最後の1隻が沈む刻みにためが終わっても、沈む方が先", () => {
    const world = duel();
    // ための刻み数ちょうどで耐久が尽きるようにしておく
    const fleet = world.fleets[0]!;
    fleet.hp = PLACEHOLDER.retreatChargeTicks * 5 * PLACEHOLDER.damagePerShipPerTick;
    fleet.ships = Math.ceil(fleet.hp / PLACEHOLDER.shipHp);
    fleet.units = createShips(5, fleet.hp);
    const events = run(world, PLACEHOLDER.retreatChargeTicks, [retreat(0, 0)]);
    expect(events).toContainEqual(expect.objectContaining({ type: "fleetDestroyed", fleetId: 0 }));
    expect(events.some((e) => e.type === "retreatJumped")).toBe(false);
  });
});
