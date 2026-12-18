import { describe, expect, it } from "vitest";
import {
  ECONOMY,
  governorResearch,
  techLevel,
  PLACEHOLDER as P,
  builtinAiCommands,
  cloneState,
  commandRejectReason,
  createCampaign,
  createWorld,
  createShips,
  defaultUniverseConfig,
  forecast,
  governorOrders,
  hashState,
  income,
  isExposed,
  isVisibleTo,
  jumping,
  step,
  type Destination,
  type IssuedCommand,
  type TravelMode,
  type WorldState,
} from "../src/index.js";
import { hold, makeWorld, run, runUntil } from "./helpers.js";

function sector() {
  const w = makeWorld({
    systems: [
      [0, 0, 0],
      [300, 0, null],
      [450, 180, 1],
    ],
    lanes: [
      [0, 1],
      [1, 2],
    ],
    fleets: [
      { owner: 0, at: 0 },
      { owner: 1, at: 2 },
    ],
  });
  w.campaign = createCampaign({ ...defaultUniverseConfig(14), systemCount: 3, victory: "score" });
  return w;
}
function to(mode: TravelMode, target = 1): Destination {
  return { type: "moveFleet", fleetId: 0, mode, target };
}
function order(command: IssuedCommand["command"]): IssuedCommand {
  return { command, faction: 0 };
}

