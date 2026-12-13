import { describe, expect, it } from "vitest";
import {
  builtinAiCommands,
  createWorld,
  defaultUniverseConfig,
  hashState,
  step,
} from "../src/index.js";
import { makeWorld, playOut, run } from "./helpers.js";

describe("決着（最初の範囲は殲滅だけ）", () => {
  it("内蔵AI同士で、種 0〜199 のどれも決着まで進む", () => {
    const stuck: number[] = [];
    for (let seed = 0; seed < 200; seed++) {
      const world = createWorld(defaultUniverseConfig(seed));
      playOut(world);
      if (!world.result) {
        stuck.push(seed);
        continue;
      }
      const winner = world.result.winner;
      for (const f of world.factions) {
        expect(f.defeated).toBe(f.id !== winner);
        const alive = world.fleets.some((x) => x.owner === f.id && !x.destroyed);
        expect(alive).toBe(f.id === winner);
      }
    }
    expect(stuck).toEqual([]);
  });

  it("内蔵AI同士の対戦では、撤退と占領が起きる", () => {
    let retreats = 0;
    let captures = 0;
    for (let seed = 0; seed < 30; seed++) {
      const events = playOut(createWorld(defaultUniverseConfig(seed)));
      retreats += events.filter((e) => e.type === "retreatJumped").length;
      captures += events.filter((e) => e.type === "systemCaptured").length;
    }
    expect(retreats).toBeGreaterThan(0);
    expect(captures).toBeGreaterThan(0);
  });

  it("決着した後は刻みだけ進み、ほかは変わらない", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, 1]],
      fleets: [{ owner: 0, ships: 5, pos: { x: 300, y: 0 } }, { owner: 1, ships: 1, pos: { x: 310, y: 0 } }],
    });
    run(world, 400);
    expect(world.result?.winner).toBe(0);
    const snapshot = hashState({ ...world, tick: 0 });
    const events = step(world, builtinAiCommands(world, 0));
    expect(events).toEqual([]);
    expect(hashState({ ...world, tick: 0 })).toBe(snapshot);
  });
});

describe("内蔵AI", () => {
  it("自分の艦隊にだけ命令を出す", () => {
    const world = createWorld(defaultUniverseConfig(4));
    for (const f of world.factions) {
      for (const c of builtinAiCommands(world, f.id)) {
        expect(c.faction).toBe(f.id);
        expect(world.fleets[c.command.fleetId]!.owner).toBe(f.id);
      }
    }
  });

  it("撃ち合いで相手がかなり強いときは撤退する", () => {
    const world = makeWorld({
      systems: [[0, 0, 0], [600, 0, 1]],
      fleets: [{ owner: 0, ships: 1, pos: { x: 300, y: 0 } }, { owner: 1, ships: 5, pos: { x: 320, y: 0 } }],
    });
    step(world);
    const cmds = builtinAiCommands(world, 0);
    expect(cmds).toContainEqual({ faction: 0, command: { type: "retreat", fleetId: 0 } });
    expect(builtinAiCommands(world, 1).some((c) => c.command.type === "retreat")).toBe(false);
  });

  it("同じ状態なら同じ命令を返し、状態は書き換えない", () => {
    const world = createWorld(defaultUniverseConfig(8));
    const before = hashState(world);
    expect(builtinAiCommands(world, 0)).toEqual(builtinAiCommands(world, 0));
    expect(hashState(world)).toBe(before);
  });
});
