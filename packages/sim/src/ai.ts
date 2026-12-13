import { PLACEHOLDER } from "./placeholders.js";
import {
  dist,
  distSq,
  isExposed,
  isVisibleTo,
  lanePath,
  nearestSystem,
  retreatBlockedReason,
} from "./rules.js";
import type { FactionId, Fleet, IssuedCommand, SystemId, WorldState } from "./types.js";

/**
 * 内蔵AI（LLM を使わない勢力のAI、LLM がつながらないときの代わり）。
 *
 * 状態を読んで命令を返すだけで、状態は書き換えない。乱数も使わないので、同じ状態なら同じ命令になる。
 * 毎刻み呼んでもよい。命令を出すのは「待機中の艦隊」と「撤退すべき艦隊」だけなので、同じ命令を出し続けない。
 *
 * 考え方（仮）:
 * 1. 撃ち合いで相手が自分よりかなり強ければ、撤退できるなら撤退する。
 * 2. 自分のものでない星系にいれば、そのままとどまって奪う。
 * 3. 自分の星系が奪われかけていれば、待機中の艦隊を守りに向かわせる。
 * 4. 全体で相手より強い側は攻める（勝てそうな、星系で止まっている敵艦隊へ。
 *    なければ自分のものでない一番近い星系へ、それもなければ敵艦隊のそばへ）。
 *    弱い側は自分の星系で待ち構える。両方が攻めに出ると、レーンの上ですれ違って
 *    星系を奪い合うだけになり、決着がつかないため。
 */
export function builtinAiCommands(state: WorldState, faction: FactionId): IssuedCommand[] {
  if (state.result) return [];
  const out: IssuedCommand[] = [];
  const mine = state.fleets.filter((f) => f.owner === faction && !f.destroyed);
  const claimed = new Set<SystemId>();
  for (const f of mine) if (f.order.kind === "move") claimed.add(f.order.target);

  const attacking = isStronger(state, faction);

  for (const fleet of mine) {
    if (fleet.retreat) continue;

    if (fleet.inCombat) {
      if (shouldRetreat(state, fleet)) {
        out.push({ faction, command: { type: "retreat", fleetId: fleet.id } });
      }
      continue;
    }
    if (fleet.order.kind === "move") continue;

    const here = fleet.atSystem === null ? null : state.systems[fleet.atSystem];
    if (here && here.owner !== faction) continue; // 奪っている最中
    if (here && enemyIncoming(state, fleet, here.id)) continue; // 向かってくる敵を待ち受ける

    const target = chooseTarget(state, fleet, claimed, attacking);
    if (target === null || target === fleet.atSystem) continue;
    claimed.add(target);
    out.push({ faction, command: { type: "moveFleet", fleetId: fleet.id, target, mode: "lane" } });
  }
  return out;
}

/**
 * 全体で相手より強いか（耐久の合計で比べる）。同じときは id の小さい勢力を強い側にする。
 * 仮: 相手の隻数は分かっているものとして比べている。見えている分だけで比べると、
 * 暗黒空間に入った・出たで強い弱いが入れ替わり、動きが落ち着かないため。
 */
function isStronger(state: WorldState, faction: FactionId): boolean {
  let mine = 0;
  let best = 0;
  let bestFaction: FactionId | null = null;
  const totals = new Map<FactionId, number>();
  for (const f of state.fleets) {
    if (f.destroyed) continue;
    totals.set(f.owner, (totals.get(f.owner) ?? 0) + f.hp);
  }
  mine = totals.get(faction) ?? 0;
  for (const [id, hp] of [...totals.entries()].sort((p, q) => p[0] - q[0])) {
    if (id === faction) continue;
    if (hp > best || bestFaction === null) {
      best = hp;
      bestFaction = id;
    }
  }
  if (bestFaction === null) return true;
  return mine > best || (mine === best && faction < bestFaction);
}

/**
 * 見えている敵艦隊がこの星系へ向かっていて、待ち受ければ勝てそうか。
 * 仮: 敵の行き先が分かっているものとしている（すれ違いを防ぐための簡単なやり方）。
 */
function enemyIncoming(state: WorldState, fleet: Fleet, system: SystemId): boolean {
  for (const other of state.fleets) {
    if (other.owner === fleet.owner || other.destroyed || other.retreat) continue;
    if (other.order.kind !== "move" || other.order.target !== system) continue;
    if (!isVisibleTo(state, other, fleet.owner)) continue;
    if (hpAtSystem(state, system, fleet.owner) >= other.hp) return true;
  }
  return false;
}

function hpAtSystem(state: WorldState, system: SystemId, faction: FactionId): number {
  let hp = 0;
  for (const f of state.fleets) {
    if (!f.destroyed && f.owner === faction && f.atSystem === system) hp += f.hp;
  }
  return hp;
}

function shouldRetreat(state: WorldState, fleet: Fleet): boolean {
  if (retreatBlockedReason(state, fleet) !== null) return false;
  const nearSq = (PLACEHOLDER.engageRange * 1.5) ** 2;
  let enemy = 0;
  let friend = 0;
  for (const other of state.fleets) {
    if (!isExposed(other)) continue;
    if (distSq(other.position, fleet.position) > nearSq) continue;
    if (other.owner === fleet.owner) friend += other.hp;
    else enemy += other.hp;
  }
  return enemy > friend * 1.5;
}

