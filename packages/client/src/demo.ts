import type { IssuedCommand, SimEvent, WorldState } from "@slow-armada/sim";

/**
 * 表示を確かめるための仮の命令（デモ用）。
 * 艦隊を星系から星系へ順に動かし続けるだけで、AI でもゲームの遊びでもない。
 */
export function createDemoOrders(world: WorldState) {
  const n = world.systems.length;
  const nextTarget = new Map<number, number>();

  function orderFor(fleetId: number): IssuedCommand | null {
    const fleet = world.fleets[fleetId];
    if (!fleet || n < 2) return null;
    const current = nextTarget.get(fleetId) ?? fleetId * 3;
    let target = (current + 1) % n;
    if (target === fleet.atSystem) target = (target + 1) % n;
    nextTarget.set(fleetId, target);
    return { faction: fleet.owner, command: { type: "moveFleet", fleetId, target } };
  }

  return {
    initial(): IssuedCommand[] {
      return world.fleets.flatMap((f) => orderFor(f.id) ?? []);
    },
    react(events: readonly SimEvent[]): IssuedCommand[] {
      return events.flatMap((e) => (e.type === "fleetArrived" ? (orderFor(e.fleetId) ?? []) : []));
    },
  };
}
