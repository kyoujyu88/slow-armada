import { describe, expect, it } from "vitest";
import {
  builtinAiCommands,
  cloneState,
  createWorld,
  defaultUniverseConfig,
  dockStatus,
  hashState,
  shipTotals,
  step,
  type Fleet,
} from "../src/index.js";
import { run, retreat } from "./helpers.js";

function world() {
  return createWorld({ ...defaultUniverseConfig(7), map: "frontier", victory: "annihilation" });
}

function engagement() {
  const w = world();
  for (const i of [0, 2]) {
    const f = w.fleets[i]!;
    f.atSystem = null;
    f.position = { x: 0, y: 0 };
  }
  step(w);
  return w;
}
function damage(f: Fleet) {
  const left = [210, 0, 80, 300, 0];
  f.units.forEach((u, i) => {
    u.hp = left[i]!;
  });
  Object.assign(f, shipTotals(f.units));
}

describe("個艦戦闘", () => {
  it("同じ星系でも射点が分かれ、各艦の照準先だけが被弾する", () => {
    const w = engagement(),
      f = w.fleets[0]!,
      foe = w.fleets[2]!;
    const positions = f.units.map((u) => u.motion!);
    expect(new Set(positions.map((p) => p.y)).size).toBe(5);
    const damage = foe.units.map((u, i) => {
      expect(u.motion!.x).toBeGreaterThan(0);
      return positions.filter((p) => p.target === i).length;
    });
    expect(damage.reduce((a, b) => a + b, 0)).toBe(5);
    expect(foe.units.map((u) => u.hp)).toEqual(damage.map((v) => 300 - v));
    const initial = JSON.stringify(positions);
    const other = cloneState(w);
    run(w, 30);
    run(other, 30);
    expect(hashState(w)).toBe(hashState(other));
    expect(JSON.stringify(positions)).not.toBe(initial);
    expect(f.position).toEqual({ x: 0, y: 0 });
    expect(f.units.some((u) => u.motion && Math.abs(u.motion.vy) > 0.02)).toBe(true);
    const assignment = shipTotals(f.units);
    expect(f.hp).toBe(assignment.hp);
    expect(f.ships).toBe(assignment.ships);
  });
  it("複数の敵艦隊が同じ星系にいるときも個艦ごとの距離で選び、実際の標的のシールドを判定する", () => {
    const w = world();
    for (const f of w.fleets) {
      f.atSystem = null;
      f.position = { x: 0, y: 0 };
    }
    w.fleets[2]!.tactic = { kind: "shield", until: 30, ready: 300 };
    step(w);
    const shooters = w.fleets.filter((f) => !f.owner).flatMap((f) => f.units.map((u) => u.motion!));
    expect(new Set(shooters.map((m) => m.enemy))).toEqual(new Set([2, 3]));
    for (const target of w.fleets.filter((f) => f.owner))
      for (const [slot, unit] of target.units.entries()) {
        const n = shooters.filter((m) => m.enemy === target.id && m.target === slot).length;
        expect(unit.hp).toBeCloseTo(300 - n * (target.id === 2 ? 0.35 : 1));
      }
  });
  it("別方向からの増援を含む20隻の交戦で艦間を保つ", () => {
    const w = world();
    const posts = [
      [-30, 0],
      [0, -30],
      [0, 0],
      [0, 8],
    ] as const;
    w.fleets.forEach((f, id) => {
      const [x, y] = posts[id]!;
      f.atSystem = null;
      f.position = { x, y };
    });
    let nearest = Infinity,
      splitFire = false;
    for (let t = 0; t < 200; t++) {
      step(w);
      const parts = w.fleets.flatMap((f) =>
        f.units
          .filter((u) => u.motion)
          .map((u) => ({
            x: f.position.x + u.motion!.x,
            y: f.position.y + u.motion!.y,
          })),
      );
      for (let i = 0; i < parts.length; i++)
        for (let j = i + 1; j < parts.length; j++) {
          const a = parts[i]!,
            b = parts[j]!;
          nearest = Math.min(nearest, Math.hypot(a.x - b.x, a.y - b.y));
        }
      splitFire ||= w.fleets.some(
        (f) => new Set(f.units.filter((u) => u.motion).map((u) => u.motion!.enemy)).size > 1,
      );
    }
    expect(splitFire).toBe(true);
    expect(nearest).toBeGreaterThan(6);
  });
  it("シールド併用撤退中は自艦の位置が固定され、射撃も停止する", () => {
    const w = engagement(),
      f = w.fleets[0]!,
      foe = w.fleets[2]!;
    const hp = foe.hp;
    const positions = () => f.units.map((o) => [o.motion?.x, o.motion?.y]);
    const initial = positions();
    run(w, 20, [retreat(0, 0), { faction: 0, command: { type: "tactic", fleetId: 0, tactic: "shield" } }]);
    expect(positions()).toEqual(initial);
    expect(foe.hp).toBe(hp);
    expect(f.units.every((u) => u.motion?.target === null)).toBe(true);
    run(w, 80);
    expect(f.retreat?.phase).toBe("hyperspace");
    expect(f.units.every((u) => u.motion === null)).toBe(true);
  });
  it("撃沈した艦は砲撃せず同じ艦番号のまま空きになる", () => {
    const w = engagement(),
      f = w.fleets[0]!,
      foe = w.fleets[2]!;
    const events = run(w, 85);
    const sunk = events.find((e) => e.type === "shipDestroyed" && e.fleetId === 0);
    expect(sunk?.type).toBe("shipDestroyed");
    if (sunk?.type !== "shipDestroyed") throw Error("撃沈なし");
    expect(f.units[sunk.slot]).toEqual({ hp: 0, motion: null });
    const old = foe.hp,
      n = f.ships;
    step(w);
    expect(foe.hp).toBe(old - n);
  });
});

