import { PLACEHOLDER as P } from "./placeholders.js";
import { isExposed, distSq } from "./rules.js";
import { RESEARCH, techLevel } from "./research.js";
import type { SimEvent } from "./step.js";
import type { Fleet, Ship, WorldState } from "./types.js";

/** 旧記録は生存艦を先頭から満たし、最後の生存艦に端数を載せていた。 */
export function createShips(capacity: number, hp = capacity * P.shipHp): Ship[] {
  return Array.from({ length: capacity }, (_, i) => ({
    hp: Math.max(0, Math.min(P.shipHp, hp - i * P.shipHp)),
    motion: null,
  }));
}

export function shipTotals(units: readonly Pick<Ship, "hp">[]) {
  let ships = 0,
    hp = 0;
  for (const ship of units) {
    if (ship.hp > 0) ships++;
    hp += ship.hp;
  }
  return { ships, hp: roundHp(hp) };
}

export function roundHp(hp: number) {
  return Math.round(hp * 1000) / 1000;
}

export function clearManeuvers(f: Fleet) {
  for (const ship of f.units) ship.motion = null;
}

function nearestEnemy(exposed: Fleet[], fleet: Fleet) {
  let best: Fleet | undefined,
    range = P.engageRange ** 2;
  for (const candidate of exposed) {
    if (candidate.owner === fleet.owner) continue;
    const d = distSq(fleet.position, candidate.position);
    if (d > range || (d === range && best && best.id < candidate.id)) continue;
    best = candidate;
    range = d;
  }
  return best;
}

// 旋回時の速度が滑らかに変わる往復運動。描画フレーム、時刻、乱数には依存しない。
function sweep(tick: number, period: number) {
  const t = Math.abs(((tick % period) * 2) / period - 1);
  return t * t * (3 - 2 * t) * 2 - 1;
}

/** 交戦地点を挟んで隊列を展開し、艦ごとに異なる周期で射点を変える。 */
function maneuver(w: WorldState, f: Fleet, foe: Fleet, exposed: Fleet[], deployOnly = false) {
  const dx = foe.position.x - f.position.x,
    dy = foe.position.y - f.position.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  // 同じ星系に跳躍した場合も、双方の前衛が重ならない向きと間合いを取る。
  const fx = distance > 0 ? dx / distance : f.owner < foe.owner ? 1 : -1;
  const fy = distance > 0 ? dy / distance : 0;
  const partner = exposed.find(
    (o) => o.owner === f.owner && o !== f && distSq(o.position, f.position) < 42 ** 2,
  );
  const wing = !partner ? 0 : f.id < partner.id ? -26 : 26;
  const assault = f.tactic?.kind === "salvo" && w.tick < f.tactic.until;
  const guard = f.tactic?.kind === "shield" && w.tick < f.tactic.until;
  for (let i = 0; i < f.units.length; i++) {
    const ship = f.units[i]!;
    if (!ship.hp) continue;
    const rank = Math.ceil(i / 2);
    const flank = rank * (i % 2 === 1 ? 1 : -1);
    const half = distance / 2;
    if (!ship.motion) {
      const depth = half - (i === 0 ? 23 : 23 + 4.5 * rank);
      const across = flank * 8.8 + wing;
      ship.motion = {
        x: fx * depth - fy * across,
        y: fy * depth + fx * across,
        vx: 0,
        vy: 0,
        since: w.tick,
        enemy: foe.id,
        target: null,
      };
    }
    const m = ship.motion;
    m.enemy = foe.id;
    m.target = null;
    if (deployOnly || f.retreat || f.disabled) {
      m.vx = m.vy = 0;
      continue;
    }
    const age = w.tick - m.since;
    const surge = sweep(age + i * 39 + 50, 108 + i * 11);
    const strafe = sweep(age + 47, 165);
    const depth =
      half - (guard ? 31 : assault ? 17 : 24) - (i === 0 ? 3 : rank * 1.6) + surge * (i === 0 ? 4.5 : 7.5);
    const across =
      flank * (guard ? 8.5 : 10.5) + wing + strafe * (partner ? 3 : 7) + 2.1 * sweep(age + 31 * i, 96 + i * 8);
    // 速度を持った操艦。突然の標的変更・増援時にも瞬間移動しない。
    const k = i === 0 ? 0.32 : 0.47;
    const ax = (fx * depth - fy * across - m.x) * 0.024 - m.vx * 0.24;
    const ay = (fy * depth + fx * across - m.y) * 0.024 - m.vy * 0.24;
    m.vx += ax;
    m.vy += ay;
    const limit = Math.max(1, Math.sqrt(m.vx * m.vx + m.vy * m.vy) / k);
    m.vx /= limit;
    m.vy /= limit;
    m.x += m.vx;
    m.y += m.vy;
  }
}

/** 複数艦隊の隊列が交差したときは、同じ射点に重ならないよう艦間距離を保つ。
 * 既に離脱準備または機能停止に入った艦は動かさない。初期配置以外は速度に反映。
 */
