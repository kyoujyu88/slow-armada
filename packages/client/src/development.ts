import {
  ECONOMY,
  systemYield,
  income,
  distSq,
  isVisibleTo,
  neighbors,
  type BuildOrder,
  type Facility,
  type WorldState,
} from "@slow-armada/sim";

function plannedSite(w: WorldState, orders: readonly BuildOrder[], id: number) {
  const site = w.campaign!.colonies[id]!;
  return orders.find((o) => o.systemId === id)?.facility ?? site.project?.facility ?? site.facility;
}

/** 現在の領地と封鎖が続き、工事と予約がすべて完了した場合の収支を比較する。 */
export function developmentForecast(
  w: WorldState,
  orders: readonly BuildOrder[],
  systemId: number,
  facility: Facility,
) {
  const c = w.campaign!;
  const colonies = c.colonies.map((site, id) => ({ ...site, facility: plannedSite(w, orders, id) }));
  const projected = { ...w, campaign: { ...c, colonies } };
  const before = income(projected, 0);
  colonies[systemId]!.facility = facility;
  const after = income(projected, 0);
  return {
    credits: after.credits - before.credits,
    economy: after.points.economy - before.points.economy,
    research: after.points.research - before.points.research,
    trade: after.points.trade - before.points.trade,
    routes: after.routes.length - before.routes.length,
    blocked: after.blocked.length - before.blocked.length,
  };
}

export function tradeDescription(w: WorldState, orders: readonly BuildOrder[], id: number) {
  const site = w.campaign!.colonies[id]!;
  if (
    site.facility === "trade" ||
    site.project ||
    w.systems[id]!.owner !== 0 ||
    w.systems[id]!.capture ||
    orders.some((o) => o.systemId === id)
  ) {
    const y = systemYield(w.systems[id]!);
    return "1路ごとに資金 +" + y.routeCredits + " ・ 交易 +" + y.routePoints;
  }
  const estimate = developmentForecast(w, orders, id, "trade");
  if (estimate.routes) return "新規 " + estimate.routes + " 路 ・ 交易 +" + estimate.trade;
  if (estimate.trade > 0) return "既存の航路を強化 ・ 交易 +" + estimate.trade;
  if (estimate.blocked) return "敵の封鎖中は交易できません";
  const linked = neighbors(w, id).filter((i) => w.systems[i]!.owner === 0);
  if (!linked.length) return "隣接する星系を確保すると開通";
  const occupied = linked.every((i) => plannedSite(w, orders, i) === "trade");
  return occupied ? "隣の港と重複 ・ 新規 0 路" : "宙域嵐・占領の解消待ち";
}

type Advice =
  | { kind: "trade" | "lab"; system: number }
  | { kind: "research" }
  | { kind: "expand"; fleet: number; system: number };

/** 最初の占領後は、手動で試せることだけを1件ずつ案内する。 */
interface GuideContext {
  orders: readonly BuildOrder[];
  funds: number;
  hasField: boolean;
  governor: boolean;
  freeFleets: number[];
  claimed: number[];
}
export function nextAdvice(
  w: WorldState,
  { orders, funds, hasField, governor, freeFleets, claimed }: GuideContext,
): Advice | null {
  const c = w.campaign!;
  const stars = w.systems.filter((s) => s.owner === 0);
  if (
    w.result ||
    c.victory !== "score" ||
    w.tick >= 1200 ||
    stars.length < 2 ||
    stars.some((s) => s.capture) ||
    w.fleets.some((f) => f.owner === 0 && (f.inCombat || f.retreat || f.destroyed))
  )
    return null;
  const sites = stars.map((s) => ({ id: s.id, building: plannedSite(w, orders, s.id) }));
  if (!governor) {
    const lab = sites.some((s) => s.building === "lab");
    if (!hasField && (lab || c.accounts[0]!.points.research)) return { kind: "research" };
    const empty = sites.filter((s) => !s.building);
    if (funds >= ECONOMY.costs.trade && !sites.some((s) => s.building === "trade")) {
      const ports = empty
        .map((s) => ({ id: s.id, ...developmentForecast(w, orders, s.id, "trade") }))
        .filter((s) => s.routes > 0)
        .sort(
          (a, b) =>
            b.trade - a.trade ||
            b.routes - a.routes ||
            neighbors(w, b.id).length - neighbors(w, a.id).length ||
            a.id - b.id,
        );
      if (ports.length) return { kind: "trade", system: ports[0]!.id };
    }
    if (!lab && empty.length && funds >= ECONOMY.costs.lab) {
      empty.sort(
        (a, b) =>
          systemYield(w.systems[b.id]!).research - systemYield(w.systems[a.id]!).research || a.id - b.id,
      );
      return { kind: "lab", system: empty[0]!.id };
    }
  }
  if (stars.length < 5) {
    for (const id of freeFleets) {
      const f = w.fleets[id]!;
      if (f.atSystem === null || f.order.kind !== "idle" || f.disabled || w.systems[f.atSystem]!.owner !== 0)
        continue;
      const targets = neighbors(w, f.atSystem).filter((i) => {
        const s = w.systems[i]!;
        return (
          s.owner === null &&
          !s.capture &&
          !claimed.includes(i) &&
          !w.fleets.some((o) => o.owner !== 0 && o.atSystem === i && isVisibleTo(w, o, 0))
        );
      });
      // 片方の艦隊しか行けない星系を優先し、もう一方にも近い進出先を残す。
      const home = w.systems[w.factions[0]!.home]!.position;
      const shared = (target: number) =>
        Number(
          freeFleets.some((other) => {
            const at = w.fleets[other]!.atSystem;
            return other !== id && at !== null && neighbors(w, at).includes(target);
          }),
        );
      const first = targets.sort(
        (a, b) =>
          shared(a) - shared(b) ||
          distSq(w.systems[a]!.position, home) - distSq(w.systems[b]!.position, home) ||
          a - b,
      )[0];
      if (first !== undefined) return { kind: "expand", fleet: id, system: first };
    }
  }
  return null;
}
