import { resolveCombat, clearManeuvers } from "./battle.js";
import { RESEARCH, techLevel, setResearch, type ResearchEvent } from "./research.js";
import { PLACEHOLDER } from "./placeholders.js";
import { jumping, retreatBlockedReason, retreatTarget } from "./rules.js";
import { advance, makeOrder, navigate, navigationBlocked, type NavigationEvent } from "./navigation.js";
import { advanceEconomy, startConstruction, totalPoints, type CivilEvent } from "./economy.js";
import type { ResearchOrder, BuildOrder, FactionId, Fleet, IssuedCommand, WorldState } from "./types.js";

/** 1刻みのあいだに起きた出来事。AI を出来事のときだけ呼ぶ仕組みの入口にもなる。 */
export type SimEvent =
  | { type: "commandRejected"; tick: number; issued: IssuedCommand; reason: string }
  | NavigationEvent
  | CivilEvent
  | ResearchEvent
  | { type: "tacticStarted"; fleetId: number; tick: number; tactic: "salvo" | "shield" }
  | { type: "combatStarted"; tick: number; fleetId: number }
  | { type: "shipDestroyed"; tick: number; fleetId: number; slot: number }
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
export function step(
  state: WorldState,
  commands: readonly IssuedCommand[] = [],
  builds: readonly BuildOrder[] = [],
  research: readonly ResearchOrder[] = [],
): SimEvent[] {
  const events: SimEvent[] = [];
  const tick = state.tick;

  if (state.result) {
    state.tick = tick + 1;
    return events;
  }

  if (research.length) setResearch(state, research, events);
  if (builds.length) startConstruction(state, builds, events);
  for (const issued of sortCommands(commands)) {
    const reason = applyCommand(state, issued, events);
    if (reason) events.push({ type: "commandRejected", tick, issued, reason });
  }

  moveFleets(state, events);
  resolveCombat(state, events);
  finishRetreats(state, events);
  advanceCaptures(state, events);
  advanceEconomy(state, events);
  for (const f of state.fleets) if (f.disabled) f.disabled--;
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
    case "tactic":
      if (fleet.disabled) return "jammed";
      if (fleet.retreat) return "retreating";
      if (!fleet.inCombat) return "notInCombat";
      if (fleet.tactic && fleet.tactic.ready > state.tick) return "cooldown";
      return null;
    case "moveFleet":
    case "sail":
      return navigationBlocked(state, fleet, command);
    case "hold":
      if (jumping(fleet)) return "inJump";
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
    case "moveFleet":
    case "sail":
      fleet.order = makeOrder(state, fleet, command);
      return null;
    case "tactic": {
      fleet.tactic = {
        kind: command.tactic,
        until: state.tick + PLACEHOLDER.tacticTicks,
        ready: state.tick + PLACEHOLDER.cooldownTicks,
      };
      events.push({ type: "tacticStarted", tick: state.tick, fleetId: fleet.id, tactic: command.tactic });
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
      fleet.retreat = {
        phase: "charging",
        remaining:
          techLevel(state, fleet.owner, "defense") >= 2
            ? RESEARCH.retreatCharge
            : PLACEHOLDER.retreatChargeTicks,
      };
      events.push({ type: "retreatStarted", tick: state.tick, fleetId: fleet.id });
      return null;
    }
  }
}

const COMMAND_RANK = { moveFleet: 0, sail: 1, hold: 2, tactic: 3, retreat: 4 } as const;

function compareWaypoints(p: IssuedCommand, q: IssuedCommand) {
  const a = "waypoints" in p.command ? p.command.waypoints : undefined;
  const b = "waypoints" in q.command ? q.command.waypoints : undefined;
  if (!a?.length || !b?.length) return (a?.length ?? 0) - (b?.length ?? 0);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = a[i]!.x - b[i]!.x || a[i]!.y - b[i]!.y;
    if (d) return d;
  }
  return a.length - b.length;
}

function sortCommands(commands: readonly IssuedCommand[]): IssuedCommand[] {
  return [...commands].sort(
    (p, q) =>
      p.faction - q.faction ||
      p.command.fleetId - q.command.fleetId ||
      COMMAND_RANK[p.command.type] - COMMAND_RANK[q.command.type] ||
      targetOf(p) - targetOf(q) ||
      modeOf(p) - modeOf(q) ||
      (p.command.type === "sail" && q.command.type === "sail"
        ? p.command.point.x - q.command.point.x || p.command.point.y - q.command.point.y
        : 0) ||
      compareWaypoints(p, q),
  );
}

function targetOf(c: IssuedCommand): number {
  return c.command.type === "moveFleet" ? c.command.target : -1;
}

function modeOf(c: IssuedCommand): number {
  if (c.command.type === "tactic") return c.command.tactic === "shield" ? 1 : 0;
  return c.command.type === "moveFleet" ? ["normal", "lane", "jump"].indexOf(c.command.mode) : 0;
}

// ---- 移動 ----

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

    // 交戦中は個艦だけが機動し、艦隊の作戦座標を固定する。
    if (fleet.retreat || fleet.inCombat || fleet.disabled) continue;
    navigate(state, fleet, state.tick, events);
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
    clearManeuvers(fleet);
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
    const busy = present.some((f) => f.inCombat || f.disabled);
    if (only === null || only === system.owner || busy) {
      system.capture = null;
      continue;
    }
    if (!system.capture || system.capture.faction !== only) system.capture = { faction: only, ticks: 0 };
    system.capture.ticks += 1;
    if (system.capture.ticks >= PLACEHOLDER.captureTicks) {
      const from = system.owner;
      system.owner = only;
      if (state.campaign) state.campaign.colonies[system.id]!.project = null;
      system.capture = null;
      events.push({ type: "systemCaptured", tick: state.tick, systemId: system.id, faction: only, from });
    }
  }
}

// ---- 勝敗（同時なら殲滅を先に判定） ----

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
    state.result = { winner, tick: state.tick, by: "annihilation" };
    events.push({ type: "matchEnded", tick: state.tick, winner });
    return;
  }
  const c = state.campaign;
  if (c?.victory !== "score") return;
  const scores = remaining
    .map((f) => ({ id: f.id, value: totalPoints(c.accounts[f.id]!.points) }))
    .sort((a, b) => b.value - a.value);
  if (scores[0] && scores[0].value >= c.goal) {
    const winner = scores[0].value === scores[1]?.value ? null : scores[0].id;
    state.result = { winner, tick: state.tick, by: "score" };
    events.push({ type: "matchEnded", tick: state.tick, winner });
  }
}