describe("造船所", () => {
  it("重傷艦の修理と新造を並行し、空きに順次補充。旧来の決算時刻に縛られない", () => {
    const w = world(),
      f = w.fleets[0]!;
    w.campaign!.colonies[0]!.facility = "dock";
    w.tick = 37;
    damage(f);
    expect(dockStatus(w, f)).toMatchObject({
      damage: 310,
      missing: 2,
      repairTicks: 207,
      buildTicks: 200,
      total: 207,
    });
    run(w, 80);
    expect(f.units[2]!.hp).toBe(200);
    expect(f.units[0]!.hp).toBe(210);
    run(w, 19);
    expect(f.units[2]!.hp + f.units[0]!.hp).toBe(438.5);
    expect(f.ships).toBe(3);
    const loaded = cloneState(w);
    expect(step(w)).toContainEqual(expect.objectContaining({ type: "reinforced", slot: 1 }));
    expect(f.ships).toBe(4);
    expect(f.hp).toBe(1040);
    run(w, 106);
    expect(f.hp).toBe(1499);
    expect(step(w)).toContainEqual(expect.objectContaining({ type: "repaired" }));
    expect(f.units.map((x) => x.hp)).toEqual([300, 300, 300, 300, 300]);
    run(loaded, 108);
    expect(loaded).toEqual(w);
    run(w, 100);
    expect(f.ships).toBe(5);
    expect(f.hp).toBe(1500);
  });
  it("待機中の損傷艦隊は整備を優先。出港すると補充の進捗を持ち出せない", () => {
    const w = world(),
      f = w.fleets[0]!;
    w.campaign!.colonies[0]!.facility = "dock";
    damage(f);
    expect(builtinAiCommands(w, 0).some((o) => o.command.fleetId === 0)).toBe(false);
    run(w, 50);
    expect(f.refit?.ticks).toBe(50);
    const hp = f.hp;
    run(w, 75, [{ faction: 0, command: { type: "moveFleet", fleetId: 0, target: 1, mode: "lane" } }]);
    expect(f.hp).toBe(hp);
    expect(f.refit).toBeUndefined();
    expect(f.ships).toBe(3);
  });
  it("造船所の交戦中・占領中・全滅後は修理・補充を行わない", () => {
    const w = world(),
      f = w.fleets[0]!,
      foe = w.fleets[2]!;
    w.campaign!.colonies[0]!.facility = "dock";
    damage(f);
    run(w, 80);
    w.fleets[1]!.atSystem = null;
    w.fleets[1]!.position = { x: 0, y: -300 };
    foe.position = { ...f.position };
    foe.atSystem = 0;
    const hp = f.hp;
    const during = run(w, 25);
    expect(f.hp).toBeLessThan(hp);
    expect(during.some((e) => ["repaired", "reinforced"].includes(e.type))).toBe(false);
    expect(f.refit?.ticks).toBe(80);
    run(w, 500);
    expect(f.destroyed).toBe(true);
    expect(f.ships).toBe(0);
    expect(f.refit).toBeUndefined();
  });
});
