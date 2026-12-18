import { drills, drillLimit, type Drill } from "./drills.js";
import {
  ECONOMY,
  MAX_WAYPOINTS,
  PLACEHOLDER as P,
  RESEARCH,
  buildBlockedReason,
  commandRejectReason,
  createWorld,
  createShips,
  deployLegacyBattle,
  shipTotals,
  atDock,
  findLane,
  inBounds,
  researchBlockedReason,
  type BuildOrder,
  type Command,
  type Fleet,
  type ResearchOrder,
  type TravelMode,
  type UniverseConfig,
  type Vec2,
  type WorldState,
} from "@slow-armada/sim";

export const maxSaveBytes = 1_000_000;
export const saveKey = "slow-armada.campaign.v1";
export const autoKey = "slow-armada.autosave.v1";
export const speeds = [0.1, 1, 2, 4, 8] as const;
export const modes = ["lane", "jump", "normal"] as const;
export type Tone = "info" | "danger" | "good" | "gold";
export interface Entry {
  tick: number;
  text: string;
  tone: Tone;
}
export type Target = number | Vec2 | null;
export type Setup = UniverseConfig & { speed: number };
export interface Save {
  version: 1 | 2;
  savedAt?: number;
  drill?: Drill | null;
  setup: Setup;
  world: WorldState;
  pending: Command[];
  builds: BuildOrder[];
  selected: number;
  log: Entry[];
  delegated: number[];
  governor: boolean;
  mode: TravelMode;
  target: Target;
  waypoints?: Vec2[];
  research?: ResearchOrder | null;
  tab?: "fleet" | "civil" | "tech";
  colony?: number;
}

function check(test: unknown): asserts test {
  if (!test) throw Error("有効な作戦記録がありません");
}
function natural(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}
function route(points: Vec2[] | undefined) {
  return (
    points === undefined || (Array.isArray(points) && points.length <= MAX_WAYPOINTS && points.every(inBounds))
  );
}

