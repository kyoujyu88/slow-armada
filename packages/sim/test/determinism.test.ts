import { describe, expect, it } from "vitest";
import {
  builtinAiCommands,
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

/** 内蔵AI同士で n 刻み進める。命令の記録も返す（再生のテストに使う）。 */
function runAi(state: WorldState, ticks: number, log?: Map<number, IssuedCommand[]>): WorldState {
  for (let i = 0; i < ticks; i++) {
    const cmds = state.factions.flatMap((f) => builtinAiCommands(state, f.id));
    if (log && cmds.length > 0) log.set(state.tick, cmds);
    step(state, cmds);
  }
  return state;
}

/** 記録した命令をそのまま流し直す。 */
function replay(state: WorldState, log: Map<number, IssuedCommand[]>, ticks: number): WorldState {
  for (let i = 0; i < ticks; i++) step(state, log.get(state.tick) ?? []);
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
    const a = runAi(createWorld(defaultUniverseConfig(99)), 1500);
    const b = runAi(createWorld(defaultUniverseConfig(99)), 1500);
    expect(a.tick).toBe(1500);
    expect(hashState(a)).toBe(hashState(b));
  });

  it("途中で保存して復元しても、通しで進めたのと同じになる", () => {
    const straight = runAi(createWorld(defaultUniverseConfig(7)), 1200);
    const half = runAi(createWorld(defaultUniverseConfig(7)), 500);
    const restored = runAi(cloneState(half), 700);
    expect(hashState(restored)).toBe(hashState(straight));
  });

  it("確定した命令の記録から再生すると、同じ状態になる", () => {
    const log = new Map<number, IssuedCommand[]>();
    const original = runAi(createWorld(defaultUniverseConfig(11)), 1500, log);
    const replayed = replay(createWorld(defaultUniverseConfig(11)), log, 1500);
    expect(hashState(replayed)).toBe(hashState(original));
  });

  it("同じ刻みの命令は、届いた順に関係なく同じ結果になる", () => {
    const a = createWorld(defaultUniverseConfig(5));
    const b = createWorld(defaultUniverseConfig(5));
    const cmds: IssuedCommand[] = a.fleets.flatMap((f) => [
      { faction: f.owner, command: { type: "moveFleet", fleetId: f.id, target: 0, mode: "lane" } },
      { faction: f.owner, command: { type: "moveFleet", fleetId: f.id, target: 1, mode: "normal" } },
      { faction: f.owner, command: { type: "hold", fleetId: f.id } },
    ]);
    step(a, cmds);
    step(b, [...cmds].reverse());
    for (let i = 0; i < 300; i++) {
      step(a);
      step(b);
    }
    expect(hashState(a)).toBe(hashState(b));
  });
});
