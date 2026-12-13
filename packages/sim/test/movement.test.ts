import { describe, expect, it } from "vitest";
import { PLACEHOLDER, isOnLane, step } from "../src/index.js";
import { hold, makeWorld, move, run, runUntil } from "./helpers.js";

/** 着くまでの刻み数。 */
function ticksToArrive(mode: "normal" | "lane"): number {
  const world = makeWorld({
    systems: [[0, 0, 0], [600, 0, null]],
    lanes: [[0, 1]],
    fleets: [{ owner: 0, at: 0 }, { owner: 1, at: 1, pos: { x: 5000, y: 5000 } }],
  });
  step(world, [move(0, 0, 1, mode)]);
  runUntil(world, (ev) => ev.some((e) => e.type === "fleetArrived"));
  expect(world.fleets[0]!.atSystem).toBe(1);
  return world.tick;
}

describe("通常航行とハイパーレーン", () => {
  it("レーンの方が通常航行より早く着く", () => {
    expect(ticksToArrive("lane")).toBeLessThan(ticksToArrive("normal"));
  });

  it("レーンは出口まで。出口から先は通常航行で星系に入る", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null]],
      lanes: [[0, 1]],
      fleets: [{ owner: 0, at: 0 }, { owner: 1, pos: { x: 5000, y: 5000 } }],
    });
    step(world, [move(0, 0, 1, "lane")]);
    const fleet = world.fleets[0]!;
    expect(isOnLane(fleet)).toBe(true);
    // 出口（星系の手前 gateDistance）を過ぎるまではレーンの上
    for (let i = 0; i < 200 && isOnLane(fleet); i++) step(world);
    expect(isOnLane(fleet)).toBe(false);
    expect(600 - fleet.position.x).toBeCloseTo(PLACEHOLDER.gateDistance, 5);
    expect(fleet.order.kind).toBe("move");
  });

  it("レーンの上にいる艦隊は撃ち合わない。通常航行ですれ違うと撃ち合う", () => {
    const setup = () =>
      makeWorld({
        systems: [[0, 0, 0], [600, 0, null]],
        lanes: [[0, 1]],
        fleets: [{ owner: 0, at: 0 }, { owner: 1, pos: { x: 300, y: 10 } }],
      });
    const byLane = setup();
    const laneEvents = run(byLane, 300, [move(0, 0, 1, "lane")]);
    expect(laneEvents.some((e) => e.type === "combatStarted")).toBe(false);
    expect(byLane.fleets[0]!.atSystem).toBe(1);

    const byNormal = setup();
    const normalEvents = run(byNormal, 300, [move(0, 0, 1, "normal")]);
    expect(normalEvents.some((e) => e.type === "combatStarted")).toBe(true);
  });

  it("宙域嵐で止まっているレーンには入らず、開くまで入口で待つ", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null]],
      lanes: [[0, 1]],
      hazards: [{ kind: "storm", x: 300, y: 0, r: 50, phase: 0 }],
      fleets: [{ owner: 0, at: 0 }, { owner: 1, pos: { x: 5000, y: 5000 } }],
    });
    run(world, 100, [move(0, 0, 1, "lane")]);
    expect(world.fleets[0]!.position).toEqual({ x: 0, y: 0 });
    run(world, PLACEHOLDER.stormClosedTicks);
    expect(world.fleets[0]!.position.x).toBeGreaterThan(0);
  });

  it("嵐に重ならないレーンは止まらない", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null]],
      lanes: [[0, 1]],
      hazards: [{ kind: "storm", x: 300, y: 400, r: 50, phase: 0 }],
      fleets: [{ owner: 0, at: 0 }, { owner: 1, pos: { x: 5000, y: 5000 } }],
    });
    run(world, 10, [move(0, 0, 1, "lane")]);
    expect(world.fleets[0]!.position.x).toBeGreaterThan(0);
  });

  it("暗礁宙域の中では通常航行が遅くなる", () => {
    const arrive = (withReef: boolean) => {
      const world = makeWorld({
        systems: [[0, 0, 0], [400, 0, null]],
        hazards: withReef ? [{ kind: "reef", x: 200, y: 0, r: 100 }] : [],
        fleets: [{ owner: 0, at: 0 }, { owner: 1, pos: { x: 5000, y: 5000 } }],
      });
      step(world, [move(0, 0, 1)]);
      runUntil(world, (ev) => ev.some((e) => e.type === "fleetArrived"));
      return world.tick;
    };
    expect(arrive(true)).toBeGreaterThan(arrive(false) + 40);
  });

  it("待機の命令で、宇宙空間のその場にとどまる", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null]],
      fleets: [{ owner: 0, at: 0 }, { owner: 1, pos: { x: 5000, y: 5000 } }],
    });
    run(world, 50, [move(0, 0, 1)]);
    step(world, [hold(0, 0)]);
    const stopped = { ...world.fleets[0]!.position };
    run(world, 50);
    expect(world.fleets[0]!.position).toEqual(stopped);
    expect(world.fleets[0]!.atSystem).toBeNull();
  });

  it("宇宙空間からレーンで向かうときは、まず一番近い星系へ通常航行で入ってから乗る", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null], [1200, 0, null]],
      lanes: [[0, 1], [1, 2]],
      fleets: [{ owner: 0, pos: { x: 550, y: 100 } }, { owner: 1, pos: { x: 5000, y: 5000 } }],
    });
    step(world, [move(0, 0, 2, "lane")]);
    const order = world.fleets[0]!.order;
    expect(order.kind === "move" && order.legs.map((l) => [l.to, l.via])).toEqual([
      [1, "normal"],
      [2, "lane"],
    ]);
    runUntil(world, (ev) => ev.some((e) => e.type === "fleetArrived"));
    expect(world.fleets[0]!.atSystem).toBe(2);
  });

  it("他勢力の艦隊への命令は受け付けない", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, 1]],
      fleets: [{ owner: 0, at: 0 }, { owner: 1, at: 1 }],
    });
    const events = step(world, [move(0, 1, 0)]);
    expect(events).toContainEqual(expect.objectContaining({ type: "commandRejected", reason: "notOwner" }));
    expect(world.fleets[1]!.order.kind).toBe("idle");
  });
});
