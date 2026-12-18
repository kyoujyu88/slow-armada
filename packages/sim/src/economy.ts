import { roundHp, shipTotals } from "./battle.js";
import { systemYield } from "./astronomy.js";
import { RESEARCH, levelFor, techLevel } from "./research.js";
import type { SimEvent } from "./step.js";
import { PLACEHOLDER as P } from "./placeholders.js";
import { isLaneClosed, neighbors, isExposed, segmentTouchesCircle } from "./rules.js";
import type {
  BuildOrder,
  Campaign,
  Facility,
  Fleet,
  Hyperlane,
  Points,
  UniverseConfig,
  Vec2,
  WorldState,
} from "./types.js";

/** 試遊用の収支。10秒単位の整数決算でセーブ前後の端数をなくす。 */
export const ECONOMY = {
  interval: 100,
  construction: 120,
  start: 80,
  goal: 300,
  repair: 150,
  replacementTicks: 100,
  blockadeRadius: 32,
  costs: { industry: 35, trade: 40, lab: 60, dock: 55, jammer: 30 },
} as const;

export function createCampaign(config: UniverseConfig): Campaign {
  return {
    opponent: config.opponent ?? "balanced",
    victory: config.victory ?? "annihilation",
    goal: config.goal ?? ECONOMY.goal,
    capacity: config.shipsPerFleet,
    accounts: Array.from({ length: config.factionCount }, () => ({
      credits: ECONOMY.start,
      points: { economy: 0, trade: 0, research: 0 },
    })),
    colonies: Array.from({ length: config.systemCount }, () => ({ facility: null, project: null })),
  };
}

export function totalPoints(p: Points): number {
  return p.economy + p.trade + p.research;
}

export function buildBlockedReason(w: WorldState, order: BuildOrder): string | null {
  const { faction, systemId, facility } = order;
  const site = w.campaign?.colonies[systemId];
  const account = w.campaign?.accounts[faction];
  if (!site || !account || w.systems[systemId]?.owner !== faction) return "notOwned";
  if (!Object.hasOwn(ECONOMY.costs, facility)) return "unknownFacility";
  if (w.systems[systemId]!.capture) return "contested";
  if (site.project) return "building";
  if (site.facility === facility) return "built";
  if (account.credits < ECONOMY.costs[facility]) return "credits";
  return null;
}

export type CivilEvent =
  | { type: "buildRejected"; tick: number; order: BuildOrder; reason: string }
  | { type: "buildStarted" | "built"; tick: number; order: BuildOrder }
  | { type: "repaired"; tick: number; fleetId: number; hp: number }
  | { type: "reinforced"; tick: number; fleetId: number; slot: number };

export function startConstruction(w: WorldState, orders: readonly BuildOrder[], events: SimEvent[]) {
  const sorted = [...orders].sort(
    (a, b) =>
      a.faction - b.faction ||
      a.systemId - b.systemId ||
      (a.facility < b.facility ? -1 : a.facility > b.facility ? 1 : 0),
  );
  for (const order of sorted) {
    const reason = buildBlockedReason(w, order);
    if (reason) {
      events.push({ type: "buildRejected", tick: w.tick, order, reason });
      continue;
    }
    w.campaign!.accounts[order.faction]!.credits -= ECONOMY.costs[order.facility];
    w.campaign!.colonies[order.systemId]!.project = {
      facility: order.facility,
      remaining: ECONOMY.construction,
    };
    events.push({ type: "buildStarted", tick: w.tick, order });
  }
}

export function withinTradeRoute(w: WorldState, l: Hyperlane, point: Vec2) {
  return segmentTouchesCircle(
    w.systems[l.a]!.position,
    w.systems[l.b]!.position,
    point,
    ECONOMY.blockadeRadius,
  );
}

