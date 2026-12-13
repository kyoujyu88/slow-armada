import { describe, expect, it } from "vitest";
import { PLACEHOLDER, step } from "../src/index.js";
import { makeWorld, move, run } from "./helpers.js";

describe("星系を奪う", () => {
  it("敵艦隊のいない星系に一定時間とどまると、自分の星系になる", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null], [3000, 0, 1]],
      fleets: [{ owner: 0, at: 1 }, { owner: 1, at: 2 }],
    });
    run(world, PLACEHOLDER.captureTicks - 1);
    expect(world.systems[1]!.owner).toBeNull();
    expect(world.systems[1]!.capture).toEqual({ faction: 0, ticks: PLACEHOLDER.captureTicks - 1 });
    const events = run(world, 1);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "systemCaptured", systemId: 1, faction: 0, from: null }),
    );
    expect(world.systems[1]!.owner).toBe(0);
  });

  it("敵の母星も奪える", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, 1]],
      fleets: [{ owner: 0, at: 1 }, { owner: 1, pos: { x: 3000, y: 3000 } }],
    });
    run(world, PLACEHOLDER.captureTicks);
    expect(world.systems[1]!.owner).toBe(0);
  });

  it("撃ち合っている間は奪えない", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, 1]],
      fleets: [{ owner: 0, at: 1 }, { owner: 1, pos: { x: 640, y: 0 } }],
    });
    run(world, 20);
    expect(world.fleets[0]!.inCombat).toBe(true);
    expect(world.systems[1]!.capture).toBeNull();
  });

  it("敵の艦隊が着いた刻みには、その星系の占領は進まない", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null], [3000, 0, 1]],
      fleets: [{ owner: 0, at: 1 }, { owner: 1, pos: { x: 601, y: 0 } }],
    });
    world.systems[1]!.capture = { faction: 0, ticks: PLACEHOLDER.captureTicks - 1 };
    step(world, [move(1, 1, 1)]);
    expect(world.fleets[1]!.atSystem).toBe(1);
    expect(world.systems[1]!.owner).toBeNull();
    expect(world.systems[1]!.capture).toBeNull();
  });

  it("星系を離れると、それまでの占領の進みは消える", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, null], [3000, 0, 1]],
      fleets: [{ owner: 0, at: 1 }, { owner: 1, at: 2 }],
    });
    run(world, 50);
    run(world, 1, [move(0, 0, 0)]);
    expect(world.systems[1]!.capture).toBeNull();
  });
});
