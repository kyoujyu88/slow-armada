import { RESEARCH, techLevel } from "./research.js";
import { PLACEHOLDER } from "./placeholders.js";
import type {
  FactionId,
  Fleet,
  Hazard,
  HazardKind,
  Hyperlane,
  Leg,
  StarSystem,
  SystemId,
  TravelMode,
  Vec2,
  WorldState,
} from "./types.js";

/**
 * 状態を読むだけの判定をまとめた場所。画面・AI・MCP の口からも使う。
 * どれも状態を書き換えない。
 */

export function distSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.sqrt(distSq(a, b));
}

export function isInside(point: Vec2, hazard: Hazard): boolean {
  return distSq(point, hazard.center) <= hazard.radius * hazard.radius;
}

export function isInsideKind(state: WorldState, point: Vec2, kind: HazardKind): boolean {
  return state.hazards.some((h) => h.kind === kind && isInside(point, h));
}

/** 線分 p-q が円と重なるか。 */
export function segmentTouchesCircle(p: Vec2, q: Vec2, center: Vec2, radius: number): boolean {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = ((center.x - p.x) * dx + (center.y - p.y) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const closest = { x: p.x + dx * t, y: p.y + dy * t };
  return distSq(closest, center) <= radius * radius;
}

/** この刻みでレーンが宙域嵐で止まっているか。 */
export function isLaneClosed(state: WorldState, lane: Hyperlane, tick = state.tick): boolean {
  const a = state.systems[lane.a];
  const b = state.systems[lane.b];
  if (!a || !b) return true;
  for (const h of state.hazards) {
    if (h.kind !== "storm") continue;
    if (!segmentTouchesCircle(a.position, b.position, h.center, h.radius)) continue;
    const t = (tick + h.phase) % PLACEHOLDER.stormPeriodTicks;
    if (t < PLACEHOLDER.stormClosedTicks) return true;
  }
  return false;
}

export function findLane(state: WorldState, a: SystemId, b: SystemId): Hyperlane | null {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return state.hyperlanes.find((l) => l.a === lo && l.b === hi) ?? null;
}

export function neighbors(state: WorldState, id: SystemId): SystemId[] {
  const out: SystemId[] = [];
  for (const l of state.hyperlanes) {
    if (l.a === id) out.push(l.b);
    else if (l.b === id) out.push(l.a);
  }
  return out.sort((p, q) => p - q);
}

/**
 * レーンをたどる一番短い道（星系の並び、start は含まない）。たどれないときは null。
 * 嵐で止まっているレーンも道には入れる（着いたときに開くまで待つ）。
 */
export function lanePath(
  state: WorldState,
  start: SystemId,
  goal: SystemId,
  owner?: FactionId,
): SystemId[] | null {
  if (start === goal) return [];
  const n = state.systems.length;
  const best = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  best[start] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) {
      if (done[i] || best[i] === Infinity) continue;
      if (u === -1 || best[i]! < best[u]!) u = i;
    }
    if (u === -1) return null;
    if (u === goal) break;
    done[u] = true;
    const su = state.systems[u]!;
    for (const v of neighbors(state, u)) {
      const sv = state.systems[v]!;
      if (owner !== undefined && v !== goal && needsJump(state, owner, v)) continue;
      const d = best[u]! + dist(su.position, sv.position);
      if (d < best[v]!) {
        best[v] = d;
        prev[v] = u;
      }
    }
  }
  const path: SystemId[] = [];
  for (let v = goal; v !== start; v = prev[v]!) path.push(v);
  return path.reverse();
}

