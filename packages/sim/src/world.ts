import {
  PLACEHOLDER,
  placeholderFactionName,
  placeholderSystemName,
} from "./placeholders.js";
import { createRng, nextInt } from "./rng.js";
import type {
  Faction,
  Fleet,
  Hyperlane,
  StarSystem,
  UniverseConfig,
  WorldState,
} from "./types.js";

/** 仮置きの値で埋めた宇宙作成の設定。seed だけ選べる。 */
export function defaultUniverseConfig(seed: number): UniverseConfig {
  return {
    seed,
    systemCount: PLACEHOLDER.systemCount,
    factionCount: PLACEHOLDER.factionCount,
    fleetsPerFaction: PLACEHOLDER.fleetsPerFaction,
    shipsPerFleet: PLACEHOLDER.shipsPerFleet,
  };
}

/**
 * 設定から最初の宇宙を作る。同じ設定なら必ず同じ宇宙になる。
 * 星系の並べ方やレーンの張り方は土台用の仮のもの。
 */
export function createWorld(config: UniverseConfig): WorldState {
  const rng = createRng(config.seed);

  const systems = placeSystems(config.systemCount, rng);
  const hyperlanes = connectNearest(systems, PLACEHOLDER.hyperlanesPerSystem);

  const factions: Faction[] = [];
  for (let i = 0; i < config.factionCount; i++) {
    factions.push({ id: i, name: placeholderFactionName(i) });
  }

  // 勢力ごとに重ならない母星系を選び、そこに艦隊を置く
  const homeIds: number[] = [];
  while (homeIds.length < Math.min(config.factionCount, systems.length)) {
    const id = nextInt(rng, systems.length);
    if (!homeIds.includes(id)) homeIds.push(id);
  }

  const fleets: Fleet[] = [];
  for (const faction of factions) {
    const home = systems[homeIds[faction.id] ?? 0];
    if (!home) continue;
    for (let j = 0; j < config.fleetsPerFaction; j++) {
      fleets.push({
        id: fleets.length,
        owner: faction.id,
        ships: config.shipsPerFleet,
        position: { x: home.position.x, y: home.position.y },
        atSystem: home.id,
        order: { kind: "idle" },
      });
    }
  }

  return { tick: 0, rng, factions, systems, hyperlanes, fleets };
}

function placeSystems(count: number, rng: { seed: number }): StarSystem[] {
  const size = PLACEHOLDER.universeSize;
  const minDistSq = PLACEHOLDER.minSystemDistance ** 2;
  const systems: StarSystem[] = [];
  // 座標は整数にして、作る段階で小数の誤差が入らないようにする
  for (let attempt = 0; systems.length < count && attempt < count * 200; attempt++) {
    const x = nextInt(rng, size + 1) - size / 2;
    const y = nextInt(rng, size + 1) - size / 2;
    const tooClose = systems.some((s) => {
      const dx = s.position.x - x;
      const dy = s.position.y - y;
      return dx * dx + dy * dy < minDistSq;
    });
    if (tooClose) continue;
    const id = systems.length;
    systems.push({ id, name: placeholderSystemName(id), position: { x, y } });
  }
  return systems;
}

function connectNearest(systems: StarSystem[], perSystem: number): Hyperlane[] {
  const keys = new Set<string>();
  const lanes: Hyperlane[] = [];
  for (const s of systems) {
    const nearest = systems
      .filter((o) => o.id !== s.id)
      .map((o) => {
        const dx = o.position.x - s.position.x;
        const dy = o.position.y - s.position.y;
        return { id: o.id, d: dx * dx + dy * dy };
      })
      // 距離が同じときは id で決めて、並びが揺れないようにする
      .sort((p, q) => p.d - q.d || p.id - q.id)
      .slice(0, perSystem);
    for (const n of nearest) {
      const a = Math.min(s.id, n.id);
      const b = Math.max(s.id, n.id);
      const key = `${a}-${b}`;
      if (keys.has(key)) continue;
      keys.add(key);
      lanes.push({ a, b });
    }
  }
  return lanes.sort((p, q) => p.a - q.a || p.b - q.b);
}
