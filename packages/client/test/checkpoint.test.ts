import { it, expect, describe } from "vitest";
import {
  createWorld,
  defaultUniverseConfig,
  builtinAiCommands,
  governorOrders,
  governorResearch,
  step,
} from "@slow-armada/sim";
import { drillSetup, stageDrill, evaluateDrill, battleReport } from "../src/drills.js";
import { decodeSave, type Save, type Setup } from "../src/checkpoint.js";

function planned(random = false): Save {
  const setup: Setup = {
    ...defaultUniverseConfig(419),
    map: random ? "random" : "frontier",
    speed: 0.1,
    systemCount: random ? 14 : 10,
    victory: "score",
    goal: 300,
  };
  return {
    version: 2,
    setup,
    world: createWorld(setup),
    selected: 0,
    tab: "fleet",
    log: [{ tick: 0, tone: "good", text: "出航を予約" }],
    governor: false,
    delegated: [1],
    pending: [{ type: "sail", fleetId: 0, point: { x: 12, y: 49 }, waypoints: [{ x: 60, y: 101 }] }],
    builds: [],
    mode: "normal",
    target: { x: 45, y: 123 },
    waypoints: [{ x: 0, y: 0 }],
    research: { field: "drive", faction: 0 },
  };
}

describe("作戦記録の読み込み", () => {
  it.each([false, true])("小数倍速と経由地のある命令を含む記録を復元（自動生成 %s）", (random) => {
    const data = planned(random);
    expect(decodeSave(JSON.stringify(data))).toEqual(data);
  });
  it("交戦・撤退・壊滅を含むプレイ途中の自動保存を最後まで再開できる", () => {
    const data = planned(),
      w = data.world;
    data.pending = [];
    data.research = null;
    const ids = [0, 1];
    for (let i = 0; i < 5000 && !w.result; i++) {
      step(
        w,
        ids.flatMap((id) => builtinAiCommands(w, id)),
        ids.flatMap((id) => governorOrders(w, id)),
        ids.flatMap((id) => governorResearch(w, id)),
      );
      if (w.result) break;
      data.selected = w.fleets.find((f) => f.owner === 0 && !f.destroyed)!.id;
      if (i % 51 === 0) expect(decodeSave(JSON.stringify(data))).toEqual(data);
    }
    expect(w.result).not.toBeNull();
    expect(() => decodeSave(JSON.stringify(data))).toThrow();
  });
  it.each([false, true])("旧版の艦数と端数の耐久・星図を維持して個艦と惑星を補う（自動生成 %s）", (random) => {
    const data = planned(random);
    data.version = 1;
    const active = data.world.fleets[0]!;
    active.ships = 3;
    active.hp = 612.625;
    const archived = JSON.stringify(data, (key, value) =>
      ["units", "refit", "star", "planets"].includes(key) ? undefined : value,
    );
    const save = decodeSave(archived);
    expect(save.version).toBe(2);
    expect(save.world.systems).toEqual(data.world.systems);
    expect(save.world.fleets[0]!.units.map((s) => s.hp)).toEqual([300, 300, 12.625, 0, 0]);
    expect(save.world.fleets[0]!).toMatchObject({ hp: 612.625, ships: 3 });
    expect(decodeSave(JSON.stringify(save))).toEqual(save);
  });

  it("ミラ会戦の戦果は続行や再読込で変わらず、破損した戦果は取り込まない", () => {
    const data = planned();
    data.setup = drillSetup("battle");
    const w = (data.world = createWorld(data.setup));
    const d = (data.drill = stageDrill(w, "battle"));
    data.pending = [];
    data.research = null;
    data.delegated = [];
    do {
      const events = step(
        w,
        w.tick === d.start
          ? [0, 1].map((fleetId) => ({
              faction: 0,
              command: { type: "tactic" as const, fleetId, tactic: "shield" as const },
            }))
          : [],
      );
      d.status = evaluateDrill(d, w, events);
    } while (d.status === "active");
    expect(d.status).toBe("cleared");
    d.report = battleReport(w, d.start);
    const measured = structuredClone(d.report);
    expect(measured.fleets[0]!.tactic).toBe("shield");
    for (let i = 0; i < 10; i++) step(w, []);
    expect(decodeSave(JSON.stringify(data)).drill?.report).toEqual(measured);
    d.report.fleets[0]!.units[0]!.hp = 320;
    expect(() => decodeSave(JSON.stringify(data))).toThrow();
  });

  it.each(["escape", "refit"] as const)(
    "交戦中の射点・整備途中の進捗を再開した後も同じ経過をたどる（%s）",
    (id) => {
      const data = planned();
      data.setup = drillSetup(id);
      data.world = createWorld(data.setup);
      data.drill = stageDrill(data.world, id);
      data.pending = [];
      data.research = null;
      const w = data.world,
        f = w.fleets[0]!;
      if (id === "refit") {
        step(w, [], [{ faction: 0, systemId: f.atSystem!, facility: "dock" }]);
        for (let i = 0; i < 145; i++) step(w, []);
        expect(f.refit!.ticks).toBeGreaterThan(0);
        expect(f.ships).toBe(3);
      } else {
        for (let i = 0; i < 12; i++) step(w, []);
        expect(f.units[0]!.motion?.target).toBeTypeOf("number");
        expect(f.units[0]!.motion!.vx).not.toBe(0);
      }
      const copy = decodeSave(JSON.stringify(data)).world;
      expect(copy).toEqual(w);
      for (let i = 0; i < 210; i++) {
        expect(step(copy, [])).toEqual(step(w, []));
      }
      expect(copy).toEqual(w);
      if (id === "refit") expect(copy.fleets[0]!.hp).toBe(1500);
    },
  );
  it("交戦中の旧記録は停止状態のまま展開し、次の時刻まで射撃ダメージを加えない", () => {
    const data = planned();
    data.setup = drillSetup("escape");
    data.world = createWorld(data.setup);
    data.drill = stageDrill(data.world, "escape");
    data.version = 1;
    data.pending = [];
    data.research = null;
    const old = JSON.stringify(data, (k, v) => (["units", "star", "planets"].includes(k) ? undefined : v));
    const w = decodeSave(old).world;
    expect(w.tick).toBe(data.world.tick);
    expect(w.fleets.map((f) => f.hp)).toEqual(data.world.fleets.map((f) => f.hp));
    for (const f of w.fleets.filter((f) => f.inCombat)) {
      for (const ship of f.units)
        expect(ship.motion).toMatchObject({ vx: 0, vy: 0, target: expect.any(Number) });
    }
  });
  it("個艦の照準を自軍へ改変した記録を読み込まない", () => {
    const data = planned();
    data.setup = drillSetup("escape");
    data.world = createWorld(data.setup);
    data.drill = stageDrill(data.world, "escape");
    data.pending = [];
    data.research = null;
    expect(decodeSave(JSON.stringify(data))).toEqual(data);
    data.world.fleets[0]!.units[0]!.motion!.enemy = 1;
    expect(() => decodeSave(JSON.stringify(data))).toThrow();
  });
  it("数値・星図・経由先・命令・配列の整合性が壊れた記録を読み込まない", () => {
    const mutations: ((s: Save) => void)[] = [
      (s) => (s.world.systems[0]!.name = "<invalid>"),
      (s) => s.world.systems[0]!.planets.pop(),
      (s) => (s.world.fleets[0]!.units[1]!.hp = 20),
      (s) => (s.world.fleets[0]!.refit = { systemId: 0, ticks: 37 }),
      (s) => s.world.fleets[1]!.units.pop(),
      (s) => (s.setup.systemCount = 1000000),
      (s) => s.world.campaign!.colonies.pop(),
      (s) => (s.world.fleets[0]!.hp = -5),
      (s) => (s.target = { x: 501, y: 0 }),
      (s) => (s.pending[0]!.fleetId = 2),
      (s) => s.pending.push({ ...s.pending[0]! }),
      (s) => s.delegated.push(0),
      (s) => (s.world.fleets[0]!.disabled = 999999),
      (s) => (s.world.rng.seed = -1),
      (s) =>
        (s.world.fleets[0]!.order = {
          kind: "move",
          mode: "lane",
          target: 2,
          legs: [{ from: null, to: 2, via: "lane", started: true }],
        }),
      (s) =>
        s.builds.push(
          { faction: 0, systemId: 0, facility: "industry" },
          { faction: 0, systemId: 0, facility: "trade" },
        ),
      (s) => s.pending.push({ type: "moveFleet", fleetId: 0, mode: "lane", target: 18 }),
    ];
    for (const mutate of mutations) {
      const s = planned();
      mutate(s);
      expect(() => decodeSave(JSON.stringify(s))).toThrow();
    }
    expect(() => decodeSave(null)).toThrow();
    expect(() => decodeSave("{bad")).toThrow();
  });
});
