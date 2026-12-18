import { describe, expect, it } from "vitest";
import {
  ECONOMY,
  PLACEHOLDER as P,
  createWorld,
  defaultUniverseConfig,
  forecast,
  hashState,
  income,
  step,
  systemBodies,
  systemYield,
  type TravelMode,
} from "../src/index.js";

const opening = (seed = 20261211) =>
  createWorld({
    ...defaultUniverseConfig(seed),
    map: "frontier",
    victory: "score",
  });

describe("恒星・惑星と施設", () => {
  it("全星系に恒星と居住可能惑星1〜3個・資源惑星2〜5個があり、両母星の生産条件は同じ", () => {
    const diversity = new Set<string>();
    for (const seed of [0, 1, 13, 152, 2147483647]) {
      const settings = { ...defaultUniverseConfig(seed), systemCount: 14 };
      const w = createWorld(settings);
      const clean = createWorld({ ...settings, hazards: false });
      expect(w.systems).toEqual(clean.systems);
      const [left, right] = w.factions.map((f) => systemYield(w.systems[f.home]!));
      expect(left).toEqual(right);
      for (const s of w.systems) {
        const y = systemYield(s);
        expect("MKGFAB").toContain(s.star);
        expect([1, 2, 3]).toContain(y.habitable);
        expect([2, 3, 4, 5]).toContain(y.resource);
        diversity.add([y.habitable, y.resource].join("/"));
      }
    }
    expect(diversity.size).toBeGreaterThan(6);
    expect(opening(123).systems).toEqual(opening(456).systems);
  });

  it("惑星の種類で変化する採掘・研究の予測と実際の決算が一致し、占領中は停止する", () => {
    const w = opening();
    const home = w.systems[0]!,
      site = w.campaign!.colonies[0]!;
    Object.assign(home, systemBodies(0, 3, true)); // 居住1・資源5
    site.facility = "industry";
    expect(income(w, 0)).toMatchObject({ credits: 21, points: { economy: 3 } });
    w.tick = ECONOMY.interval - 1;
    step(w);
    expect(w.campaign!.accounts[0]).toMatchObject({ credits: ECONOMY.start + 21, points: { economy: 3 } });
    site.facility = "lab";
    expect(income(w, 0).points.research).toBe(3);
    Object.assign(home, systemBodies(0, 1, true)); // 居住3・資源2
    expect(income(w, 0).points.research).toBe(5);
    w.tick = 199;
    step(w);
    expect(w.campaign!.accounts[0]!.points.research).toBe(5);
    site.facility = "industry";
    expect(income(w, 0)).toMatchObject({ credits: 12, points: { economy: 2 } });
    home.capture = { ticks: 1, faction: 1 };
    expect(income(w, 0)).toMatchObject({ credits: 0, points: { economy: 0 } });
  });

  it("両端に港がある場合は大きい港を一度だけ使い、星間経済を加算し、封鎖中は無収入", () => {
    const w = opening(),
      c = w.campaign!;
    w.systems[1]!.owner = 0;
    c.colonies[0]!.facility = "trade";
    expect(income(w, 0)).toMatchObject({ credits: 16, points: { trade: 3 } });
    c.colonies[1]!.facility = "trade";
    expect(income(w, 0)).toMatchObject({ credits: 18, points: { trade: 4 } });
    w.hyperlanes = w.hyperlanes.map(({ a, b }) => ({ a: b, b: a }));
    c.accounts[0]!.field = "commerce";
    c.accounts[0]!.points.research = 12;
    expect(income(w, 0)).toMatchObject({ credits: 22, points: { trade: 5 } });
    w.fleets[2]!.position = { x: -393, y: 54 };
    w.fleets[2]!.atSystem = null;
    expect(income(w, 0)).toMatchObject({ credits: 10, points: { trade: 0 }, routes: [] });
  });
});

describe("星間航行の速度", () => {
  it.each(["normal", "jump", "lane"] as const)(
    "%s でレーンの両端は従来の速さ、自由航行と跳躍だけ時間を延長",
    (mode: TravelMode) => {
      const w = opening(),
        f = w.fleets[0]!;
      const command = { type: "moveFleet" as const, fleetId: 0, target: 1, mode };
      const before = hashState(w);
      const expected =
        mode === "lane"
          ? 2 * Math.ceil(45 / 2) + Math.ceil((Math.hypot(174, 213) - 90) / 8)
          : mode === "normal"
            ? Math.ceil(Math.hypot(174, 213) / 1.25)
            : P.jumpChargeTicks + Math.ceil(Math.hypot(174, 213) / 3.75);
      expect(forecast(w, f, command)?.ticks).toEqual(expected);
      expect(hashState(w)).toBe(before);
      for (let t = 0; t < expected; t++) {
        expect(f.atSystem).not.toBe(1);
        step(w, t ? [] : [{ faction: 0, command }]);
      }
      expect(f.atSystem).toBe(1);
    },
  );
});
