import { describe, it, expect } from "vitest";
import {
  createWorld,
  step,
  governorOrders,
  governorResearch,
  builtinAiCommands,
  type Command,
  hashState,
} from "@slow-armada/sim";
import {
  stageDrill,
  drillSetup,
  evaluateDrill,
  blockadePoint,
  drillLimit,
  type DrillId,
} from "../src/drills.js";
import { decodeSave, type Save } from "../src/checkpoint.js";

function scene(id: DrillId) {
  const setup = drillSetup(id);
  const w = createWorld(setup);
  const drill = stageDrill(w, id);
  const data: Save = {
    version: 2,
    setup,
    world: w,
    selected: 0,
    governor: false,
    drill,
    mode: "normal",
    delegated: [],
    target: null,
    pending: [],
    builds: [],
    log: [],
  };
  const save = decodeSave(JSON.stringify(data));
  expect(hashState(save.world)).toBe(hashState(w));
  expect(save.drill).toEqual(drill);
  return {
    w,
    drill,
    run: (orders: Command[]) => {
      while (drill.status === "active" && !w.result && w.tick <= drill.start + drillLimit) {
        const events = step(
          w,
          [...orders.map((command) => ({ faction: 0, command })), ...builtinAiCommands(w, 1)],
          governorOrders(w, 1),
          governorResearch(w, 1),
        );
        orders = [];
        expect(events.some((e) => e.type === "commandRejected")).toBe(false);
        drill.status = evaluateDrill(drill, w, events);
      }
      return drill.status;
    },
  };
}
describe("作戦演習", () => {
  it.each(["shield", "salvo"] as const)(
    "ミラ会戦は通常ルールで20隻が同時に展開し、両隊の %s で突破できる",
    (tactic) => {
      const { w, run } = scene("battle");
      expect(w.fleets.every((f) => f.atSystem === 3 && f.inCombat && f.ships === 5)).toBe(true);
      expect(w.fleets.flatMap((f) => f.units).filter((u) => u.motion?.target != null)).toHaveLength(20);
      expect(run([0, 1].map((fleetId) => ({ type: "tactic" as const, fleetId, tactic })))).toBe("cleared");
      expect(w.fleets.filter((f) => f.owner === 0 && f.ships)).toHaveLength(2);
      expect(w.fleets.filter((f) => f.owner === 1 && f.destroyed)).toHaveLength(1);
    },
  );
  it("通常航行で敵の交易線を封鎖した決算で達成する", () => {
    const { w, run } = scene("blockade");
    expect(w.fleets[0]!.order.kind).toBe("idle");
    expect(run([{ type: "sail", fleetId: 0, point: blockadePoint(w) }])).toBe("cleared");
    expect(w.tick % 100).toBe(0);
  });
  it("デネブへ跳躍して占領できる。レーンだけでは入口で止まる", () => {
    for (const mode of ["jump", "lane"] as const) {
      const { w, run } = scene("raid");
      expect(w.systems[7]!.owner).toBe(1);
      expect(run([{ type: "moveFleet", fleetId: 0, target: 7, mode }])).toBe(
        mode === "jump" ? "cleared" : "missed",
      );
    }
  });
  it("カペラ交戦中に防御と撤退を同時予約して4隻以上で帰還できる", () => {
    const { w, run } = scene("escape");
    expect(w.fleets[0]!.inCombat).toBe(true);
    expect(
      run([
        { type: "retreat", fleetId: 0 },
        { type: "tactic", fleetId: 0, tactic: "shield" },
      ]),
    ).toBe("cleared");
    expect(w.fleets[0]!.atSystem).toBe(0);
    expect(w.fleets[0]!.ships).toBeGreaterThanOrEqual(4);
  });
  it("カペラの損傷を持ち帰り、母星の造船所で修理・新造して演習を達成できる", () => {
    const { w, run } = scene("refit");
    const f = w.fleets[0]!;
    expect(f.atSystem).toBe(0);
    expect(f.ships).toBeLessThan(5);
    expect(f.hp).toBeLessThan(f.ships * 300);
    const events = step(w, [], [{ faction: 0, systemId: 0, facility: "dock" }]);
    expect(events.some((e) => e.type === "buildStarted")).toBe(true);
    expect(run([])).toBe("cleared");
    expect(f.ships).toBe(5);
    expect(f.hp).toBe(1500);
  });
  it.each(["battle", "raid", "blockade", "escape", "refit"] as const)(
    "%s で指示を出さず放置すると未達になる",
    (id) => {
      const { run } = scene(id);
      expect(run([])).toBe("missed");
    },
  );
});
