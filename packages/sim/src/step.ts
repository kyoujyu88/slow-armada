import { PLACEHOLDER } from "./placeholders.js";
import {
  dist,
  findLane,
  gatePosition,
  isExposed,
  isInsideKind,
  isLaneClosed,
  planLegs,
  retreatBlockedReason,
  retreatTarget,
} from "./rules.js";
import type { FactionId, Fleet, IssuedCommand, Vec2, WorldState } from "./types.js";

/** 1刻みのあいだに起きた出来事。AI を出来事のときだけ呼ぶ仕組みの入口にもなる。 */
export type SimEvent =
  | { type: "commandRejected"; tick: number; issued: IssuedCommand; reason: string }
  | { type: "fleetArrived"; tick: number; fleetId: number; systemId: number }
  | { type: "combatStarted"; tick: number; fleetId: number }
  | { type: "fleetDestroyed"; tick: number; fleetId: number }
  | { type: "retreatStarted"; tick: number; fleetId: number }
  | { type: "retreatJumped"; tick: number; fleetId: number; systemId: number }
  | { type: "retreatCancelled"; tick: number; fleetId: number }
  | { type: "retreatArrived"; tick: number; fleetId: number; systemId: number }
  | { type: "systemCaptured"; tick: number; systemId: number; faction: FactionId; from: FactionId | null }
  | { type: "factionDefeated"; tick: number; faction: FactionId }
  | { type: "matchEnded"; tick: number; winner: FactionId | null };

/**
 * 状態を1刻み進める（状態はその場で書き換える）。
 *
 * 1刻みの中の順番（仕様書「最初に作る範囲」、2026-12-13 仮決め）:
 * 命令を受け付ける → 移動する → 撃ち合う → 隻数が0の艦隊が沈む → 撤退が終わる
 * → 星系の占領が進む → 勝敗を決める。
 *
 * 決定性のための約束:
 * - 同じ状態と同じ命令の組なら、必ず同じ結果になる。
 * - 命令は届いた順ではなく、決まった順に並べ替えてから適用する。
 * - 撃ち合いの損害は全員分を先に数えてからまとめて当てる（艦隊を処理する順で結果が変わらない）。
 * - 乱数は state.rng だけ。Math.random・時刻・画面の情報は使わない。
 * - 小数の計算は四則演算と Math.sqrt・Math.ceil だけにする（三角関数などは環境で結果が揺れうる）。
 */
