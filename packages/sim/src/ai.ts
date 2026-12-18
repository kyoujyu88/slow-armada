import { income, withinTradeRoute } from "./economy.js";
import { forecast } from "./navigation.js";
import { PLACEHOLDER } from "./placeholders.js";
import {
  dist,
  distSq,
  isExposed,
  isInsideKind,
  isVisibleTo,
  lanePath,
  nearestSystem,
  needsJump,
  jumpBlockedReason,
  retreatTarget,
  retreatBlockedReason,
} from "./rules.js";
import type { TravelMode, Vec2, FactionId, Fleet, IssuedCommand, SystemId, WorldState } from "./types.js";

/**
 * 内蔵AI（LLM を使わない勢力のAI、LLM がつながらないときの代わり）。
 *
 * 状態を読んで命令を返すだけで、状態は書き換えない。乱数も使わないので、同じ状態なら同じ命令になる。
 * 待機中に次の目的地を決める。交戦中は戦術の再準備と撤退条件を毎刻み確認する。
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

  const scoring = state.campaign?.victory === "score";
  const raiding =
    faction === 1 && state.campaign?.opponent === "strike" && state.tick >= 450 && state.tick < 1050;
  const stronger = isStronger(state, faction);
  const enemies =
    state.campaign?.victory === "annihilation"
      ? state.fleets.filter((o) => !o.destroyed && o.owner !== faction)
      : [];
  const finalOpponent = enemies.length === 1 ? enemies[0] : undefined;
  const attacking = scoring
    ? state.tick >= 1300 && stronger
    : stronger || (!!state.campaign && state.tick >= 900 && state.tick % 600 < 10);

  for (const fleet of mine) {
    if (fleet.retreat || fleet.disabled) continue;

    if (fleet.inCombat) {
      if (shouldRetreat(state, fleet)) {
        out.push({ faction, command: { type: "retreat", fleetId: fleet.id } });
      } else if (
        state.campaign &&
        (!fleet.tactic || fleet.tactic.ready <= state.tick) &&
        (state.tick + fleet.id * 7) % 25 === 0
      ) {
        const tactic =
          fleet.hp < 600 || (fleet.id + Math.floor(state.tick / 100)) % 3 === 0 ? "shield" : "salvo";
        out.push({ faction, command: { type: "tactic", fleetId: fleet.id, tactic } });
      }
      continue;
    }
    if (fleet.order.kind !== "idle") continue;

    const here = fleet.atSystem === null ? null : state.systems[fleet.atSystem];
    if (here && here.owner !== faction) continue; // 奪っている最中
    if (here && enemyIncoming(state, fleet, here.id)) continue; // 向かってくる敵を待ち受ける

    if (state.campaign) {
      const maxHp = fleet.units.length * PLACEHOLDER.shipHp;
      if (here && state.campaign.colonies[here.id]!.facility === "dock" && fleet.hp < maxHp) continue;
      if (fleet.hp < maxHp * 0.55) {
        const dock = state.systems
          .filter(
            (s) => s.owner === faction && !s.capture && state.campaign!.colonies[s.id]!.facility === "dock",
          )
          .sort((a, b) => distSq(a.position, fleet.position) - distSq(b.position, fleet.position))[0];
        if (dock) {
          out.push({
            faction,
            command: {
              type: "moveFleet",
              fleetId: fleet.id,
              target: dock.id,
              mode: chooseMode(state, fleet, dock.id),
            },
          });
          continue;
        }
      }
      const survivor = finalOpponent;
      if (here && survivor && !raiding) {
        if (mine.length === 1 && !stronger) {
          // 追いかけてすれ違うのを防ぐ。劣勢時は自領で迎撃し、遠征は敵が駐留中に限る。
          if (
            !attacking ||
            !isVisibleTo(state, survivor, faction) ||
            survivor.atSystem === null ||
            survivor.order.kind !== "idle" ||
            state.systems[survivor.atSystem]!.capture
          )
            continue;
        } else if (
          mine.length > 1 &&
          survivor.atSystem !== null &&
          state.systems[survivor.atSystem]!.owner === survivor.owner &&
          state.campaign.colonies[survivor.atSystem]!.facility === "dock" &&
          isVisibleTo(state, survivor, faction)
        ) {
          // 造船所を1隊で攻め続けると毎回修理される。帰還中・整備中の僚隊を待って出撃。
          const friendlyDock = (id: number | null) =>
            id !== null &&
            state.systems[id]!.owner === faction &&
            !state.systems[id]!.capture &&
            state.campaign!.colonies[id]!.facility === "dock";
          if (
            mine.some(
              (o) =>
                o !== fleet &&
                o.hp < maxHp &&
                (o.retreat ||
                  (o.order.kind === "move" && friendlyDock(o.order.target)) ||
                  (o.order.kind === "idle" && friendlyDock(o.atSystem))),
            )
          )
            continue;
        }
      }
      const point = interceptPoint(state, fleet);
      if (point) {
        out.push({ faction, command: { type: "sail", fleetId: fleet.id, point } });
        continue;
      }
    }
    const expand =
      !!state.campaign &&
      (state.tick < 600 || state.campaign.victory === "score") &&
      state.systems.some((s) => s.owner === null && !claimed.has(s.id));
    const target =
      (raiding ? raidTarget(state, fleet) : null) ?? chooseTarget(state, fleet, claimed, attacking && !expand);
    if (
      scoring &&
      target !== null &&
      here?.owner === faction &&
      state.systems[target]!.owner === null &&
      state.fleets.some(
        (other) =>
          other.owner !== faction &&
          other.atSystem === target &&
          !other.destroyed &&
          other.hp >= fleet.hp &&
          isVisibleTo(state, other, faction),
      )
    )
      continue;
    if (target === null || target === fleet.atSystem) continue;
    claimed.add(target);
    out.push({
      faction,
      command: {
        type: "moveFleet",
        fleetId: fleet.id,
        target,
        mode: state.campaign ? chooseMode(state, fleet, target) : "lane",
      },
    });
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
  if (state.campaign && retreatTarget(state, fleet)?.id === fleet.atSystem) return false;
  // 最後の一対一は合流できる味方がいない。互いに造船所で全快して同じ攻防を繰り返すのを防ぐ。
  if (state.campaign?.victory === "annihilation" && state.fleets.filter((o) => !o.destroyed).length === 2)
    return false;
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

  // 殲滅戦では、敵が撤退して戦力を戻せる拠点を放置しない。攻勢のうち1隊だけで
  // 手薄な造船所を確保し、残りは敵主力を追う。得点戦は従来の拡張・防衛を優先する。
  // 残り1隊になったら敵艦隊が最優先。造船所を互いに奪い返すだけの往復は避ける。
  if (
    attacking &&
    state.campaign?.victory === "annihilation" &&
    state.fleets.some((o) => o !== fleet && o.owner === faction && !o.destroyed)
  ) {
    const docks = state.systems.filter(
      (s) =>
        s.owner !== null &&
        s.owner !== faction &&
        state.campaign!.colonies[s.id]!.facility === "dock" &&
        !s.capture,
    );
    if (!docks.some((s) => claimed.has(s.id))) {
      const open = docks.filter(
        (s) =>
          !state.fleets.some(
            (o) => !o.destroyed && o.owner !== faction && o.atSystem === s.id && isVisibleTo(state, o, faction),
          ),
      );
      const dock = open.sort(
        (a, b) => distSq(fleet.position, a.position) - distSq(fleet.position, b.position),
      )[0];
      if (dock) return dock.id;
    }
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

/** 強襲では交易港や研究所に戦力を集める。ジャマーや視認中の守備隊は避ける。 */
function raidTarget(w: WorldState, f: Fleet) {
  const sites = w.campaign!.colonies;
  const weights = { trade: 6, lab: 4, industry: 3, dock: 2, jammer: -4 };
  let priority = -Infinity,
    best: SystemId | null = null;
  for (const s of w.systems) {
    if (s.owner === null || s.owner === f.owner) continue;
    const facility = sites[s.id]!.facility;
    const defenders = w.fleets.filter(
      (o) => o.owner === s.owner && o.atSystem === s.id && isVisibleTo(w, o, f.owner),
    );
    const assault = w.fleets.some(
      (o) =>
        o.owner === f.owner &&
        o.id !== f.id &&
        (o.atSystem === s.id || (o.order.kind === "move" && o.order.target === s.id)),
    );
    if (defenders.length >= 2 || (!facility && !assault)) continue;
    const merit =
      (facility ? weights[facility] : 1) +
      (assault ? 4 : 0) -
      defenders.length * 2 -
      dist(f.position, s.position) / 1000;
    if (merit > priority) {
      best = s.id;
      priority = merit;
    }
  }
  return best;
}

