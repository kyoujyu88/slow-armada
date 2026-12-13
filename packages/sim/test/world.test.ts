import { describe, expect, it } from "vitest";
import {
  PLACEHOLDER,
  WorldCreationError,
  createWorld,
  defaultUniverseConfig,
  distSq,
  isConnected,
  neighbors,
  segmentTouchesCircle,
  type WorldState,
} from "../src/index.js";

function reachableCount(state: WorldState): number {
  const seen = new Set<number>([0]);
  const queue = [0];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const n of neighbors(state, id)) {
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  return seen.size;
}

describe("宇宙の作成", () => {
  it("種 0〜999 のどれでも、レーンの網が全部の星系につながる", () => {
    const broken: number[] = [];
    for (let seed = 0; seed < 1000; seed++) {
      const world = createWorld(defaultUniverseConfig(seed));
      expect(world.systems).toHaveLength(PLACEHOLDER.systemCount);
      if (reachableCount(world) !== world.systems.length) broken.push(seed);
    }
    expect(broken).toEqual([]);
  });

  it("勢力ごとに別の母星があり、母星はその勢力のもの", () => {
    for (let seed = 0; seed < 200; seed++) {
      const world = createWorld(defaultUniverseConfig(seed));
      const homes = world.factions.map((f) => f.home);
      expect(new Set(homes).size).toBe(world.factions.length);
      for (const f of world.factions) expect(world.systems[f.home]!.owner).toBe(f.id);
      expect(world.systems.filter((s) => s.owner !== null)).toHaveLength(world.factions.length);
    }
  });

  it("各勢力の艦隊は母星から始まる", () => {
    const world = createWorld(defaultUniverseConfig(3));
    for (const fleet of world.fleets) {
      const home = world.factions[fleet.owner]!.home;
      expect(fleet.atSystem).toBe(home);
      expect(fleet.ships).toBe(PLACEHOLDER.shipsPerFleet);
    }
    expect(world.fleets).toHaveLength(PLACEHOLDER.factionCount * PLACEHOLDER.fleetsPerFaction);
  });

  it("宙域は3種類が置かれ、母星には重ならない", () => {
    let kinds = new Set<string>();
    for (let seed = 0; seed < 200; seed++) {
      const world = createWorld(defaultUniverseConfig(seed));
      for (const h of world.hazards) {
        kinds.add(h.kind);
        for (const f of world.factions) {
          const home = world.systems[f.home]!.position;
          expect(distSq(home, h.center)).toBeGreaterThan(h.radius * h.radius);
        }
      }
    }
    expect([...kinds].sort()).toEqual(["dark", "reef", "storm"]);
  });

  it("嵐に重なるレーンをすべて除いても、レーンの網は分かれない（回り道が残る）", () => {
    let storms = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const world = createWorld(defaultUniverseConfig(seed));
      const s = world.hazards.filter((h) => h.kind === "storm");
      storms += s.length;
      const open = world.hyperlanes.filter((l) => {
        const a = world.systems[l.a]!.position;
        const b = world.systems[l.b]!.position;
        return !s.some((h) => segmentTouchesCircle(a, b, h.center, h.radius));
      });
      expect(isConnected(world.systems.length, open)).toBe(true);
    }
    // 置ける場所が見つからずに嵐のない宇宙もあるが、ほとんどの宇宙には嵐がある
    expect(storms).toBeGreaterThan(800);
  });

  it("宙域なしの設定では宙域を置かない", () => {
    const world = createWorld({ ...defaultUniverseConfig(3), hazards: false });
    expect(world.hazards).toEqual([]);
  });

  it("星系を必要な数だけ置けないときは、宇宙を作らずに失敗を返す", () => {
    expect(() => createWorld({ ...defaultUniverseConfig(1), systemCount: 500 })).toThrow(
      WorldCreationError,
    );
  });

  it("母星にする星系が足りないときは、宇宙を作らずに失敗を返す", () => {
    expect(() =>
      createWorld({ ...defaultUniverseConfig(1), systemCount: 2, factionCount: 3 }),
    ).toThrow(WorldCreationError);
  });
});