export function step(state: WorldState, commands: readonly IssuedCommand[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  const tick = state.tick;

  if (state.result) {
    state.tick = tick + 1;
    return events;
  }

  for (const issued of sortCommands(commands)) {
    const reason = applyCommand(state, issued, events);
    if (reason) events.push({ type: "commandRejected", tick, issued, reason });
  }

  moveFleets(state, events);
  resolveCombat(state, events);
  finishRetreats(state, events);
  advanceCaptures(state, events);
  decideResult(state, events);

  state.tick = tick + 1;
  return events;
}

// ---- 命令 ----

/**
 * 命令がいま受け付けられない理由（受け付けられるなら null）。状態は書き換えない。
 * 提督AIの口が、返事を核に渡す前に確かめるのにも使う。
 */
export function commandRejectReason(state: WorldState, issued: IssuedCommand): string | null {
  const command = issued.command;
  const fleet = state.fleets[command.fleetId];
  if (!fleet) return "unknownFleet";
  if (fleet.owner !== issued.faction) return "notOwner";
  if (fleet.destroyed) return "destroyed";
  switch (command.type) {
    case "moveFleet":
      if (fleet.retreat) return "retreating";
      if (!state.systems[command.target]) return "unknownSystem";
      if (!planLegs(state, fleet, command.target, command.mode)) return "noRoute";
      return null;
    case "hold":
      return fleet.retreat ? "retreating" : null;
    case "retreat":
      return retreatBlockedReason(state, fleet);
  }
}

function applyCommand(state: WorldState, issued: IssuedCommand, events: SimEvent[]): string | null {
  const reason = commandRejectReason(state, issued);
  if (reason) return reason;
  const command = issued.command;
  const fleet = state.fleets[command.fleetId]!;

  switch (command.type) {
    case "moveFleet": {
      const legs = planLegs(state, fleet, command.target, command.mode) ?? [];
      fleet.order =
        legs.length === 0
          ? { kind: "idle" }
          : { kind: "move", target: command.target, mode: command.mode, legs };
      return null;
    }
    case "hold": {
      const current = fleet.order.kind === "move" ? fleet.order.legs[0] : undefined;
      if (fleet.order.kind === "move" && current && current.via === "lane" && current.started) {
        // レーンの上では止まれない。出口から星系に着いたところで止める
        fleet.order.legs = [current];
        fleet.order.target = current.to;
        return null;
      }
      fleet.order = { kind: "idle" };
      return null;
    }
    case "retreat": {
      fleet.order = { kind: "idle" };
      fleet.retreat = { phase: "charging", remaining: PLACEHOLDER.retreatChargeTicks };
      events.push({ type: "retreatStarted", tick: state.tick, fleetId: fleet.id });
      return null;
    }
  }
}

const COMMAND_RANK = { moveFleet: 0, hold: 1, retreat: 2 } as const;

function sortCommands(commands: readonly IssuedCommand[]): IssuedCommand[] {
  return [...commands].sort(
    (p, q) =>
      p.faction - q.faction ||
      p.command.fleetId - q.command.fleetId ||
      COMMAND_RANK[p.command.type] - COMMAND_RANK[q.command.type] ||
      targetOf(p) - targetOf(q) ||
      modeOf(p) - modeOf(q),
  );
}

function targetOf(c: IssuedCommand): number {
  return c.command.type === "moveFleet" ? c.command.target : -1;
}

function modeOf(c: IssuedCommand): number {
  return c.command.type === "moveFleet" && c.command.mode === "lane" ? 1 : 0;
}

// ---- 移動 ----

/** point から goal へ speed だけ進んだ位置。届くときは goal そのものと true を返す。 */
function advance(point: Vec2, goal: Vec2, speed: number): { pos: Vec2; reached: boolean } {
  const d = dist(point, goal);
  if (d <= speed) return { pos: { x: goal.x, y: goal.y }, reached: true };
  return {
    pos: {
      x: point.x + ((goal.x - point.x) / d) * speed,
      y: point.y + ((goal.y - point.y) / d) * speed,
    },
    reached: false,
  };
}

function normalSpeedAt(state: WorldState, point: Vec2): number {
  const base = PLACEHOLDER.normalSpeedPerTick;
  return isInsideKind(state, point, "reef") ? base * PLACEHOLDER.reefSpeedFactor : base;
}

function moveFleets(state: WorldState, events: SimEvent[]): void {
  for (const fleet of state.fleets) {
    if (fleet.destroyed) continue;

    if (fleet.retreat?.phase === "hyperspace") {
      const target = state.systems[fleet.retreat.target]!;
      const r = advance(fleet.position, target.position, PLACEHOLDER.hyperspaceSpeedPerTick);
      fleet.position = r.pos;
      if (r.reached) {
        fleet.atSystem = target.id;
        fleet.retreat = null;
        events.push({ type: "retreatArrived", tick: state.tick, fleetId: fleet.id, systemId: target.id });
      }
      continue;
    }

    // 撃ち合いの最中とための最中は動かない（ための間はその場で向きを変えるだけ）
    if (fleet.retreat || fleet.inCombat) continue;
    if (fleet.order.kind !== "move") continue;
    moveAlongOrder(state, fleet, events);
  }
}

function moveAlongOrder(state: WorldState, fleet: Fleet, events: SimEvent[]): void {
  if (fleet.order.kind !== "move") return;
  const leg = fleet.order.legs[0];
  if (!leg) {
    fleet.order = { kind: "idle" };
    return;
  }
  const to = state.systems[leg.to]!;

  if (leg.via === "lane") {
    if (!leg.started) {
      const lane = leg.from === null ? null : findLane(state, leg.from, leg.to);
      if (!lane) {
        // 道が消えている（作り直す）。ここには来ない想定だが、止まらないようにしておく
        fleet.order = { kind: "idle" };
        return;
      }
      if (isLaneClosed(state, lane)) return; // 嵐でレーンが止まっている間は入口で待つ
      leg.started = true;
    }
    fleet.atSystem = null;
    const gate = gatePosition(state, leg.from!, leg.to);
    const r = advance(fleet.position, gate, PLACEHOLDER.laneSpeedPerTick);
    fleet.position = r.pos;
    // 出口に着いたら、そこから先は通常航行で星系に入る
    if (r.reached) leg.via = "normal";
    return;
  }

  fleet.atSystem = null;
  const r = advance(fleet.position, to.position, normalSpeedAt(state, fleet.position));
  fleet.position = r.pos;
  if (!r.reached) return;
  fleet.atSystem = to.id;
  fleet.order.legs.shift();
  if (fleet.order.legs.length === 0) {
    fleet.order = { kind: "idle" };
    events.push({ type: "fleetArrived", tick: state.tick, fleetId: fleet.id, systemId: to.id });
  }
}

// ---- 撃ち合い ----

function resolveCombat(state: WorldState, events: SimEvent[]): void {
  const rangeSq = PLACEHOLDER.engageRange * PLACEHOLDER.engageRange;
  const exposed = state.fleets.filter(isExposed);
  const damage = new Map<number, number>();

  for (const fleet of state.fleets) {
    if (!isExposed(fleet)) {
      fleet.inCombat = false;
      continue;
    }
    let target: Fleet | null = null;
    let targetD = Infinity;
    for (const other of exposed) {
      if (other.owner === fleet.owner) continue;
      const dx = other.position.x - fleet.position.x;
      const dy = other.position.y - fleet.position.y;
      const d = dx * dx + dy * dy;
      if (d > rangeSq) continue;
      if (d < targetD || (d === targetD && target !== null && other.id < target.id)) {
        target = other;
        targetD = d;
      }
    }
    const was = fleet.inCombat;
    fleet.inCombat = target !== null;
    if (fleet.inCombat && !was) events.push({ type: "combatStarted", tick: state.tick, fleetId: fleet.id });
    // ための間はシールド以外を使えない（最初の範囲ではシールドもないので撃てない）
    if (!target || fleet.retreat) continue;
    damage.set(target.id, (damage.get(target.id) ?? 0) + fleet.ships * PLACEHOLDER.damagePerShipPerTick);
  }

  for (const fleet of state.fleets) {
    const dmg = damage.get(fleet.id);
    if (!dmg) continue;
    fleet.hp = Math.max(0, fleet.hp - dmg);
    fleet.ships = Math.ceil(fleet.hp / PLACEHOLDER.shipHp);
    if (fleet.hp === 0) {
      fleet.destroyed = true;
      fleet.ships = 0;
      fleet.inCombat = false;
      fleet.retreat = null;
      fleet.order = { kind: "idle" };
      fleet.atSystem = null;
      events.push({ type: "fleetDestroyed", tick: state.tick, fleetId: fleet.id });
    }
  }
}

// ---- 撤退 ----

function finishRetreats(state: WorldState, events: SimEvent[]): void {
  for (const fleet of state.fleets) {
    if (fleet.destroyed || fleet.retreat?.phase !== "charging") continue;
    fleet.retreat.remaining -= 1;
    if (fleet.retreat.remaining > 0) continue;
    // 撤退先は超空間に入る時点で決め直す（ための間に星系を奪われていることがある）
    const target = retreatTarget(state, fleet);
    if (!target) {
      fleet.retreat = null;
      events.push({ type: "retreatCancelled", tick: state.tick, fleetId: fleet.id });
      continue;
    }
    fleet.retreat = { phase: "hyperspace", target: target.id };
    fleet.order = { kind: "idle" };
    fleet.atSystem = null;
    fleet.inCombat = false;
    events.push({ type: "retreatJumped", tick: state.tick, fleetId: fleet.id, systemId: target.id });
  }
}

// ---- 占領 ----

function advanceCaptures(state: WorldState, events: SimEvent[]): void {
  for (const system of state.systems) {
    const present = state.fleets.filter((f) => !f.destroyed && f.atSystem === system.id && !f.retreat);
    const factions = [...new Set(present.map((f) => f.owner))];
    const only = factions.length === 1 ? factions[0]! : null;
    const busy = present.some((f) => f.inCombat);
    if (only === null || only === system.owner || busy) {
      system.capture = null;
      continue;
    }
    if (!system.capture || system.capture.faction !== only) system.capture = { faction: only, ticks: 0 };
    system.capture.ticks += 1;
    if (system.capture.ticks >= PLACEHOLDER.captureTicks) {
      const from = system.owner;
      system.owner = only;
      system.capture = null;
      events.push({ type: "systemCaptured", tick: state.tick, systemId: system.id, faction: only, from });
    }
  }
}

// ---- 勝敗（最初の範囲は殲滅だけ） ----

function decideResult(state: WorldState, events: SimEvent[]): void {
  for (const faction of state.factions) {
    if (faction.defeated) continue;
    const alive = state.fleets.some((f) => f.owner === faction.id && !f.destroyed);
    if (!alive) {
      faction.defeated = true;
      events.push({ type: "factionDefeated", tick: state.tick, faction: faction.id });
    }
  }
  const remaining = state.factions.filter((f) => !f.defeated);
  if (remaining.length <= 1 && state.factions.length > 1) {
    const winner = remaining[0]?.id ?? null;
    state.result = { winner, tick: state.tick };
    events.push({ type: "matchEnded", tick: state.tick, winner });
  }
}
