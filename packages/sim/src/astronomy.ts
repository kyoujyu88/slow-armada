import { createRng, nextInt } from "./rng.js";
import type { Planet, StarClass, StarSystem } from "./types.js";

type Composition = Pick<StarSystem, "star" | "planets">;
type Profile = readonly [StarClass, number, number];

// 恒星の色は個々の星系の目印。両端の母星と、対になる進出先は同じ生産条件にする。
const frontier: readonly Profile[] = [
  ["G", 2, 3],
  ["B", 3, 2],
  ["F", 2, 4],
  ["M", 1, 5],
  ["A", 3, 3],
  ["A", 3, 3],
  ["G", 1, 5],
  ["F", 3, 2],
  ["B", 2, 4],
  ["K", 2, 3],
];
const classes = ["G", "K", "F", "A", "M", "B"] as const;
const fertile = ["ocean", "forest", "archipelago"] as const;
const ores = ["desert", "ammonia", "ice", "volcanic", "gas", "rock"] as const;

/** 内側から並ぶ惑星。地形生成用乱数を消費せず、旧版の星図とセーブでも同じ構成を再現する。 */
export function systemBodies(seed: number, id: number, preset = false, home = false): Composition {
  const rng = createRng((preset ? 20261211 : seed) ^ Math.imul(id + 1, 0x9e3779b1));
  const [star, habitable, resource] = (preset ? frontier[id] : undefined) ?? [
    classes[nextInt(rng, classes.length)]!,
    home ? 2 : 1 + nextInt(rng, 3),
    home ? 3 : 2 + nextInt(rng, 4),
  ];
  const planets: Planet[] = [];
  const inner = 1 + nextInt(rng, Math.min(2, resource - 1));
  const first = nextInt(rng, fertile.length);
  const offset = nextInt(rng, ores.length);
  for (let n = 0; n < habitable + resource; n++) {
    if (n >= inner && n < inner + habitable) {
      planets.push({ kind: "habitable", surface: fertile[(first + n - inner) % fertile.length]! });
    } else {
      const i = n < inner ? n : n - habitable;
      planets.push({ kind: "resource", surface: ores[(offset + i) % ores.length]! });
    }
  }
  return { star, planets };
}

/** 10秒ごとの施設単体の効果。交易港だけは開通中の1航路あたり。研究ボーナスは別計算。 */
export function systemYield(s: Pick<StarSystem, "planets">) {
  let habitable = 0;
  for (const p of s.planets) if (p.kind === "habitable") habitable++;
  const resource = s.planets.length - habitable;
  return {
    habitable,
    resource,
    mineCredits: 10 + (resource - 3) * 3,
    minePoints: resource >= 5 ? 2 : 1,
    research: habitable + 2,
    routeCredits: 2 * (habitable + 1),
    routePoints: habitable + 1,
  };
}
