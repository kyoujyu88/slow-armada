import { describe, expect, it } from "vitest";
import {
  builtinAiCommands,
  createWorld,
  defaultUniverseConfig,
  governorOrders,
  governorResearch,
  step,
  totalPoints,
  type Opponent,
  type Victory,
  type WorldState,
} from "../src/index.js";

const rules: [Opponent, Victory][] = [
  ["balanced", "score"],
  ["balanced", "annihilation"],
  ["trade", "score"],
  ["strike", "score"],
  ["strike", "annihilation"],
];

function duel(w: WorldState) {
  const sides = [0, 1];
  while (!w.result && w.tick < 9000) {
    const events = step(
      w,
      sides.flatMap((side) => builtinAiCommands(w, side)),
      sides.flatMap((side) => governorOrders(w, side)),
      sides.flatMap((side) => governorResearch(w, side)),
    );
    const invalid = events.find(
      (e) => e.type === "commandRejected" || e.type === "buildRejected" || e.type === "researchRejected",
    );
    if (invalid) throw Error(JSON.stringify(invalid));
  }
  return w.result;
}

describe("内蔵AI同士の連戦", () => {
  // 通常はミラ宙域と8・10・14星系の各1件。環境変数で自動生成の件数を増やせる。
  const count = Number(process.env["SLOW_ARMADA_SERIES"] ?? 3);
  it.each(rules)(
    "%s / %s で命令拒否や15分間の膠着を起こさない",
    (opponent, victory) => {
      expect(Number.isSafeInteger(count) && count > 0).toBe(true);
      const stats = { player: 0, cpu: 0, draw: 0, score: 0, annihilation: 0 };
      for (let seed = -1; seed < count; seed++) {
        const w = createWorld({
          ...defaultUniverseConfig(seed),
          opponent,
          victory,
          systemCount: seed < 0 ? 10 : [8, 10, 14][seed % 3]!,
          map: seed < 0 ? "frontier" : "random",
        });
        const result = duel(w);
        if (!result) throw Error("15分経過して未決着　seed=" + seed);
        stats[result.winner === 0 ? "player" : result.winner === 1 ? "cpu" : "draw"]++;
        stats[result.by!]++;
      }
      if (count > 3) console.log(opponent, victory, stats);
      expect(stats.score + stats.annihilation).toBe(count + 1);
      if (victory === "annihilation") expect(stats.score).toBe(0);
    },
    180000,
  );

  it("造船所に帰還する終盤戦で、交互の単独攻撃や最後の敵とのすれ違いを繰り返さない", () => {
    const cases: [number, Opponent][] = [
      [17, "balanced"],
      [188, "strike"],
      [263, "strike"],
      [576, "strike"],
      [2193, "balanced"],
    ];
    for (const [seed, opponent] of cases) {
      if (seed < count) continue; // 上の連戦で実行済み
      const w = createWorld({
        ...defaultUniverseConfig(seed),
        opponent,
        victory: "annihilation",
        systemCount: [8, 10, 14][seed % 3]!,
        map: "random",
      });
      expect(duel(w), opponent + " seed=" + seed).toMatchObject({ by: "annihilation" });
    }
  }, 15000);

  // 標準の300点・特殊宙域ありは上の連戦で扱う。他の作成条件を4星図で1回ずつ確認する。
  it.each(rules)(
    "%s / %s で短期・長期や特殊宙域なしでも決着する",
    (opponent, victory) => {
      const goals = victory === "score" ? [150, 300, 600] : [300];
      for (const goal of goals) {
        for (const hazards of [false, true]) {
          if (goal === 300 && hazards) continue;
          for (const chart of ["frontier", 8, 10, 14] as const) {
            const w = createWorld({
              ...defaultUniverseConfig(2147483647),
              opponent,
              victory,
              goal,
              hazards,
              systemCount: chart === "frontier" ? 10 : chart,
              map: chart === "frontier" ? "frontier" : "random",
            });
            expect(w.hazards.length > 0).toBe(hazards);
            const result = duel(w);
            expect(result, JSON.stringify({ chart, goal, hazards })).not.toBeNull();
            if (result?.by === "score") {
              expect(victory).toBe("score");
              const totals = w.campaign!.accounts.map((a) => totalPoints(a.points));
              expect(Math.max(...totals)).toBeGreaterThanOrEqual(goal);
            }
          }
        }
      }
    },
    30000,
  );

  it("強襲艦隊は2艦隊が固める拠点を避けて、無防備な交易港を狙う", () => {
    const w = createWorld({
      ...defaultUniverseConfig(0),
      opponent: "strike",
      victory: "score",
      map: "frontier",
    });
    w.tick = 450;
    w.systems[1]!.owner = 0;
    w.campaign!.colonies[0]!.facility = "lab";
    w.campaign!.colonies[1]!.facility = "trade";
    const commands = builtinAiCommands(w, 1);
    expect(commands).toHaveLength(2);
    for (const c of commands) expect(c.command).toMatchObject({ type: "moveFleet", target: 1, mode: "jump" });
  });
  it("殲滅戦で最後の艦隊が暗黒空間に停泊しても索敵して決着できる", () => {
    const w = createWorld({ ...defaultUniverseConfig(15), victory: "annihilation", map: "frontier" });
    const dark = w.hazards.find((h) => h.kind === "dark")!;
    const survivors = w.fleets.filter((f) => f.owner === 0);
    for (const f of survivors) {
      f.atSystem = null;
      f.position = { ...dark.center };
    }
    while (!w.result && w.tick < 9000)
      step(w, builtinAiCommands(w, 1), governorOrders(w, 1), governorResearch(w, 1));
    expect(w.result?.by).toBe("annihilation");
  });
});
