import {
  PLACEHOLDER,
  systemBodies,
  createShips,
  builtinAiCommands,
  step,
  type FactionId,
  type Fleet,
  type Hazard,
  type HazardKind,
  type IssuedCommand,
  type SimEvent,
  type WorldState,
} from "../src/index.js";

export interface FleetSpec {
  owner: FactionId;
  ships?: number;
  /** いる星系。pos を指定しないときはその星系の位置に置く。 */
  at?: number;
  pos?: { x: number; y: number };
}

export interface WorldSpec {
  /** [x, y, 持ち主] */
  systems: [number, number, FactionId | null][];
  lanes?: [number, number][];
  hazards?: { kind: HazardKind; x: number; y: number; r: number; phase?: number }[];
  fleets: FleetSpec[];
  factions?: number;
}

/** テスト用に、形を指定して小さな宇宙を作る。 */
export function makeWorld(spec: WorldSpec): WorldState {
  const factionCount = spec.factions ?? 2;
  const systems = spec.systems.map(([x, y, owner], id) => ({
    id,
    name: `S${id}`,
    position: { x, y },
    owner,
    capture: null,
    ...systemBodies(0, id, false, true),
  }));
  const factions = Array.from({ length: factionCount }, (_, id) => ({
    id,
    name: `F${id}`,
    home: Math.max(0, systems.findIndex((s) => s.owner === id)),
    defeated: false,
  }));
  const hazards: Hazard[] = (spec.hazards ?? []).map((h, id) => ({
    id,
    kind: h.kind,
    center: { x: h.x, y: h.y },
    radius: h.r,
    phase: h.phase ?? 0,
  }));
  const fleets: Fleet[] = spec.fleets.map((f, id) => {
    const ships = f.ships ?? 5;
    const at = f.at ?? null;
    const pos = f.pos ?? (at !== null ? systems[at]!.position : { x: 0, y: 0 });
    return {
      id,
      owner: f.owner,
      units: createShips(ships),
      ships,
      hp: ships * PLACEHOLDER.shipHp,
      position: { x: pos.x, y: pos.y },
      atSystem: f.pos ? null : at,
      order: { kind: "idle" },
      inCombat: false,
      retreat: null,
      destroyed: false,
    };
  });
  const hyperlanes = (spec.lanes ?? []).map(([p, q]) => ({ a: Math.min(p, q), b: Math.max(p, q) }));
  return { tick: 0, rng: { seed: 1 }, factions, systems, hyperlanes, hazards, fleets, result: null };
}

/** n 刻み進めて、その間の出来事をすべて返す。 */
export function run(state: WorldState, ticks: number, commands: IssuedCommand[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) events.push(...step(state, i === 0 ? commands : []));
  return events;
}

/** 条件を満たすまで進める（最大 limit 刻み）。満たした刻みまでの出来事を返す。 */
export function runUntil(
  state: WorldState,
  done: (events: SimEvent[]) => boolean,
  limit = 20000,
): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < limit; i++) {
    const events = step(state);
    all.push(...events);
    if (done(events)) return all;
  }
  throw new Error(`${limit} 刻み進めても条件を満たさなかった`);
}

/** 内蔵AI同士で決着まで進める。 */
export function playOut(state: WorldState, limit = 60000): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < limit && !state.result; i++) {
    const commands = state.factions.flatMap((f) => builtinAiCommands(state, f.id));
    all.push(...step(state, commands));
  }
  return all;
}

export const move = (
  faction: FactionId,
  fleetId: number,
  target: number,
  mode: "normal" | "lane" = "normal",
): IssuedCommand => ({ faction, command: { type: "moveFleet", fleetId, target, mode } });

export const retreat = (faction: FactionId, fleetId: number): IssuedCommand => ({
  faction,
  command: { type: "retreat", fleetId },
});

export const hold = (faction: FactionId, fleetId: number): IssuedCommand => ({
  faction,
  command: { type: "hold", fleetId },
});