describe("3航法と表示予測", () => {
  it.each(["normal", "lane", "jump"] as const)(
    "%s の到着予想と実際の刻みが一致し、予測では状態が変わらない",
    (mode) => {
      const w = sector();
      w.hazards = [
        { id: 0, kind: "reef", center: { x: 120, y: 0 }, radius: 60, phase: 0 },
        { id: 1, kind: "storm", center: { x: 200, y: 0 }, radius: 60, phase: 0 },
      ];
      const hash = hashState(w);
      const plan = forecast(w, w.fleets[0]!, to(mode))!;
      expect(hashState(w)).toBe(hash);
      expect(plan.wait).toBe(
        mode === "lane" ? P.stormClosedTicks - Math.ceil(P.gateDistance / P.gateSpeedPerTick) : 0,
      );
      expect(plan.reef).toBe(mode === "normal");
      run(w, plan.ticks - 1, [order(to(mode))]);
      expect(w.fleets[0]!.atSystem).not.toBe(1);
      expect(forecast(w, w.fleets[0]!)?.ticks).toBe(1);
      expect(step(w)).toContainEqual(expect.objectContaining({ type: "fleetArrived", systemId: 1 }));
    },
  );
  it("空間を通常航行で指定して停止。範囲外・非数の座標を拒否する", () => {
    const w = sector(),
      f = w.fleets[0]!;
    const command: Destination = { type: "sail", fleetId: 0, point: { x: 120, y: 80 } };
    const eta = forecast(w, f, command)!;
    run(w, eta.ticks, [order(command)]);
    expect(f.position).toEqual(command.point);
    expect(f.atSystem).toBeNull();
    expect(f.order.kind).toBe("idle");
    for (const x of [501, NaN, Infinity])
      expect(commandRejectReason(w, order({ ...command, point: { x, y: 0 } }))).toBe("outOfBounds");
  });
  it("経由地で暗礁を避け、順番どおり通過後に星系へ入る。予測・保存では経路が消えない", () => {
    const w = sector(),
      f = w.fleets[0]!;
    w.hazards = [{ id: 0, kind: "reef", center: { x: 150, y: 0 }, radius: 75, phase: 0 }];
    const waypoints = [
      { x: 80, y: 96 },
      { x: 220, y: 96 },
    ];
    const cmd = { ...to("normal"), waypoints };
    const route = forecast(w, f, cmd)!;
    expect(route.reef).toBe(false);
    expect(route.points).toEqual([f.position, ...waypoints, w.systems[1]!.position]);
    const ticks = Math.ceil(Math.hypot(80, 96) / P.normalSpeedPerTick);
    run(w, ticks, [order(cmd)]);
    expect(f.position).toEqual(waypoints[0]);
    const loaded = JSON.parse(JSON.stringify(w)) as WorldState;
    expect(forecast(w, f)!.ticks).toBe(route.ticks - ticks);
    expect(loaded).toEqual(w);
    run(w, route.ticks - ticks);
    run(loaded, route.ticks - ticks);
    expect(f.atSystem).toBe(1);
    expect(loaded).toEqual(w);
    expect(waypoints).toHaveLength(2);
  });
  it("経由地を含む通常航行は終点が空間でもよい。範囲外、過剰な数、他の航法は拒否", () => {
    const w = sector(),
      f = w.fleets[0]!,
      point = { x: 0, y: 70 },
      waypoints = [
        { x: 20, y: 0 },
        { x: 20, y: 70 },
      ];
    const cmd: Destination = { type: "sail", fleetId: 0, point, waypoints };
    const plan = forecast(w, f, cmd)!;
    expect(plan.points).toEqual([f.position, ...waypoints, point]);
    run(w, plan.ticks, [order(cmd)]);
    expect(f.position).toEqual(point);
    expect(f.atSystem).toBeNull();
    expect(commandRejectReason(w, order({ ...cmd, waypoints: [{ x: NaN, y: 1 }] }))).toBe("outOfBounds");
    expect(commandRejectReason(w, order({ ...cmd, waypoints: Array(7).fill(point) }))).toBe("tooManyPoints");
    expect(commandRejectReason(w, order({ ...to("jump"), waypoints }))).toBe("pointOnly");
    expect(commandRejectReason(w, order({ ...to("lane"), waypoints }))).toBe("pointOnly");
  });
  it("超空間の充填は中止可。跳躍中は不可視、交戦不可、再指示不可", () => {
    const w = sector(),
      f = w.fleets[0]!;
    run(w, P.jumpChargeTicks - 1, [order(to("jump"))]);
    expect(f.position).toEqual({ x: 0, y: 0 });
    expect(isExposed(f)).toBe(true);
    step(w, [hold(0, 0)]);
    expect(f.order.kind).toBe("idle");
    run(w, P.jumpChargeTicks, [order(to("jump"))]);
    expect(jumping(f)).toBe(true);
    expect(isExposed(f)).toBe(false);
    expect(isVisibleTo(w, f, 1)).toBe(false);
    expect(commandRejectReason(w, hold(0, 0))).toBe("inJump");
    expect(commandRejectReason(w, order(to("normal")))).toBe("inJump");
  });
  it("暗黒空間からの離脱と暗礁内への跳躍を拒否。通常航行は可能", () => {
    const w = sector();
    w.hazards = [{ id: 0, kind: "dark", center: { x: 0, y: 0 }, radius: 40, phase: 0 }];
    expect(commandRejectReason(w, order(to("jump")))).toBe("darkSpace");
    w.hazards = [{ id: 0, kind: "reef", center: { x: 300, y: 0 }, radius: 40, phase: 0 }];
    expect(commandRejectReason(w, order(to("jump")))).toBe("reefExit");
    expect(commandRejectReason(w, order(to("normal")))).toBeNull();
  });
  it.each(["lane", "normal"] as const)("%s で敵星系の入口へ。跳躍しない限り占領できない", (mode) => {
    const w = sector(),
      f = w.fleets[0]!;
    w.systems[1]!.owner = 1;
    const route = forecast(w, f, to(mode))!;
    expect(route.gate).toBe(1);
    run(w, route.ticks + P.captureTicks, [order(to(mode))]);
    expect(f.atSystem).toBeNull();
    expect(f.position.x).toBeCloseTo(300 - P.gateDistance);
    expect(w.systems[1]!.owner).toBe(1);
    run(w, 300, [order(to("jump"))]);
    expect(w.systems[1]!.owner).toBe(0);
  });
  it("レーン移動中の経路の上書きを拒否し、待機は次の星系で実行", () => {
    const w = sector();
    const f = w.fleets[0]!;
    run(w, Math.ceil(P.gateDistance / P.gateSpeedPerTick), [order(to("lane", 2))]);
    expect(f.position.x).toBeCloseTo(P.gateDistance);
    expect(isExposed(f)).toBe(true);
    expect(commandRejectReason(w, order(to("jump")))).toBeNull();
    step(w);
    expect(isExposed(f)).toBe(false);
    expect(commandRejectReason(w, order(to("jump")))).toBe("inLane");
    run(w, 200, [hold(0, 0)]);
    expect(w.fleets[0]!.atSystem).toBe(1);
  });
});