/** 破損した記録で現行の宇宙を置き換えない。規模を制限してから不変部分を元の星図と照合する。 */
export function decodeSave(raw: string | null): Save {
  check(raw && raw.length < maxSaveBytes);
  const save = JSON.parse(raw) as Save;
  const legacy = save?.version === 1;
  check((legacy || save?.version === 2) && (save.savedAt === undefined || natural(save.savedAt)));
  const { setup, world: w } = save;
  check(
    Number.isSafeInteger(setup.seed) &&
      [8, 10, 14].includes(setup.systemCount) &&
      setup.factionCount === 2 &&
      setup.fleetsPerFaction === 2 &&
      setup.shipsPerFleet === 5 &&
      typeof setup.hazards === "boolean" &&
      (setup.map === "random" || setup.map === "frontier") &&
      (setup.victory === "score" || setup.victory === "annihilation") &&
      [150, ECONOMY.goal, 600].includes(setup.goal!) &&
      speeds.some((n) => n === setup.speed),
  );
  check(w.result === null && natural(w.tick) && w.campaign && natural(w.rng.seed) && w.rng.seed <= 0xffffffff);
  if (save.drill)
    check(
      typeof save.drill.id === "string" &&
        Object.hasOwn(drills, save.drill.id) &&
        setup.map === "frontier" &&
        natural(save.drill.start) &&
        save.drill.start <= w.tick &&
        ["active", "cleared", "missed"].includes(save.drill.status),
    );
  const base = createWorld(setup),
    c = w.campaign;
  const battle = save.drill?.report;
  if (battle !== undefined) {
    check(
      save.drill?.id === "battle" &&
        save.drill.status !== "active" &&
        battle &&
        natural(battle.elapsed) &&
        battle.elapsed <= drillLimit &&
        battle.elapsed + save.drill.start <= w.tick &&
        Array.isArray(battle.fleets) &&
        battle.fleets.length === base.fleets.length,
    );
    for (const row of battle.fleets) {
      check(
        row &&
          (row.tactic === null || row.tactic === "shield" || row.tactic === "salvo") &&
          Array.isArray(row.units) &&
          row.units.length === setup.shipsPerFleet,
      );
      for (const u of row.units) check(u && Number.isFinite(u.hp) && u.hp >= 0 && u.hp <= P.shipHp);
    }
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  check(
    same(w.factions, base.factions) && same(w.hyperlanes, base.hyperlanes) && same(w.hazards, base.hazards),
  );
  check(
    ["balanced", "trade", "strike"].includes(setup.opponent ?? "balanced") &&
      (c.opponent ?? "balanced") === (setup.opponent ?? "balanced"),
  );
  check(c.goal === setup.goal && c.victory === setup.victory && c.capacity === setup.shipsPerFleet);
  check(
    Array.isArray(w.systems) &&
      Array.isArray(c.colonies) &&
      Array.isArray(c.accounts) &&
      w.systems.length === base.systems.length &&
      c.colonies.length === w.systems.length &&
      c.accounts.length === 2,
  );
  const system = (id: number) => natural(id) && id < w.systems.length;
  const side = (id: number) => id === 0 || id === 1;
  for (const [i, s] of w.systems.entries()) {
    const star = base.systems[i]!,
      site = c.colonies[i]!;
    if (legacy) {
      s.star = star.star;
      s.planets = star.planets;
    }
    check(
      s.star === star.star &&
        same(s.planets, star.planets) &&
        s.id === i &&
        s.name === star.name &&
        same(s.position, star.position) &&
        (s.owner === null || side(s.owner)),
    );
    if (s.capture)
      check(side(s.capture.faction) && natural(s.capture.ticks) && s.capture.ticks < P.captureTicks);
    if (site.facility !== null)
      check(typeof site.facility === "string" && Object.hasOwn(ECONOMY.costs, site.facility));
    if (site.project)
      check(
        typeof site.project.facility === "string" &&
          Object.hasOwn(ECONOMY.costs, site.project.facility) &&
          natural(site.project.remaining) &&
          site.project.remaining > 0 &&
          site.project.remaining <= ECONOMY.construction,
      );
  }
  for (const a of c.accounts) {
    check(
      natural(a.credits) && natural(a.points.economy) && natural(a.points.trade) && natural(a.points.research),
    );
    if (a.field !== undefined) check(RESEARCH.fields.includes(a.field));
  }
  const validFleet = (f: Fleet, i: number) => {
    check(f.id === i && f.owner === base.fleets[i]!.owner && inBounds(f.position));
    check(
      Number.isFinite(f.hp) &&
        typeof f.inCombat === "boolean" &&
        (f.disabled === undefined || (natural(f.disabled) && f.disabled <= P.jamTicks)) &&
        f.hp >= 0 &&
        f.hp <= P.shipHp * c.capacity &&
        natural(f.ships) &&
        f.destroyed === (f.ships === 0),
    );
    if (legacy) {
      check(Math.ceil(f.hp / P.shipHp) === f.ships);
      f.units = createShips(c.capacity, f.hp);
      delete f.refit;
    }
    check(Array.isArray(f.units) && f.units.length === c.capacity);
    for (const unit of f.units) {
      check(Number.isFinite(unit.hp) && unit.hp >= 0 && unit.hp <= P.shipHp);
      const m = unit.motion;
      if (m === null) continue;
      check(
        unit.hp > 0 &&
          f.inCombat &&
          inBounds(m) &&
          Number.isFinite(m.vx) &&
          Number.isFinite(m.vy) &&
          Math.max(Math.abs(m.vx), Math.abs(m.vy)) <= 1 &&
          natural(m.since) &&
          m.since <= w.tick &&
          natural(m.enemy) &&
          m.enemy < base.fleets.length &&
          base.fleets[m.enemy]!.owner !== f.owner &&
          (m.target === null || (natural(m.target) && m.target < c.capacity)),
      );
    }
    const totals = shipTotals(f.units);
    check(f.ships === totals.ships && f.hp === totals.hp);
    check(f.atSystem === null || system(f.atSystem));
    if (f.refit !== undefined)
      check(
        f.refit &&
          atDock(w, f) &&
          f.ships < c.capacity &&
          f.refit.systemId === f.atSystem &&
          natural(f.refit.ticks) &&
          f.refit.ticks < ECONOMY.replacementTicks,
      );
    if (f.retreat)
      check(
        f.retreat.phase === "charging"
          ? natural(f.retreat.remaining) &&
              f.retreat.remaining > 0 &&
              f.retreat.remaining <= P.retreatChargeTicks
          : f.retreat.phase === "hyperspace" && system(f.retreat.target),
      );
    if (f.tactic)
      check(["salvo", "shield"].includes(f.tactic.kind) && natural(f.tactic.until) && natural(f.tactic.ready));
    const o = f.order;
    if (o.kind === "idle") return;
    check(route(o.waypoints));
    if (o.kind === "sail") check(inBounds(o.point));
    else {
      check(
        o.kind === "move" &&
          system(o.target) &&
          modes.includes(o.mode) &&
          Array.isArray(o.legs) &&
          o.legs.length > 0 &&
          o.legs.length <= w.systems.length,
      );
      for (const leg of o.legs) {
        check(
          (leg.from === null || system(leg.from)) &&
            system(leg.to) &&
            modes.includes(leg.via) &&
            typeof leg.started === "boolean",
        );
        if (leg.via === "lane")
          check(
            leg.from !== null &&
              findLane(w, leg.from, leg.to) &&
              (leg.approaching === undefined || typeof leg.approaching === "boolean"),
          );
        if (leg.via === "jump")
          check(
            leg.charge !== undefined &&
              natural(leg.charge) &&
              leg.charge <= P.jumpChargeTicks &&
              leg.totalCharge !== undefined &&
              natural(leg.totalCharge) &&
              leg.totalCharge > 0 &&
              leg.totalCharge <= P.jumpChargeTicks,
          );
      }
      check(o.legs[o.legs.length - 1]!.to === o.target);
    }
  };
  check(Array.isArray(w.fleets) && w.fleets.length === base.fleets.length);
  w.fleets.forEach(validFleet);
  if (legacy) deployLegacyBattle(w);
  check(
    side(save.selected) &&
      !w.fleets[save.selected]!.destroyed &&
      Array.isArray(save.delegated) &&
      save.delegated.length <= 2 &&
      save.delegated.every(side) &&
      typeof save.governor === "boolean",
  );
  check(
    save.target === null || (typeof save.target === "number" ? system(save.target) : inBounds(save.target)),
  );
  check(modes.includes(save.mode) && route(save.waypoints));
  if (save.tab !== undefined) check(["fleet", "civil", "tech"].includes(save.tab));
  if (save.colony !== undefined) check(system(save.colony));
  check(
    Array.isArray(save.log) &&
      save.log.length <= 100 &&
      save.log.every(
        (e) =>
          natural(e.tick) && typeof e.text === "string" && ["info", "good", "gold", "danger"].includes(e.tone),
      ),
  );
  check(
    Array.isArray(save.pending) &&
      save.pending.length <= 4 &&
      save.pending.every(
        (command) =>
          side(command.fleetId) &&
          (command.type !== "moveFleet" || (system(command.target) && modes.includes(command.mode))) &&
          (command.type !== "tactic" || command.tactic === "shield" || command.tactic === "salvo") &&
          (!("waypoints" in command) || route(command.waypoints)) &&
          commandRejectReason(w, { faction: 0, command }) === null,
      ),
  );
  for (const id of [0, 1] as const) {
    const pending = save.pending.filter((o) => o.fleetId === id);
    const tactics = pending.filter((o) => o.type === "tactic");
    check(
      tactics.length <= 1 &&
        pending.length - tactics.length <= 1 &&
        (!pending.length || !save.delegated.includes(id)),
    );
    check(!(tactics[0]?.tactic === "salvo" && pending.some((o) => o.type === "retreat")));
  }
  check(
    Array.isArray(save.builds) &&
      save.builds.length <= w.systems.length &&
      new Set(save.builds.map((o) => o.systemId)).size === save.builds.length &&
      save.builds.every(
        (o) =>
          o.faction === 0 && system(o.systemId) && typeof o.facility === "string" && !buildBlockedReason(w, o),
      ) &&
      save.builds.reduce((sum, o) => sum + ECONOMY.costs[o.facility], 0) <= c.accounts[0]!.credits,
  );
  if (save.research) check(save.research.faction === 0 && !researchBlockedReason(w, save.research));
  save.version = 2;
  return save;
}
