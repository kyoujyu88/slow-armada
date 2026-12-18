import { describe, expect, it } from "vitest";
import { createWorld, defaultUniverseConfig, hashState, type BuildOrder } from "@slow-armada/sim";
import { developmentForecast, nextAdvice, tradeDescription } from "../src/development.js";

function opening() {
  const w = createWorld({ ...defaultUniverseConfig(20261211), map: "frontier", victory: "score" });
  w.tick = 230;
  for (const id of [1, 2]) {
    w.systems[id]!.owner = 0;
    const fleet = w.fleets[id - 1]!;
    fleet.atSystem = id;
    fleet.position = { ...w.systems[id]!.position };
  }
  w.campaign!.colonies[0]!.facility = "industry";
  return w;
}

const port: BuildOrder = { faction: 0, systemId: 1, facility: "trade" };
const context = { orders: [], funds: 65, hasField: false, governor: false, freeFleets: [0, 1], claimed: [] };

describe("開発見込み", () => {
  it("建て替える前の施設を差し引く。現在の状態は変わらない", () => {
    const w = opening(),
      current = hashState(w);
    expect(developmentForecast(w, [], 0, "trade")).toEqual({
      credits: 2,
      economy: -1,
      research: 0,
      trade: 6,
      routes: 2,
      blocked: 0,
    });
    expect(developmentForecast(w, [], 0, "lab")).toMatchObject({ credits: -10, economy: -1, research: 4 });
    expect(hashState(w)).toBe(current);
  });
  it("工事中、予約済みの港を重複して数えない。星間経済も反映する", () => {
    const w = opening();
    w.campaign!.accounts[0]!.field = "commerce";
    w.campaign!.accounts[0]!.points.research = 12;
    expect(developmentForecast(w, [port], 0, "trade")).toMatchObject({ trade: 4, routes: 1 });
    w.campaign!.colonies[2]!.project = { facility: "trade", remaining: 30 };
    expect(tradeDescription(w, [port], 0)).toContain("重複");
    expect(developmentForecast(w, [port], 0, "trade")).toMatchObject({ trade: 0, routes: 0 });
  });
  it("両端に港がある路線は居住可能惑星が多い側の増分だけを建て替えに含める", () => {
    const w = opening();
    w.campaign!.colonies[0]!.facility = "trade";
    expect(developmentForecast(w, [], 1, "trade")).toEqual({
      routes: 0,
      trade: 1,
      credits: 2,
      economy: 0,
      research: 0,
      blocked: 0,
    });
    expect(tradeDescription(w, [], 1)).toContain("既存の航路を強化 ・ 交易 +1");
    expect(developmentForecast(w, [], 1, "lab")).toMatchObject({ research: 5 });
    expect(developmentForecast(w, [], 1, "industry")).toMatchObject({ credits: 7, economy: 1 });
    expect(developmentForecast(w, [], 2, "industry")).toMatchObject({ credits: 13, economy: 1 });
  });
  it("封鎖・隣接領なし・占領中の場合は開通すると案内しない", () => {
    const w = opening(),
      s = w.systems[1]!;
    w.fleets[2]!.atSystem = null;
    w.fleets[2]!.position = { ...s.position };
    expect(tradeDescription(w, [], 1)).toContain("封鎖");
    w.systems[0]!.owner = null;
    expect(tradeDescription(w, [], 1)).toContain("確保");
    w.systems[0]!.owner = 0;
    w.systems[0]!.capture = { faction: 1, ticks: 5 };
    expect(tradeDescription(w, [], 1)).toContain("占領");
  });
});

describe("占領後の初動ガイド", () => {
  it("交易港、2方面へ拡張、研究所、分野選択を状況に合わせて提案する", () => {
    const w = opening();
    expect(nextAdvice(w, context)).toEqual({ kind: "trade", system: 1 });
    const developing = { ...context, orders: [port], funds: 25 };
    expect(nextAdvice(w, developing)).toEqual({ kind: "expand", fleet: 0, system: 4 });
    expect(nextAdvice(w, { ...developing, freeFleets: [1], claimed: [4] })).toEqual({
      kind: "expand",
      fleet: 1,
      system: 3,
    });
    expect(nextAdvice(w, { ...developing, funds: 60 })).toEqual({ kind: "lab", system: 2 });
    const lab: BuildOrder = { facility: "lab", systemId: 2, faction: 0 };
    expect(nextAdvice(w, { ...developing, orders: [port, lab] })).toEqual({ kind: "research" });
    expect(nextAdvice(w, { ...developing, orders: [port, lab], hasField: true, freeFleets: [] })).toBeNull();
  });
  it("戦闘・委任・殲滅戦・案内期間終了後に操作を促さない", () => {
    const w = opening();
    expect(nextAdvice(w, { ...context, governor: true, freeFleets: [] })).toBeNull();
    w.fleets[0]!.inCombat = true;
    expect(nextAdvice(w, context)).toBeNull();
    w.fleets[0]!.inCombat = false;
    w.campaign!.victory = "annihilation";
    expect(nextAdvice(w, context)).toBeNull();
    w.campaign!.victory = "score";
    w.tick = 1200;
    expect(nextAdvice(w, context)).toBeNull();
  });
});