function separate(fleets: Fleet[], tick: number) {
  const ships = fleets.flatMap((f) =>
    f.units.flatMap((u, slot) =>
      u.motion
        ? [
            {
              f,
              m: u.motion,
              radius: slot === 0 ? 3.85 : 3.2,
              fixed: !!f.disabled || !!f.retreat,
            },
          ]
        : [],
    ),
  );
  type Contact = (typeof ships)[number];
  function adjust({ m, fixed }: Contact, dx: number, dy: number) {
    if (fixed) return;
    if (m.since !== tick) {
      const vx = m.vx + dx,
        vy = m.vy + dy;
      const limit = Math.max(1, Math.sqrt(vx * vx + vy * vy) / 0.8);
      dx = vx / limit - m.vx;
      dy = vy / limit - m.vy;
      m.vx += dx;
      m.vy += dy;
    }
    m.x += dx;
    m.y += dy;
  }
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (let i = 0; i < ships.length; i++)
      for (let j = i + 1; j < ships.length; j++) {
        const a = ships[i]!,
          b = ships[j]!;
        if (a.fixed && b.fixed) continue;
        const dx = b.f.position.x - a.f.position.x + (b.m.x - a.m.x);
        const dy = b.f.position.y - a.f.position.y + (b.m.y - a.m.y);
        const d2 = dx * dx + dy * dy;
        const distance = a.radius + b.radius;
        if (d2 >= distance * distance) continue;
        const d = Math.sqrt(d2);
        const share = (distance - d) * (a.fixed || b.fixed ? 1 : 0.5);
        const x = d > 0 ? (dx / d) * share : 0,
          y = d > 0 ? (dy / d) * share : share;
        adjust(a, -x, -y);
        adjust(b, x, y);
        moved = true;
      }
    if (!moved) break;
  }
}

/** 旧セーブには戦闘座標がない。停止中でも初期の射点と照準を復元し、時刻と耐久を保つ。 */
export function deployLegacyBattle(w: WorldState) {
  const active = w.fleets.filter((f) => f.inCombat && isExposed(f));
  for (const f of active) {
    const foe = nearestEnemy(active, f);
    if (foe) maneuver(w, f, foe, active, true);
  }
  separate(active, w.tick);
  for (const f of active) chooseTargets(f, active);
}

/** 各砲は射点に近い敵を選ぶ。同じ戦場なら、別の敵艦隊にも照準を移せる。 */
function chooseTargets(f: Fleet, active: Fleet[]) {
  if (f.disabled || f.retreat) return;
  const opponents = active.filter(
    (o) => o.owner !== f.owner && distSq(o.position, f.position) <= P.engageRange ** 2,
  );
  for (const shooter of f.units) {
    const m = shooter.motion;
    if (!shooter.hp || !m) continue;
    let best = Infinity;
    for (const foe of opponents)
      for (let slot = 0; slot < foe.units.length; slot++) {
        const target = foe.units[slot]!;
        if (!target.hp || !target.motion) continue;
        const x = foe.position.x - f.position.x + (target.motion.x - m.x);
        const y = foe.position.y - f.position.y + (target.motion.y - m.y);
        const score = x * x + y * y + target.hp * 10;
        if (score < best) {
          best = score;
          m.enemy = foe.id;
          m.target = slot;
        }
      }
  }
}

function fire(w: WorldState, f: Fleet, hits: Map<Ship, number>) {
  if (f.retreat || f.disabled) return;
  const boosted = f.tactic?.kind === "salvo" && f.tactic.until > w.tick;
  for (const shooter of f.units) {
    const m = shooter.motion;
    if (!shooter.hp || !m || m.target === null) continue;
    const foe = w.fleets[m.enemy]!;
    const shield = !foe.disabled && foe.tactic?.kind === "shield" && foe.tactic.until > w.tick;
    const garrison = w.campaign && foe.atSystem !== null && w.systems[foe.atSystem]!.owner === foe.owner;
    const armor = techLevel(w, foe.owner, "defense") > 0 ? RESEARCH.armorDamage : 1;
    const hit =
      armor *
      P.damagePerShipPerTick *
      (boosted ? P.salvoPower : 1) *
      (shield ? P.shieldDamage : 1) *
      (garrison ? P.garrisonDamage : 1);
    const target = foe.units[m.target]!;
    hits.set(target, (hits.get(target) ?? 0) + hit);
  }
}

export function resolveCombat(w: WorldState, events: SimEvent[]) {
  const exposed = w.fleets.filter(isExposed);
  const active: Fleet[] = [];
  const tick = w.tick;
  for (const f of w.fleets) {
    const target = isExposed(f) && nearestEnemy(exposed, f);
    if (!target) {
      if (f.inCombat) clearManeuvers(f);
      f.inCombat = false;
      continue;
    }
    if (!f.inCombat) events.push({ type: "combatStarted", tick, fleetId: f.id });
    f.inCombat = true;
    maneuver(w, f, target, exposed);
    active.push(f);
  }
  if (!active.length) return;
  // 全艦の機動を先に終え、同じ瞬間の射線と装甲を使ってから一斉に損害を反映する。
  if (active.length > 2) separate(active, tick);
  const hits = new Map<Ship, number>();
  for (const f of active) {
    chooseTargets(f, active);
    fire(w, f, hits);
  }
  for (const f of active) {
    for (const [slot, unit] of f.units.entries()) {
      const damage = hits.get(unit);
      if (!damage) continue;
      unit.hp = Math.max(0, roundHp(unit.hp - damage));
      if (unit.hp === 0) {
        unit.motion = null;
        events.push({ type: "shipDestroyed", tick, fleetId: f.id, slot });
      }
    }
    Object.assign(f, shipTotals(f.units));
    if (f.ships) continue;
    f.destroyed = true;
    f.inCombat = false;
    f.retreat = null;
    f.order = { kind: "idle" };
    f.atSystem = null;
    delete f.refit;
    events.push({ type: "fleetDestroyed", tick, fleetId: f.id });
  }
}
