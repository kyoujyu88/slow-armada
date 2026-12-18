import { describe, expect, it } from "vitest";
import { createWorld, step, type Fleet } from "@slow-armada/sim";
import { stageDrill, drillSetup } from "../src/drills.js";
import { battleFrame, deploy, type Squadron } from "../src/formation.js";

function engagement() {
  const w = createWorld(drillSetup("escape"));
  stageDrill(w, "escape");
  for (let i = 0; i < 8; i++) step(w, []);
  return w.fleets.filter((f) => f.inCombat);
}

function projected(fleets: Fleet[], detail = 1, alpha = 1, scale = 9) {
  const groups: Squadron[] = fleets.map((f) => ({
    x: f.owner === 0 ? 180 : 600,
    y: 220,
    anchor: { x: 400 + f.position.x * scale, y: 300 - f.position.y * scale },
    fleet: f,
    angle: f.owner === 0 ? 0 : Math.PI,
    size: 34,
    detail,
    running: false,
    jumping: false,
    vessels: [],
  }));
  deploy(groups, scale, alpha);
  return groups;
}

describe("戦場の連続拡大", () => {
  it("2つの交戦地点が縦に離れていても両方を画面内に収める", () => {
    const w = createWorld(drillSetup("escape"));
    w.fleets.forEach((f, i) => {
      f.position = { x: f.owner === 0 ? -27 : 27, y: i % 2 ? 28 : -28 };
      f.atSystem = null;
    });
    step(w);
    const frame = battleFrame(w.fleets, w.fleets[0]!);
    expect(frame.center).toEqual({ x: 0, y: 0 });
    expect(frame.height).toBeGreaterThanOrEqual(140);
    for (const fleet of w.fleets)
      for (const ship of fleet.units) {
        expect(Math.abs(ship.motion!.y + fleet.position.y) + 6).toBeLessThan(frame.height / 2);
        expect(Math.abs(ship.motion!.x + fleet.position.x) + 6).toBeLessThan(frame.width / 2);
      }
  });
  it("砲撃先はシミュレーションの標的。星図の全倍率で生存艦の番号を維持する", () => {
    const fleets = engagement();
    for (const d of [0, 0.25, 0.5, 1]) {
      const groups = projected(fleets, d);
      for (const g of groups)
        for (const vessel of g.vessels) {
          const m = g.fleet.units[vessel.slot]!.motion!;
          const target = groups.find((o) => o.fleet.id === m.enemy)!.vessels.find((o) => o.slot === m.target);
          expect(target).toBeDefined();
          expect(vessel.aim).toBe(target);
          if (d === 1) {
            expect(vessel.x).toBeCloseTo(g.anchor.x + m.x * 9);
            expect(vessel.y).toBeCloseTo(g.anchor.y - m.y * 9);
            expect(Math.cos(vessel.angle)).toBeCloseTo(
              Math.cos(Math.atan2(target!.y - vessel.y, target!.x - vessel.x)),
            );
          }
        }
    }
  });
  it("倍率とティックの途中で補間しても戦闘状態を変えない", () => {
    const fleet = engagement();
    const original = structuredClone(fleet);
    const a = projected(fleet, 0)[0]!.vessels[1]!;
    const b = projected(fleet, 1)[0]!.vessels[1]!;
    const middle = projected(fleet, 0.5)[0]!.vessels[1]!;
    const prev = projected(fleet, 1, 0)[0]!.vessels[1]!;
    const m = fleet[0]!.units[1]!.motion!;
    expect(middle.x).toBeCloseTo((a.x + b.x) / 2);
    expect(middle.y).toBeCloseTo((a.y + b.y) / 2);
    expect(middle.size).toBeCloseTo((a.size + b.size) / 2);
    expect(b.x - prev.x).toBeCloseTo(m.vx * 9);
    expect(b.y - prev.y).toBeCloseTo(-m.vy * 9);
    expect(fleet).toEqual(original);
  });
  it("番号の途中の艦が失われると、他の艦を移動させずに射線を消す", () => {
    const fleets = engagement();
    const shooter = fleets[0]!.units[0]!.motion!;
    const enemy = fleets.find((o) => o.id === shooter.enemy)!;
    shooter.target = 2;
    enemy.units[2] = { hp: 0, motion: null };
    enemy.ships--;
    const groups = projected(fleets);
    expect(groups.find((g) => g.fleet === enemy)!.vessels.map((s) => s.slot)).toEqual([0, 1, 3, 4]);
    expect(groups[0]!.vessels[0]!.aim).toBeUndefined();
  });
});
