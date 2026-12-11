import { describe, expect, it } from "vitest";
import {
  cloneState,
  createRng,
  createWorld,
  defaultUniverseConfig,
  hashState,
  nextUint32,
  step,
  type IssuedCommand,
  type WorldState,
} from "../src/index.js";

/** テスト用の決まった命令の台本。刻み番号 → その刻みに出す命令。 */
function script(world: WorldState): Map<number, IssuedCommand[]> {
  const plan = new Map<number, IssuedCommand[]>();
  const n = world.systems.length;
  world.fleets.forEach((fleet, i) => {
    const at = i * 7;
    const list = plan.get(at) ?? [];
    list.push({
      faction: fleet.owner,
      command: { type: "moveFleet", fleetId: fleet.id, target: (i * 5 + 3) % n },
    });
    plan.set(at, list);
  });
  return plan;
}

function run(state: WorldState, plan: Map<number, IssuedCommand[]>, ticks: number): WorldState {
  for (let i = 0; i < ticks; i++) step(state, plan.get(state.tick) ?? []);
  return state;
}

describe("乱数", () => {
  it("同じ種なら同じ並びになる", () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 100 }, () => nextUint32(a));
    const seqB = Array.from({ length: 100 }, () => nextUint32(b));
    expect(seqA).toEqual(seqB);
  });
});

describe("シミュレーション核の決定性", () => {
  it("同じ種で作った宇宙は同じになる", () => {
    const a = createWorld(defaultUniverseConfig(1234));
    const b = createWorld(defaultUniverseConfig(1234));
    expect(hashState(a)).toBe(hashState(b));
  });

  it("種が違えば宇宙も変わる", () => {
    const a = createWorld(defaultUniverseConfig(1));
    const b = createWorld(defaultUniverseConfig(2));
    expect(hashState(a)).not.toBe(hashState(b));
  });

  it("同じ入力で同じ刻み数進めると、同じ状態になる", () => {
    const a = createWorld(defaultUniverseConfig(99));
    const b = createWorld(defaultUniverseConfig(99));
    run(a, script(a), 500);
    run(b, script(b), 500);
    expect(a.tick).toBe(500);
    expect(hashState(a)).toBe(hashState(b));
  });

  it("途中で保存して復元しても、通しで進めたのと同じになる", () => {
    const straight = createWorld(defaultUniverseConfig(7));
    const plan = script(straight);
    run(straight, plan, 400);

    const first = run(createWorld(defaultUniverseConfig(7)), plan, 150);
    const restored = cloneState(first);
    run(restored, plan, 250);

    expect(hashState(restored)).toBe(hashState(straight));
  });

  it("同じ刻みの命令は、届いた順に関係なく同じ結果になる", () => {
    const a = createWorld(defaultUniverseConfig(5));
    const b = createWorld(defaultUniverseConfig(5));
    const cmds: IssuedCommand[] = a.fleets.map((f) => ({
      faction: f.owner,
      command: { type: "moveFleet", fleetId: f.id, target: 0 },
    }));
    step(a, cmds);
    step(b, [...cmds].reverse());
    expect(hashState(a)).toBe(hashState(b));
  });
});

describe("移動", () => {
  it("命令した星系に艦隊が着き、到着の出来事が出る", () => {
    const world = createWorld(defaultUniverseConfig(3));
    const fleet = world.fleets[0]!;
    const target = world.systems.find((s) => s.id !== fleet.atSystem)!;
    step(world, [
      { faction: fleet.owner, command: { type: "moveFleet", fleetId: fleet.id, target: target.id } },
    ]);
    let arrived = false;
    for (let i = 0; i < 2000 && !arrived; i++) {
      arrived = step(world).some((e) => e.type === "fleetArrived" && e.fleetId === fleet.id);
    }
    expect(arrived).toBe(true);
    expect(fleet.atSystem).toBe(target.id);
    expect(fleet.position).toEqual(target.position);
  });

  it("他勢力の艦隊への命令は受け付けない", () => {
    const world = createWorld(defaultUniverseConfig(3));
    const fleet = world.fleets.find((f) => f.owner === 1)!;
    const events = step(world, [
      { faction: 0, command: { type: "moveFleet", fleetId: fleet.id, target: 0 } },
    ]);
    expect(events.some((e) => e.type === "commandRejected")).toBe(true);
    expect(fleet.order.kind).toBe("idle");
  });
});