describe("研究分野による選択", () => {
  it("研究は進捗を消費せず、最初の効果が出るまで選択を変えられる", () => {
    const w = sector(),
      a = w.campaign!.accounts[0]!;
    const change = (field: "drive" | "commerce") => step(w, [], [], [{ faction: 0, field }]);
    w.campaign!.colonies[0]!.facility = "lab";
    change("commerce");
    run(w, 240);
    expect(a.points.research).toBe(8);
    change("drive");
    run(w, 58);
    expect(techLevel(w, 0, "drive")).toBe(1);
    expect(a.points.research).toBe(12);
    expect(change("commerce")).toContainEqual(
      expect.objectContaining({ type: "researchRejected", reason: "committed" }),
    );
    expect(a.field).toBe("drive");
    expect(governorResearch(w, 0)).toEqual([]);
    run(w, 599);
    expect(a.points.research).toBe(36);
    expect(techLevel(w, 0, "drive")).toBe(2);
  });
  it("航行工学で移動時間と予想が一致し、敵の充填時間は変わらない", () => {
    const w = sector(),
      f = w.fleets[0]!,
      a = w.campaign!.accounts[0]!;
    a.points.research = 36;
    step(w, [], [], [{ faction: 0, field: "drive" }]);
    expect(forecast(w, f, to("normal"))!.ticks).toBe(192);
    const ticks = forecast(w, f, to("jump"))!.ticks;
    expect(ticks).toBe(130);
    run(w, ticks, [order(to("jump"))]);
    expect(f.atSystem).toBe(1);
    expect(techLevel(w, 1, "drive")).toBe(0);
  });
  it("防衛工学は交戦中の損害と離脱までの時間を縮める", () => {
    const w = sector(),
      f = w.fleets[0]!,
      enemy = w.fleets[1]!;
    w.campaign!.accounts[0]!.points.research = 36;
    f.atSystem = enemy.atSystem = null;
    f.position = enemy.position = { x: 120, y: 0 };
    step(w, [], [], [{ faction: 0, field: "defense" }]);
    expect(f.hp).toBe(1495.5);
    expect(enemy.hp).toBe(1495);
    run(w, 69, [order({ type: "retreat", fleetId: 0 })]);
    expect(f.retreat?.phase).toBe("charging");
    step(w);
    expect(f.retreat?.phase).toBe("hyperspace");
  });
  it("星間経済で施設と交易路に加点され、封鎖中は交易分を失う", () => {
    const w = sector();
    w.systems[1]!.owner = 0;
    w.campaign!.colonies[0]!.facility = "trade";
    w.campaign!.accounts[0]!.points.research = 36;
    step(w, [], [], [{ faction: 0, field: "commerce" }]);
    expect(income(w, 0)).toMatchObject({ points: { economy: 3, trade: 4, research: 0 }, credits: 20 });
    w.fleets[1]!.atSystem = null;
    w.fleets[1]!.position = { x: 150, y: 0 };
    expect(income(w, 0)).toMatchObject({ points: { economy: 3, trade: 0, research: 0 }, credits: 10 });
  });
});