/** 道のりの長さ（レーンでたどる距離）。たどれないときは直線の距離。 */
function travelCost(state: WorldState, fleet: Fleet, target: SystemId): number {
  const start = fleet.atSystem ?? nearestSystem(state, fleet.position)?.id ?? null;
  const goal = state.systems[target]!;
  if (start === null) return dist(fleet.position, goal.position);
  const path = lanePath(state, start, target);
  if (!path) return dist(fleet.position, goal.position);
  let cost = dist(fleet.position, state.systems[start]!.position);
  let prev = start;
  for (const id of path) {
    cost += dist(state.systems[prev]!.position, state.systems[id]!.position);
    prev = id;
  }
  return cost;
}

function chooseTarget(
  state: WorldState,
  fleet: Fleet,
  claimed: Set<SystemId>,
  attacking: boolean,
): SystemId | null {
  const faction = fleet.owner;

  // 守り: 奪われかけている自分の星系
  let best: SystemId | null = null;
  let bestCost = Infinity;
  for (const s of state.systems) {
    if (s.owner !== faction || !s.capture || s.capture.faction === faction) continue;
    if (claimed.has(s.id)) continue;
    // 勝てそうにない相手には向かわない（入れ違いで奪い合うだけになるのを防ぐ）
    if (fleet.hp < hpAtSystem(state, s.id, s.capture.faction)) continue;
    const c = travelCost(state, fleet, s.id);
    if (c < bestCost || (c === bestCost && best !== null && s.id < best)) {
      best = s.id;
      bestCost = c;
    }
  }
  if (best !== null) return best;

  if (!attacking) {
    // 弱い側: まだだれのものでもない星系は取りに行く
    for (const s of state.systems) {
      if (s.owner !== null || claimed.has(s.id)) continue;
      const c = travelCost(state, fleet, s.id);
      if (c < bestCost || (c === bestCost && best !== null && s.id < best)) {
        best = s.id;
        bestCost = c;
      }
    }
    if (best !== null) return best;
    // 自分の星系にいればそこで待つ。いなければ一番近い自分の星系へ戻る
    const here = fleet.atSystem === null ? null : state.systems[fleet.atSystem];
    if (here && here.owner === faction) return null;
    let home: SystemId | null = null;
    let homeCost = Infinity;
    for (const s of state.systems) {
      if (s.owner !== faction) continue;
      const c = travelCost(state, fleet, s.id);
      if (c < homeCost) {
        home = s.id;
        homeCost = c;
      }
    }
    if (home !== null) return home;
    // 自分の星系が一つもないときは、攻めるしかない
  }

  // 攻め: 星系で止まっている敵艦隊に勝てそうなら、まずそこへ向かう。
  // 星系だけを目指すと、レーンの上ですれ違って奪い合いを繰り返し、決着がつかないことがあるため。
  for (const other of state.fleets) {
    if (other.owner === faction || other.destroyed || other.retreat) continue;
    if (other.atSystem === null || other.order.kind === "move") continue;
    if (!isVisibleTo(state, other, faction)) continue;
    if (fleet.hp < hpAtSystem(state, other.atSystem, other.owner)) continue;
    const c = travelCost(state, fleet, other.atSystem);
    if (c < bestCost || (c === bestCost && best !== null && other.atSystem < best)) {
      best = other.atSystem;
      bestCost = c;
    }
  }
  if (best !== null) return best;

  // 攻め: 自分のものでない一番近い星系（ほかの艦隊が向かっていない所を先に）
  for (const allowClaimed of [false, true]) {
    for (const s of state.systems) {
      if (s.owner === faction) continue;
      if (!allowClaimed && claimed.has(s.id)) continue;
      const c = travelCost(state, fleet, s.id);
      if (c < bestCost || (c === bestCost && best !== null && s.id < best)) {
        best = s.id;
        bestCost = c;
      }
    }
    if (best !== null) return best;
  }

  // 全部自分のもの: 見えている一番近い敵艦隊のそばの星系へ
  let enemyAt: SystemId | null = null;
  let enemyD = Infinity;
  for (const other of state.fleets) {
    if (other.owner === faction || other.destroyed) continue;
    if (!isVisibleTo(state, other, faction)) continue;
    const near = nearestSystem(state, other.position);
    if (!near) continue;
    const d = distSq(fleet.position, other.position);
    if (d < enemyD) {
      enemyD = d;
      enemyAt = near.id;
    }
  }
  if (enemyAt !== null) return enemyAt;

  // 敵が見えない（暗黒空間に隠れている）ときは、暗黒空間に一番近い星系を見に行く
  let scout: SystemId | null = null;
  let scoutD = Infinity;
  for (const h of state.hazards) {
    if (h.kind !== "dark") continue;
    const near = nearestSystem(state, h.center);
    if (!near || near.id === fleet.atSystem) continue;
    const d = distSq(near.position, h.center);
    if (d < scoutD) {
      scoutD = d;
      scout = near.id;
    }
  }
  return scout;
}
