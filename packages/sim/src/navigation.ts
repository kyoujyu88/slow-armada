import { RESEARCH, techLevel } from "./research.js";
import type { SimEvent } from "./step.js";
import { PLACEHOLDER as P } from "./placeholders.js";
import {
  dist,
  findLane,
  gatePosition,
  hostileJammer,
  isInsideKind,
  isLaneClosed,
  isOnLane,
  jumpBlockedReason,
  jumping,
  needsJump,
  planLegs,
} from "./rules.js";
import type { Command, Fleet, FleetOrder, Vec2, WorldState } from "./types.js";

export const MAX_WAYPOINTS = 6;
export function inBounds(p: Vec2) {
  return (
    !!p &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    Math.max(Math.abs(p.x), Math.abs(p.y)) <= P.universeSize / 2
  );
}
export type Destination = Extract<Command, { type: "moveFleet" | "sail" }>;
export type NavigationEvent =
  | {
      type: "fleetArrived" | "gateReached" | "jammed" | "jumpStarted";
      tick: number;
      fleetId: number;
      systemId: number;
    }
  | { type: "pointReached"; tick: number; fleetId: number };

export function navigationBlocked(w: WorldState, f: Fleet, cmd: Destination) {
  if (f.destroyed) return "destroyed";
  if (f.retreat) return "retreating";
  if (f.disabled) return "jammed";
  if (f.inCombat) return "inCombat";
  if (jumping(f)) return "inJump";
  if (isOnLane(f)) return "inLane";
  if (cmd.waypoints?.length) {
    if (cmd.type === "moveFleet" && cmd.mode !== "normal") return "pointOnly";
    if (cmd.waypoints.length > MAX_WAYPOINTS) return "tooManyPoints";
    if (!cmd.waypoints.every(inBounds)) return "outOfBounds";
  }
  if (cmd.type === "sail") return inBounds(cmd.point) ? null : "outOfBounds";
  if (!w.systems[cmd.target]) return "unknownSystem";
  if (cmd.mode === "jump") return jumpBlockedReason(w, f, cmd.target);
  if (cmd.mode !== "normal" && cmd.mode !== "lane") return "noRoute";
  return planLegs(w, f, cmd.target, cmd.mode) ? null : "noRoute";
}

export function makeOrder(w: WorldState, f: Fleet, cmd: Destination): FleetOrder {
  const route = cmd.waypoints?.length ? { waypoints: cmd.waypoints.map((p) => ({ ...p })) } : {};
  if (cmd.type === "sail") return { kind: "sail", point: { ...cmd.point }, ...route };
  const legs = planLegs(w, f, cmd.target, cmd.mode);
  return legs?.length ? { kind: "move", mode: cmd.mode, target: cmd.target, legs, ...route } : { kind: "idle" };
}

export function advance(point: Vec2, goal: Vec2, speed: number) {
  const d = dist(point, goal);
  if (d <= speed) return { pos: { ...goal }, reached: true };
  return {
    pos: { x: point.x + ((goal.x - point.x) / d) * speed, y: point.y + ((goal.y - point.y) / d) * speed },
    reached: false,
  };
}

function normalSpeedAt(w: WorldState, fleet: Fleet) {
  const factor = techLevel(w, fleet.owner, "drive") > 0 ? RESEARCH.normalSpeed : 1;
  const order = fleet.order;
  const guided = order.kind === "move" && order.mode === "lane" && order.legs[0]?.from != null;
  const base = guided ? P.gateSpeedPerTick : P.normalSpeedPerTick;
  return base * factor * (isInsideKind(w, fleet.position, "reef") ? P.reefSpeedFactor : 1);
}

function arrive(f: Fleet, id: number, tick: number, events: SimEvent[]) {
  if (f.order.kind !== "move") return;
  f.atSystem = id;
  f.order.legs.shift();
  if (!f.order.legs.length) {
    f.order = { kind: "idle" };
    events.push({ type: "fleetArrived", tick, fleetId: f.id, systemId: id });
  }
}

/** 敵星系は入口で停止。暗黒空間に入口が埋まる場合だけ通常航行での侵入を許す。 */
function approach(w: WorldState, f: Fleet, id: number): Vec2 | null {
  if (!needsJump(w, f.owner, id)) return null;
  const target = w.systems[id]!.position;
  const d = dist(target, f.position);
  const p = d <= P.gateDistance ? f.position : advance(target, f.position, P.gateDistance).pos;
  return isInsideKind(w, p, "dark") ? null : p;
}

