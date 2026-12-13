import { describe, expect, it } from "vitest";
import { PLACEHOLDER, isVisibleTo } from "../src/index.js";
import { makeWorld } from "./helpers.js";

describe("暗黒空間の見え方", () => {
  const dark = [{ kind: "dark" as const, x: 0, y: 0, r: 200 }];

  it("暗黒空間の中の艦隊は、遠くからは見えない", () => {
    const world = makeWorld({
      systems: [[0, 0, null]],
      hazards: dark,
      fleets: [{ owner: 0, pos: { x: 600, y: 0 } }, { owner: 1, pos: { x: 0, y: 0 } }],
    });
    expect(isVisibleTo(world, world.fleets[1]!, 0)).toBe(false);
    expect(isVisibleTo(world, world.fleets[0]!, 1)).toBe(false);
  });

  it("近くまで来れば見える", () => {
    const near = PLACEHOLDER.darkVisionRange - 1;
    const world = makeWorld({
      systems: [[0, 0, null]],
      hazards: dark,
      fleets: [{ owner: 0, pos: { x: near, y: 0 } }, { owner: 1, pos: { x: 0, y: 0 } }],
    });
    expect(isVisibleTo(world, world.fleets[1]!, 0)).toBe(true);
  });

  it("暗黒空間の外どうしなら、遠くても見える", () => {
    const world = makeWorld({
      systems: [[0, 0, null]],
      hazards: dark,
      fleets: [{ owner: 0, pos: { x: 600, y: 0 } }, { owner: 1, pos: { x: -600, y: 0 } }],
    });
    expect(isVisibleTo(world, world.fleets[1]!, 0)).toBe(true);
  });
});