/** 敵星系への侵入は跳躍。その他は嵐の待ち時間も含めて比較する。 */
function chooseMode(state: WorldState, f: Fleet, target: SystemId): TravelMode {
  if (needsJump(state, f.owner, target)) return jumpBlockedReason(state, f, target) ? "normal" : "jump";
  let best: TravelMode = "normal";
  let ticks = Infinity;
  for (const mode of ["lane", "normal", "jump"] as const) {
    const route = forecast(state, f, { type: "moveFleet", fleetId: f.id, target, mode });
    if (route && route.gate === null && route.ticks < ticks) {
      best = mode;
      ticks = route.ticks;
    }
  }
  return best;
}

/** 星間での待ち伏せに対処する。暗黒空間では見えていない敵の座標を使わず、索敵範囲を重ねて巡回。 */
function interceptPoint(w: WorldState, f: Fleet): Vec2 | null {
  const enemies = w.fleets.filter((o) => o.owner !== f.owner && isVisibleTo(w, o, f.owner));
  const free = enemies
    .filter((o) => o.atSystem === null && o.order.kind === "idle" && isExposed(o) && !o.retreat)
    .sort((a, b) => distSq(f.position, a.position) - distSq(f.position, b.position) || a.id - b.id);
  const neutral = w.systems.some((s) => s.owner === null);
  if (free.length) {
    const raider = free[0]!;
    const nearby = distSq(raider.position, f.position) <= PursuitRange * PursuitRange;
    const blockade = income(w, f.owner).blocked.some((l) => withinTradeRoute(w, l, raider.position));
    // 優勢な敵の索敵地点には突撃しない。自領で迎え撃たないと、敵の跳躍と毎回すれ違う。
    if (
      !blockade &&
      !nearby &&
      f.atSystem !== null &&
      f.hp < raider.hp &&
      w.systems.some((s) => s.owner !== f.owner)
    )
      return null;
    if (blockade || nearby || !neutral || w.tick >= 800) return { ...raider.position };
  }
  if (enemies.length || neutral || w.systems.some((s) => s.owner !== f.owner)) return null;
  const limit = PLACEHOLDER.universeSize / 2;
  const clamp = (v: number) => Math.max(-limit, Math.min(limit, v));
  const points: Vec2[] = [];
  for (const zone of w.hazards) {
    if (zone.kind !== "dark") continue;
    const d = zone.radius * 0.72;
    for (const y of [-1, 0, 1])
      for (const x of y === 0 ? [1, 0, -1] : [-1, 0, 1]) {
        const p = { x: clamp(zone.center.x + x * d), y: clamp(zone.center.y + y * d) };
        if (!points.some((a) => distSq(a, p) < 1)) points.push(p);
      }
  }
  if (!points.length) return null;
  const current = points.findIndex((p) => distSq(p, f.position) < 1);
  // If the patrol itself is blind, an outside observation post restores long-range visibility.
  if (current === points.length - 1 && isInsideKind(w, f.position, "dark")) {
    const post = w.systems.find((s) => !isInsideKind(w, s.position, "dark"));
    if (post) return { ...post.position };
  }
  return points[(current + 1) % points.length]!;
}
const PursuitRange = 250;
