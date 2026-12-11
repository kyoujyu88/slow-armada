import { PLACEHOLDER } from "./placeholders.js";
import type { Command, IssuedCommand, WorldState } from "./types.js";

/** 1刻みのあいだに起きた出来事。AI を出来事のときだけ呼ぶ仕組みの入口にする予定。 */
export type SimEvent =
  | { type: "fleetArrived"; tick: number; fleetId: number; systemId: number }
  | { type: "commandRejected"; tick: number; issued: IssuedCommand; reason: string };

/**
 * 状態を1刻み進める（状態はその場で書き換える）。
 *
 * 決定性のための約束:
 * - 同じ状態と同じ命令の組なら、必ず同じ結果になる。
 * - 命令は届いた順ではなく、決まった順に並べ替えてから適用する。
 * - 乱数は state.rng だけ。Math.random・時刻・画面の情報は使わない。
 * - 小数の計算は四則演算と Math.sqrt だけにする（三角関数などは環境で結果が揺れうる）。
 */
export function step(state: WorldState, commands: readonly IssuedCommand[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  const tick = state.tick;

  for (const issued of sortCommands(commands)) {
    const reason = applyCommand(state, issued);
    if (reason) events.push({ type: "commandRejected", tick, issued, reason });
  }

  const speed = PLACEHOLDER.normalSpeedPerTick;
  for (const fleet of state.fleets) {
    if (fleet.order.kind !== "moveToSystem") continue;
    const target = state.systems[fleet.order.target];
    if (!target) {
      fleet.order = { kind: "idle" };
      continue;
    }
    const dx = target.position.x - fleet.position.x;
    const dy = target.position.y - fleet.position.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist <= speed) {
      fleet.position = { x: target.position.x, y: target.position.y };
      fleet.atSystem = target.id;
      fleet.order = { kind: "idle" };
      events.push({ type: "fleetArrived", tick, fleetId: fleet.id, systemId: target.id });
    } else {
      fleet.position = {
        x: fleet.position.x + (dx / dist) * speed,
        y: fleet.position.y + (dy / dist) * speed,
      };
      fleet.atSystem = null;
    }
  }

  state.tick = tick + 1;
  return events;
}

function applyCommand(state: WorldState, issued: IssuedCommand): string | null {
  const command: Command = issued.command;
  switch (command.type) {
    case "moveFleet": {
      const fleet = state.fleets[command.fleetId];
      if (!fleet) return "unknownFleet";
      if (fleet.owner !== issued.faction) return "notOwner";
      if (!state.systems[command.target]) return "unknownSystem";
      fleet.order = { kind: "moveToSystem", target: command.target };
      return null;
    }
  }
}

function sortCommands(commands: readonly IssuedCommand[]): IssuedCommand[] {
  return [...commands].sort(
    (p, q) =>
      p.faction - q.faction ||
      p.command.fleetId - q.command.fleetId ||
      p.command.target - q.command.target,
  );
}