/** 実行とプレビューに共通の移動。変更するのは受け取った艦隊とイベント配列のみ。 */
export function navigate(w: WorldState, f: Fleet, tick: number, events: SimEvent[]) {
  if (f.order.kind === "idle") return;
  const next = f.order.waypoints?.[0];
  if (next) {
    f.atSystem = null;
    const r = advance(f.position, next, normalSpeedAt(w, f));
    f.position = r.pos;
    if (r.reached) f.order.waypoints!.shift();
    return;
  }
  if (f.order.kind === "sail") {
    f.atSystem = null;
    const r = advance(f.position, f.order.point, normalSpeedAt(w, f));
    f.position = r.pos;
    if (r.reached) {
      f.order = { kind: "idle" };
      events.push({ type: "pointReached", tick, fleetId: f.id });
    }
    return;
  }
  const leg = f.order.legs[0]!;
  const id = leg.to;
  const target = w.systems[id]!.position;
  if (leg.via === "jump") {
    if (!leg.started) {
      leg.charge = (leg.charge ?? P.jumpChargeTicks) - 1;
      if (leg.charge > 0) return;
      leg.started = true;
      f.atSystem = null;
      events.push({ type: "jumpStarted", tick, fleetId: f.id, systemId: id });
      return;
    }
    const r = advance(f.position, target, P.jumpSpeedPerTick);
    f.position = r.pos;
    if (!r.reached) return;
    arrive(f, id, tick, events);
    if (hostileJammer(w, f.owner, id)) {
      f.disabled = P.jamTicks;
      events.push({ type: "jammed", tick, fleetId: f.id, systemId: id });
    }
    return;
  }
  if (leg.via === "lane") {
    if (leg.approaching && leg.from !== null) {
      const start = gatePosition(w, id, leg.from);
      const r = advance(f.position, start, normalSpeedAt(w, f));
      f.atSystem = null;
      f.position = r.pos;
      if (r.reached) leg.approaching = false;
      return;
    }
    if (!leg.started) {
      const lane = leg.from === null ? null : findLane(w, leg.from, id);
      if (!lane) {
        f.order = { kind: "idle" };
        return;
      }
      if (isLaneClosed(w, lane, tick)) return;
      leg.started = true;
    }
    f.atSystem = null;
    const gate = gatePosition(w, leg.from!, id);
    const r = advance(f.position, gate, P.laneSpeedPerTick);
    f.position = r.pos;
    if (!r.reached) return;
    leg.via = "normal";
    if (!approach(w, f, id)) return;
  } else {
    f.atSystem = null;
    const gate = approach(w, f, id);
    const r = advance(f.position, gate ?? target, normalSpeedAt(w, f));
    f.position = r.pos;
    if (!r.reached) return;
    if (!gate) {
      arrive(f, id, tick, events);
      return;
    }
  }
  f.order = { kind: "idle" };
  events.push({ type: "gateReached", tick, fleetId: f.id, systemId: id });
}

export interface Forecast {
  ticks: number;
  wait: number;
  reef: boolean;
  dark: boolean;
  jammed: boolean;
  gate: number | null;
  points: Vec2[];
}

/** 所有者や敵部隊の将来の行動までは予測しない。嵐の周期、暗礁、充填は正確に積算する。 */
export function forecast(w: WorldState, f: Fleet, cmd?: Destination): Forecast | null {
  if (cmd && navigationBlocked(w, f, cmd)) return null;
  const order = cmd ? makeOrder(w, f, cmd) : f.order;
  if (order.kind === "idle") return null;
  const ghost: Fleet = {
    ...f,
    order:
      order.kind === "move"
        ? { ...order, legs: order.legs.map((l) => ({ ...l })), waypoints: order.waypoints?.slice() ?? [] }
        : { ...order, waypoints: order.waypoints?.slice() ?? [] },
  };
  const result: Forecast = {
    ticks: 0,
    wait: 0,
    reef: false,
    dark: false,
    jammed: false,
    gate: null,
    points: [f.position],
  };
  const events: SimEvent[] = [];
  while (ghost.order.kind !== "idle") {
    if (result.ticks > 18000) return null;
    const before = ghost.position;
    const waypoint = ghost.order.waypoints?.[0];
    const leg = ghost.order.kind === "move" ? ghost.order.legs[0] : null;
    const via = leg?.via;
    const approaching = leg?.approaching;
    const normal = !leg || via === "normal" || approaching;
    if (normal && isInsideKind(w, before, "reef")) result.reef = true;
    if (normal && isInsideKind(w, before, "dark")) result.dark = true;
    navigate(w, ghost, w.tick + result.ticks, events);
    result.ticks++;
    if (approaching && !leg?.approaching) result.points.push(ghost.position);
    if (via === "lane" && !approaching && !leg?.started) result.wait++;
    if (waypoint && ghost.order.waypoints?.[0] !== waypoint) result.points.push(ghost.position);
    if (!waypoint && leg && (leg.via !== via || ghost.atSystem === leg.to)) result.points.push(ghost.position);
  }
  if (result.points[result.points.length - 1] !== ghost.position) result.points.push(ghost.position);
  for (const event of events) {
    if (event.type === "gateReached") result.gate = event.systemId;
    if (event.type === "jammed") result.jammed = true;
  }
  return result;
}
