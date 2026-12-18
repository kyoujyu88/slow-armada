import type { SimEvent } from "./step.js";
import type { ResearchField, ResearchOrder, WorldState } from "./types.js";

/** 仮の研究段階。技術点は消費せず、勝利点と研究進捗の両方に使う。 */
export const RESEARCH = {
  thresholds: [12, 36],
  fields: ["drive", "defense", "commerce"],
  normalSpeed: 1.25,
  jumpCharge: 50,
  armorDamage: 0.9,
  retreatCharge: 70,
  routeCredits: 4,
  routePoints: 1,
  developedPoints: 1,
} as const;

export function levelFor(points: number) {
  const [first, second] = RESEARCH.thresholds;
  return points >= second ? 2 : points >= first ? 1 : 0;
}
export function techLevel(w: WorldState, faction: number, field: ResearchField) {
  const a = w.campaign?.accounts[faction];
  return a?.field === field ? levelFor(a.points.research) : 0;
}

export type ResearchEvent =
  | { type: "researchChanged"; tick: number; faction: number; field: ResearchField }
  | { type: "researchRejected"; tick: number; faction: number; reason: string }
  | { type: "researchAdvanced"; tick: number; faction: number; field: ResearchField; level: number };

export function researchBlockedReason(w: WorldState, order: ResearchOrder) {
  const a = w.campaign?.accounts[order.faction];
  if (!a || !RESEARCH.fields.includes(order.field)) return "unknownField";
  if (a.field && levelFor(a.points.research)) return "committed";
  return null;
}

export function setResearch(w: WorldState, orders: readonly ResearchOrder[], events: SimEvent[]) {
  const seen = new Set<number>();
  const sorted = [...orders].sort(
    (a, b) => a.faction - b.faction || RESEARCH.fields.indexOf(a.field) - RESEARCH.fields.indexOf(b.field),
  );
  for (const order of sorted) {
    const { faction, field } = order;
    const reason = researchBlockedReason(w, order);
    if (reason || seen.has(faction)) {
      events.push({ type: "researchRejected", tick: w.tick, faction, reason: reason ?? "duplicate" });
      continue;
    }
    seen.add(faction);
    const a = w.campaign!.accounts[faction]!;
    a.field = field;
    events.push({ type: "researchChanged", tick: w.tick, faction, field });
    const level = levelFor(a.points.research);
    if (level) events.push({ type: "researchAdvanced", tick: w.tick, faction, field, level });
  }
}

/** 委任中も人間の選択は維持。点数戦では交易路を増やしやすい大きな星図で商業を選ぶ。 */
export function governorResearch(w: WorldState, faction: number): ResearchOrder[] {
  const c = w.campaign;
  if (!c || w.result || c.accounts[faction]?.field) return [];
  const field =
    c.victory === "annihilation"
      ? "defense"
      : faction === 1 && c.opponent === "strike"
        ? "drive"
        : (faction === 1 && c.opponent === "trade") || w.systems.length >= 10
          ? "commerce"
          : "drive";
  return [{ faction, field }];
}