/** 占領中の拠点は収入・修理・交易を停止する。両端に港があっても交易路は1本。 */
export function income(w: WorldState, faction: number) {
  const colonies = w.campaign?.colonies;
  const active = (id: number) => w.systems[id]?.owner === faction && !w.systems[id]?.capture;
  const points: Points = { economy: 0, trade: 0, research: 0 };
  const trade = techLevel(w, faction, "commerce");
  let credits = 0;
  const links = w.hyperlanes.filter(
    (l) =>
      active(l.a) &&
      active(l.b) &&
      !isLaneClosed(w, l) &&
      (colonies?.[l.a]?.facility === "trade" || colonies?.[l.b]?.facility === "trade"),
  );
  const blocked = links.filter((l) =>
    w.fleets.some(
      (f) =>
        f.owner !== faction && isExposed(f) && !f.disabled && !f.retreat && withinTradeRoute(w, l, f.position),
    ),
  );
  const routes = links.filter((l) => !blocked.includes(l));
  for (const s of w.systems) {
    if (!active(s.id)) continue;
    const facility = colonies?.[s.id]?.facility;
    credits += 5;
    points.economy += 1;
    if (facility === "industry") {
      const yieldHere = systemYield(s);
      credits += yieldHere.mineCredits;
      points.economy += yieldHere.minePoints;
    }
    if (facility && trade >= 2) points.economy += RESEARCH.developedPoints;
    if (facility === "lab") points.research += systemYield(s).research;
  }
  // 両端に港がある場合は生産力の高い方を使う。出発側と到着側を入れ替えても同額。
  for (const l of routes) {
    const portA = colonies?.[l.a]?.facility === "trade" ? systemYield(w.systems[l.a]!) : null;
    const portB = colonies?.[l.b]?.facility === "trade" ? systemYield(w.systems[l.b]!) : null;
    const port = portA && (!portB || portA.habitable >= portB.habitable) ? portA : portB!;
    points.trade += port.routePoints + (trade ? RESEARCH.routePoints : 0);
    credits += port.routeCredits + (trade ? RESEARCH.routeCredits : 0);
  }
  return { points, credits, routes, blocked };
}

/** 造船所のドックでは修理班と建造班が同時に作業する。修理は大破した艦から。 */
export function atDock(w: WorldState, f: Fleet) {
  const id = f.atSystem;
  return (
    !f.destroyed &&
    id !== null &&
    w.systems[id]!.owner === f.owner &&
    w.campaign?.colonies[id]?.facility === "dock" &&
    f.order.kind === "idle" &&
    !f.retreat
  );
}

export function dockStatus(w: WorldState, f: Fleet) {
  const docked = atDock(w, f);
  const servicing = docked && !w.systems[f.atSystem!]!.capture && !f.inCombat && !f.disabled;
  const damage = roundHp(f.ships * P.shipHp - f.hp);
  const missing = f.destroyed ? 0 : f.units.length - f.ships;
  const progress = docked ? (f.refit?.ticks ?? 0) : 0;
  const repairTicks = Math.ceil((damage * ECONOMY.interval) / ECONOMY.repair);
  const buildTicks = Math.max(0, missing * ECONOMY.replacementTicks - progress);
  return {
    docked,
    servicing,
    damage,
    missing,
    progress,
    repairTicks,
    buildTicks,
    total: Math.max(repairTicks, buildTicks),
  };
}

function advanceDock(w: WorldState, f: Fleet, events: SimEvent[]) {
  if (!atDock(w, f)) {
    if (f.refit) delete f.refit;
    return;
  }
  const systemId = f.atSystem!;
  if (f.refit && f.refit.systemId !== systemId) delete f.refit;
  if (f.inCombat || f.disabled || w.systems[systemId]!.capture) return;
  if (f.hp === f.units.length * P.shipHp) return;
  const tick = w.tick;
  let remaining = ECONOMY.repair / ECONOMY.interval;
  const damaged = f.units.filter((o) => o.hp > 0 && o.hp < P.shipHp).sort((a, b) => a.hp - b.hp);
  for (const unit of damaged) {
    const delta = Math.min(P.shipHp - unit.hp, remaining);
    unit.hp = roundHp(unit.hp + delta);
    remaining = roundHp(remaining - delta);
    if (remaining <= 0) break;
  }
  if (damaged.length && damaged.every((o) => o.hp === P.shipHp)) {
    events.push({
      type: "repaired",
      tick,
      fleetId: f.id,
      hp: roundHp(ECONOMY.repair / ECONOMY.interval - remaining),
    });
  }
  if (f.ships < f.units.length) {
    const refit = (f.refit ??= { systemId, ticks: 0 });
    if (++refit.ticks >= ECONOMY.replacementTicks) {
      const slot = f.units.findIndex((o) => !o.hp);
      f.units[slot] = { hp: P.shipHp, motion: null };
      delete f.refit;
      events.push({ type: "reinforced", tick, fleetId: f.id, slot });
    }
  }
  Object.assign(f, shipTotals(f.units));
}