describe("戦術と内政", () => {
  it("ジャマー作動中は反撃も戦術も不可。解除後は防御と再使用待ち", () => {
    const w = sector(),
      f = w.fleets[0]!,
      enemy = w.fleets[1]!;
    w.campaign!.colonies[2]!.facility = "jammer";
    const plan = forecast(w, f, to("jump", 2))!;
    expect(plan.jammed).toBe(true);
    const hp = enemy.hp;
    run(w, plan.ticks, [order(to("jump", 2))]);
    const shield = order({ type: "tactic", fleetId: 0, tactic: "shield" });
    expect(commandRejectReason(w, shield)).toBe("jammed");
    run(w, P.jamTicks - 1);
    expect(enemy.hp).toBe(hp);
    const before = f.hp;
    step(w, [shield]);
    expect(commandRejectReason(w, shield)).toBe("cooldown");
    expect(before - f.hp).toBeCloseTo(5 * P.shieldDamage);
    expect(enemy.hp).toBeLessThan(hp);
  });
  it("建設費は着工時のみ。二重着工と相手の星での建設を拒否", () => {
    const w = sector(),
      c = w.campaign!,
      build = { faction: 0, systemId: 0, facility: "lab" as const };
    const events = step(w, [], [build, build, { ...build, systemId: 2 }]);
    expect(events.filter((e) => e.type === "buildRejected")).toHaveLength(2);
    expect(c.accounts[0]!.credits).toBe(ECONOMY.start - ECONOMY.costs.lab);
    run(w, ECONOMY.construction - 1);
    expect(c.colonies[0]!.facility).toBe("lab");
    expect(income(w, 0).points.research).toBe(4);
  });
  it("占領で工事は停止し、完成済みの施設だけが新所有者へ渡る", () => {
    const w = sector(),
      c = w.campaign!;
    w.systems[1]!.owner = 1;
    c.colonies[1]!.facility = "industry";
    step(w, [], [{ faction: 1, systemId: 1, facility: "lab" }]);
    const f = w.fleets[0]!;
    f.atSystem = 1;
    f.position = { ...w.systems[1]!.position };
    run(w, P.captureTicks);
    expect(c.colonies[1]).toEqual({ facility: "industry", project: null });
    expect(w.systems[1]!.owner).toBe(0);
  });
  it("両端に港があっても交易路は1本。通常航行の封鎖、離脱、嵐を反映", () => {
    const w = sector(),
      c = w.campaign!,
      enemy = w.fleets[1]!;
    w.systems[1]!.owner = 0;
    c.colonies[0]!.facility = "trade";
    c.colonies[1]!.facility = "trade";
    expect(income(w, 0).routes).toHaveLength(1);
    enemy.atSystem = null;
    enemy.position = { x: 150, y: 20 };
    expect(income(w, 0).blocked).toHaveLength(1);
    expect(income(w, 0).points.trade).toBe(0);
    enemy.position = { x: 150, y: 120 };
    expect(income(w, 0).points.trade).toBe(3);
    w.hazards = [{ id: 0, kind: "storm", center: { x: 150, y: 0 }, radius: 40, phase: 0 }];
    expect(income(w, 0).routes).toHaveLength(0);
  });
  it("造船所は生き残った艦隊を上限まで補充する", () => {
    const w = sector(),
      f = w.fleets[0]!;
    f.hp = 1199;
    f.units = createShips(5, f.hp);
    f.ships = 4;
    w.campaign!.colonies[0]!.facility = "dock";
    run(w, 100);
    expect(f.ships).toBe(5);
    run(w, 200);
    expect(f.hp).toBe(1500);
  });
  it("戦闘なしでも技術による得点で勝てる。同点到達なら引き分け", () => {
    const w = sector();
    w.campaign!.goal = 10;
    const tie = cloneState(w);
    w.campaign!.colonies[0]!.facility = "lab";
    run(w, 200);
    expect(w.result).toMatchObject({ winner: 0, by: "score" });
    runUntil(tie, (e) => e.some((x) => x.type === "matchEnded"));
    expect(tie.result).toMatchObject({ winner: null, by: "score" });
  });
  it.each(["score", "annihilation"] as const)("ミラ宙域 %s の両軍が決着でき、途中再開でも一致", (victory) => {
    const w = createWorld({ ...defaultUniverseConfig(1), map: "frontier", victory });
    const advance = (s: WorldState, n: number) => {
      for (let i = 0; i < n && !s.result; i++) {
        const events = step(
          s,
          [0, 1].flatMap((id) => builtinAiCommands(s, id)),
          [0, 1].flatMap((id) => governorOrders(s, id)),
          [0, 1].flatMap((id) => governorResearch(s, id)),
        );
        if (events.some((e) => e.type === "commandRejected" || e.type === "buildRejected"))
          throw Error("AI命令が不正");
      }
    };
    advance(w, 350);
    const saved = cloneState(w);
    advance(w, 8000);
    advance(saved, 8000);
    expect(w.result).not.toBeNull();
    expect(hashState(w)).toBe(hashState(saved));
  });
});