/** 位置から一番近い星系（同じ距離なら id の小さい方）。 */
export function nearestSystem(state: WorldState, point: Vec2): StarSystem | null {
  let best: StarSystem | null = null;
  let bestD = Infinity;
  for (const s of state.systems) {
    const d = distSq(point, s.position);
    if (d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

/** 艦隊がいまの場所から target へ向かう区間の並びを作る。 */
export function planLegs(state: WorldState, fleet: Fleet, target: SystemId, mode: TravelMode): Leg[] | null {
  if (mode === "jump") {
    if (jumpBlockedReason(state, fleet, target)) return null;
    const charge =
      techLevel(state, fleet.owner, "drive") >= 2 ? RESEARCH.jumpCharge : PLACEHOLDER.jumpChargeTicks;
    return [{ from: fleet.atSystem, to: target, via: "jump", started: false, charge, totalCharge: charge }];
  }
  if (mode === "normal") return [{ from: fleet.atSystem, to: target, via: "normal", started: true }];
  const legs: Leg[] = [];
  let start = fleet.atSystem;
  if (start === null) {
    // 宇宙空間にいるときは、まず通常航行で一番近い星系へ行ってからレーンに乗る
    const near = state.systems
      .filter((s) => !needsJump(state, fleet.owner, s.id))
      .sort(
        (a, b) => distSq(a.position, fleet.position) - distSq(b.position, fleet.position) || a.id - b.id,
      )[0];
    if (!near) return null;
    start = near.id;
    legs.push({ from: null, to: start, via: "normal", started: true });
  }
  const path = lanePath(state, start, target, fleet.owner);
  if (!path) return null;
  let from = start;
  for (const to of path) {
    legs.push({ from, to, via: "lane", started: false, ...(state.campaign ? { approaching: true } : {}) });
    from = to;
  }
  return legs;
}

/** レーンの出口の位置（星系 to の直前）。 */
export function gatePosition(state: WorldState, from: SystemId, to: SystemId): Vec2 {
  const a = state.systems[from]!.position;
  const b = state.systems[to]!.position;
  const d = dist(a, b);
  if (d <= PLACEHOLDER.gateDistance) return { x: a.x, y: a.y };
  const k = PLACEHOLDER.gateDistance / d;
  return { x: b.x - (b.x - a.x) * k, y: b.y - (b.y - a.y) * k };
}

/** レーンの上を進んでいる最中か（この間は撃ち合わない）。 */
export function isOnLane(fleet: Fleet): boolean {
  if (fleet.order.kind !== "move") return false;
  const leg = fleet.order.legs[0];
  return !!leg && leg.via === "lane" && leg.started;
}

/**
 * 撃ち合いに加われる・撃たれうる状態か。
 * 沈んでいる、超空間を移動中、レーンの上を進んでいる艦隊は加わらない（戦闘は通常航行中だけ）。
 */
export function isExposed(fleet: Fleet): boolean {
  if (fleet.destroyed) return false;
  if (fleet.retreat?.phase === "hyperspace") return false;
  return !isOnLane(fleet) && !jumping(fleet);
}

/** faction から fleet が見えるか（暗黒空間の中は近くまで来ないと見えない）。 */
export function isVisibleTo(state: WorldState, fleet: Fleet, faction: FactionId): boolean {
  if (fleet.destroyed) return false;
  if (fleet.owner === faction) return true;
  if (fleet.retreat?.phase === "hyperspace") return false;
  if (jumping(fleet)) return false;
  const targetDark = isInsideKind(state, fleet.position, "dark");
  const rangeSq = PLACEHOLDER.darkVisionRange * PLACEHOLDER.darkVisionRange;
  for (const own of state.fleets) {
    if (own.owner !== faction || own.destroyed) continue;
    if (own.retreat?.phase === "hyperspace" || jumping(own)) continue;
    const ownDark = isInsideKind(state, own.position, "dark");
    if (!targetDark && !ownDark) return true;
    if (distSq(own.position, fleet.position) <= rangeSq) return true;
  }
  return false;
}

/** 勢力の持っている星系。 */
export function ownedSystems(state: WorldState, faction: FactionId): StarSystem[] {
  return state.systems.filter((s) => s.owner === faction);
}

/**
 * 撤退先（一番近い自分の勢力の星系）。暗礁宙域の中の星系には超空間航行で出られないので選ばない。
 * 候補がないときは null（撤退できず、全滅するまで戦う）。
 */
export function retreatTarget(state: WorldState, fleet: Fleet): StarSystem | null {
  let best: StarSystem | null = null;
  let bestD = Infinity;
  for (const s of ownedSystems(state, fleet.owner)) {
    if (isInsideKind(state, s.position, "reef")) continue;
    const d = distSq(fleet.position, s.position);
    if (d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return best;
}

/** 撤退の命令を受け付けられるか。受け付けられないときは理由を返す。 */
export function retreatBlockedReason(state: WorldState, fleet: Fleet): string | null {
  if (fleet.destroyed) return "destroyed";
  if (fleet.retreat) return "alreadyRetreating";
  if (fleet.disabled) return "jammed";
  if (!fleet.inCombat) return "notInCombat";
  if (isInsideKind(state, fleet.position, "dark")) return "darkSpace";
  if (!retreatTarget(state, fleet)) return "noRetreatTarget";
  return null;
}

/** 表示や AI 向けの艦隊の状態。 */
export type FleetStatus = "idle" | "moving" | "combat" | "charging" | "hyperspace" | "destroyed";

export function fleetStatus(fleet: Fleet): FleetStatus {
  if (fleet.destroyed) return "destroyed";
  if (fleet.retreat?.phase === "hyperspace") return "hyperspace";
  if (fleet.retreat?.phase === "charging") return "charging";
  if (fleet.inCombat) return "combat";
  if (fleet.order.kind !== "idle") return "moving";
  return "idle";
}

/** 暗礁・暗黒の星系は自力跳躍の制約があるため通常航行でも入域可能。 */
export function needsJump(state: WorldState, owner: FactionId, target: SystemId) {
  const s = state.systems[target];
  return (
    !!state.campaign &&
    !!s &&
    s.owner !== null &&
    s.owner !== owner &&
    !isInsideKind(state, s.position, "reef") &&
    !isInsideKind(state, s.position, "dark")
  );
}

export function jumping(f: Fleet) {
  const leg = f.order.kind === "move" && f.order.legs[0];
  return !!leg && leg.via === "jump" && leg.started;
}

export function jumpBlockedReason(state: WorldState, f: Fleet, target: SystemId) {
  const s = state.systems[target];
  if (!s) return "unknownSystem";
  if (isInsideKind(state, f.position, "dark")) return "darkSpace";
  if (isInsideKind(state, s.position, "reef")) return "reefExit";
  return null;
}

export function hostileJammer(state: WorldState, owner: FactionId, target: SystemId) {
  const s = state.systems[target];
  return (
    !!s && s.owner !== null && s.owner !== owner && state.campaign?.colonies[target]?.facility === "jammer"
  );
}