export function advanceEconomy(w: WorldState, events: SimEvent[]) {
  const c = w.campaign;
  if (!c) return;
  const pay = (w.tick + 1) % ECONOMY.interval === 0;
  for (const s of w.systems) {
    if (s.owner === null || s.capture) continue;
    const colony = c.colonies[s.id]!;
    const project = colony.project;
    if (project && --project.remaining <= 0) {
      colony.facility = project.facility;
      colony.project = null;
      events.push({
        type: "built",
        tick: w.tick,
        order: { faction: s.owner, systemId: s.id, facility: project.facility },
      });
    }
  }
  for (const f of w.fleets) {
    if (f.atSystem !== null || f.refit) advanceDock(w, f, events);
  }
  if (!pay) return;
  for (const [id, a] of c.accounts.entries()) {
    const change = income(w, id);
    a.credits += change.credits;
    a.points.economy += change.points.economy;
    a.points.trade += change.points.trade;
    const previous = levelFor(a.points.research);
    a.points.research += change.points.research;
    const level = levelFor(a.points.research);
    if (a.field && previous !== level)
      events.push({ type: "researchAdvanced", tick: w.tick, faction: id, field: a.field, level });
  }
}

/** 内政委任もプレイヤーと同じ資金・建造ルールを使う。手動で建てた施設は壊さない。 */
export function governorOrders(w: WorldState, faction: number): BuildOrder[] {
  if (!w.campaign || w.result || w.tick % 10 !== 0) return [];
  const owned = w.systems.filter((s) => s.owner === faction);
  const sites = w.campaign.colonies;
  const doctrine = faction === 1 ? w.campaign.opponent : "balanced";
  const commerce = doctrine === "trade" && w.campaign.victory === "score";

  const has = (facility: Facility) =>
    owned.some((s) => {
      const site = sites[s.id]!;
      return (site.project?.facility ?? site.facility) === facility;
    });
  // 複数の空き地があれば、採掘量と居住圏に応じて候補の優先度を変える。
  const mining = !has("industry");
  const potential = (s: (typeof owned)[number]) => {
    const y = systemYield(s);
    if (mining) return y.mineCredits;
    const links = neighbors(w, s.id);
    const connected = links.filter((id) => w.systems[id]!.owner === faction).length;
    return commerce || !has("trade") ? connected * y.routePoints + links.length : y.research;
  };
  const empty = owned.filter((s) => !s.capture && !sites[s.id]!.facility && !sites[s.id]!.project);
  empty.sort((a, b) => potential(b) - potential(a) || a.id - b.id);
  for (const s of empty) {
    const links = neighbors(w, s.id).filter((id) => w.systems[id]!.owner === faction).length;
    const facility: Facility = !has("industry")
      ? "industry"
      : commerce
        ? !has("trade") || (links >= 3 && !neighbors(w, s.id).some((id) => sites[id]!.facility === "trade"))
          ? "trade"
          : "lab"
        : doctrine === "strike"
          ? !has("lab")
            ? "lab"
            : !has("dock")
              ? "dock"
              : links >= 2 && !has("trade")
                ? "trade"
                : "jammer"
          : links >= 2 && !has("trade")
            ? "trade"
            : !has("dock") && (w.campaign.victory === "annihilation" || has("lab"))
              ? "dock"
              : !has("jammer") && owned.length >= 4
                ? "jammer"
                : "lab";
    const order = { faction, systemId: s.id, facility };
    if (!buildBlockedReason(w, order)) return [order];
  }
  return [];
}
