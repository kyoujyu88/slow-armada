import { PLACEHOLDER as P, distSq, type Fleet, type Vec2 } from "@slow-armada/sim";

/** A battle can span two nearby lines of contact. Frame their stable midpoints,
 * leaving enough space for the wings instead of following the current target.
 */
export function battleFrame(fleets: Fleet[], lead: Fleet) {
  const friends = fleets.filter(
    (f) => f.owner === lead.owner && f.inCombat && distSq(f.position, lead.position) <= 84 ** 2,
  );
  const contacts: Vec2[] = [];
  const involved = new Set<Fleet>();
  for (const friend of friends) {
    for (const foe of fleets) {
      if (
        foe.owner === lead.owner ||
        !foe.inCombat ||
        distSq(foe.position, friend.position) > P.engageRange ** 2
      )
        continue;
      involved.add(friend);
      involved.add(foe);
      contacts.push({
        x: (friend.position.x + foe.position.x) / 2,
        y: (friend.position.y + foe.position.y) / 2,
      });
    }
  }
  if (!contacts.length) contacts.push(lead.position);
  const xs = contacts.map((c) => c.x),
    ys = contacts.map((c) => c.y);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    bottom = Math.min(...ys),
    top = Math.max(...ys);
  const members = [...involved];
  const wings = members.some((f) =>
    members.some((o) => o !== f && o.owner === f.owner && distSq(o.position, f.position) < 42 ** 2),
  );
  const width = right - left + (wings ? 132 : 103),
    height = top - bottom + (wings ? 122 : 84);
  return { center: { x: (left + right) / 2, y: (bottom + top) / 2 }, width, height };
}

export interface Vessel extends Vec2 {
  slot: number;
  size: number;
  angle: number;
  bank: number;
  thrust: number;
  aim?: Vessel;
}

export interface Squadron extends Vec2 {
  fleet: Fleet;
  anchor: Vec2;
  angle: number;
  size: number;
  running: boolean;
  jumping: boolean;
  detail: number;
  vessels: Vessel[];
}

/** The chart symbol and the individual hulls share the same projected positions.
 * Maneuvers use world units, Y north. The chart uses CSS pixels, Y down.
 */
export function deploy(groups: Squadron[], unit: number, alpha: number) {
  for (const g of groups) {
    const cos = Math.cos(g.angle),
      sin = Math.sin(g.angle);
    for (const [i, ship] of g.fleet.units.entries()) {
      if (!ship.hp) continue;
      const n = Math.ceil(i / 2),
        right = i % 2 ? 1 : -1;
      const u = (0.48 - n * 0.54) * g.size,
        v = right * n * 0.44 * g.size;
      const x = g.x + u * cos - v * sin,
        y = g.y + v * cos + u * sin;
      const m = ship.motion,
        detail = m ? g.detail : 0;
      const tacticalX = m ? g.anchor.x + (m.x - m.vx * (1 - alpha)) * unit : x;
      const tacticalY = m ? g.anchor.y - (m.y - m.vy * (1 - alpha)) * unit : y;
      const short = g.size * (i === 0 ? 1 : 0.7),
        long = unit * (i === 0 ? 9 : 6.75);
      g.vessels.push({
        slot: i,
        x: x + (tacticalX - x) * detail,
        y: y + (tacticalY - y) * detail,
        size: short + (long - short) * detail,
        angle: g.angle,
        thrust: m ? Math.min(1, Math.hypot(m.vx, m.vy) * 2.6) : g.running ? 1 : 0.12,
        bank: 0,
      });
    }
  }
  for (const g of groups)
    for (const ship of g.vessels) {
      const m = g.fleet.units[ship.slot]!.motion;
      if (!m) continue;
      const foe = groups.find((o) => o.fleet.id === m.enemy);
      if (!foe) continue;
      const aim = foe.vessels.find((o) => o.slot === m.target);
      if (aim) ship.aim = aim;
      const centre = aim ?? foe.anchor;
      const dx = centre.x - ship.x,
        dy = centre.y - ship.y;
      if (!dx && !dy) continue;
      const bearing = Math.atan2(dy, dx);
      const turn = bearing - g.angle;
      ship.angle += Math.atan2(Math.sin(turn), Math.cos(turn)) * g.detail;
      ship.bank = -(m.vx * Math.sin(bearing) + m.vy * Math.cos(bearing)) * g.detail;
    }
}
