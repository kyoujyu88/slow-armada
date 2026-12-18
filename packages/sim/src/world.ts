import { createShips } from "./battle.js";
import { systemBodies } from "./astronomy.js";
import { createCampaign } from "./economy.js";
import { PLACEHOLDER, placeholderFactionName, placeholderSystemName } from "./placeholders.js";
import { createRng, nextInt, type RngState } from "./rng.js";
import { distSq, segmentTouchesCircle } from "./rules.js";
import type {
  Faction,
  Fleet,
  Hazard,
  HazardKind,
  Hyperlane,
  StarSystem,
  UniverseConfig,
  WorldState,
} from "./types.js";

/** 仮置きの値で埋めた宇宙作成の設定。seed だけ選べる。 */
export function defaultUniverseConfig(seed: number): UniverseConfig {
  return {
    seed,
    systemCount: PLACEHOLDER.systemCount,
    factionCount: PLACEHOLDER.factionCount,
    fleetsPerFaction: PLACEHOLDER.fleetsPerFaction,
    shipsPerFleet: PLACEHOLDER.shipsPerFleet,
    hazards: true,
  };
}

/** 宇宙を作れなかったときの失敗（星系や母星を必要な数だけ置けないなど）。 */
export class WorldCreationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorldCreationError";
  }
}

/**
 * 設定から最初の宇宙を作る。同じ設定なら必ず同じ宇宙になる。
 * 星系や母星を必要な数だけ置けないときは、黙って小さい宇宙を作らずに WorldCreationError を投げる。
 */
export function createWorld(config: UniverseConfig): WorldState {
  if (config.factionCount < 1) throw new WorldCreationError("勢力が1つもない");
  if (config.systemCount < config.factionCount) {
    throw new WorldCreationError("星系の数が勢力の数より少ない");
  }
  const rng = createRng(config.seed);

  const preset = config.map === "frontier";
  if (preset && (config.systemCount !== 10 || config.factionCount !== 2)) {
    throw new WorldCreationError("ミラ宙域は10星系・2勢力専用");
  }
  const systems = preset ? frontierSystems() : placeSystems(config.systemCount, rng, config.seed);
  if (systems.length < config.systemCount) {
    throw new WorldCreationError(
      `星系を ${config.systemCount} 個置けなかった（置けたのは ${systems.length} 個）`,
    );
  }
  const hyperlanes = preset ? frontierLanes() : buildLanes(systems, PLACEHOLDER.shortcutLanesPerSystem);
  const homeIds = preset ? [0, 9] : pickHomes(systems, config.factionCount, rng);

  const factions: Faction[] = [];
  for (let i = 0; i < config.factionCount; i++) {
    const home = homeIds[i]!;
    factions.push({ id: i, name: placeholderFactionName(i), home, defeated: false });
    systems[home]!.owner = i;
    if (!preset) Object.assign(systems[home]!, systemBodies(config.seed, home, false, true));
  }

  const hazards = !config.hazards
    ? []
    : preset
      ? frontierHazards()
      : placeHazards(systems, hyperlanes, homeIds, rng);

  const fleets: Fleet[] = [];
  for (const faction of factions) {
    const home = systems[faction.home]!;
    for (let j = 0; j < config.fleetsPerFaction; j++) {
      fleets.push({
        id: fleets.length,
        owner: faction.id,
        ships: config.shipsPerFleet,
        units: createShips(config.shipsPerFleet),
        hp: config.shipsPerFleet * PLACEHOLDER.shipHp,
        position: { x: home.position.x, y: home.position.y },
        atSystem: home.id,
        order: { kind: "idle" },
        inCombat: false,
        retreat: null,
        destroyed: false,
      });
    }
  }

  return {
    ...(config.victory ? { campaign: createCampaign(config) } : {}),
    tick: 0,
    rng,
    factions,
    systems,
    hyperlanes,
    hazards,
    fleets,
    result: null,
  };
}

function placeSystems(count: number, rng: RngState, seed: number): StarSystem[] {
  const size = PLACEHOLDER.universeSize;
  const minDistSq = PLACEHOLDER.minSystemDistance ** 2;
  const systems: StarSystem[] = [];
  // 座標は整数にして、作る段階で小数の誤差が入らないようにする
  for (let attempt = 0; systems.length < count && attempt < count * 400; attempt++) {
    const x = nextInt(rng, size + 1) - size / 2;
    const y = nextInt(rng, size + 1) - size / 2;
    const p = { x, y };
    if (systems.some((s) => distSq(s.position, p) < minDistSq)) continue;
    const id = systems.length;
    systems.push({
      ...systemBodies(seed, id),
      id,
      name: placeholderSystemName(id),
      position: p,
      owner: null,
      capture: null,
    });
  }
  return systems;
}

/**
 * レーンを張る。まず全部の星系をつなぐ骨組み（最小全域木）を作り、
 * そこへ各星系から近い星系への近道を足す。骨組みがあるので、どの乱数でも網が途中で分かれない。
 */
export function buildLanes(systems: StarSystem[], shortcutsPerSystem: number): Hyperlane[] {
  const keys = new Set<string>();
  const lanes: Hyperlane[] = [];
  const add = (p: number, q: number): void => {
    const a = Math.min(p, q);
    const b = Math.max(p, q);
    const key = `${a}-${b}`;
    if (keys.has(key)) return;
    keys.add(key);
    lanes.push({ a, b });
  };

  // 骨組み（プリム法）。距離が同じときは id の小さい方を選んで並びを揺らさない
  const n = systems.length;
  if (n > 0) {
    const inTree = new Array<boolean>(n).fill(false);
    inTree[0] = true;
    for (let added = 1; added < n; added++) {
      let bestFrom = -1;
      let bestTo = -1;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        if (!inTree[i]) continue;
        for (let j = 0; j < n; j++) {
          if (inTree[j]) continue;
          const d = distSq(systems[i]!.position, systems[j]!.position);
          if (d < bestD || (d === bestD && (j < bestTo || (j === bestTo && i < bestFrom)))) {
            bestD = d;
            bestFrom = i;
            bestTo = j;
          }
        }
      }
      inTree[bestTo] = true;
      add(bestFrom, bestTo);
    }
  }

  // 近道
  for (const s of systems) {
    const nearest = systems
      .filter((o) => o.id !== s.id && !keys.has(Math.min(s.id, o.id) + "-" + Math.max(s.id, o.id)))
      .map((o) => ({ id: o.id, d: distSq(o.position, s.position) }))
      .sort((p, q) => p.d - q.d || p.id - q.id)
      .slice(0, shortcutsPerSystem);
    for (const o of nearest) add(s.id, o.id);
  }
  return lanes.sort((p, q) => p.a - q.a || p.b - q.b);
}

/**
 * 母星を選ぶ。
 * 2勢力以上のときは、いちばん遠く離れた2つの星系を最初の2勢力の母星にし、どちらをどの勢力にするかは乱数で決める。
 * 3勢力目からは、それまでの母星から一番遠い星系にする。1勢力だけなら乱数で選ぶ。
 *
 * 以前は「最初の勢力は乱数、次はそこから一番遠い星系」としていたが、それだと最初の勢力の母星は
 * 真ん中寄り（レーンが多く、どの星系にも近い）、次の勢力は端になりやすく、内蔵AI同士で
 * 端の側が2倍ほど勝ち越していた（種0〜499で 139勝 対 294勝）。両方を端に置くと位置の差が小さくなる。
 */
function pickHomes(systems: StarSystem[], count: number, rng: RngState): number[] {
  const homes: number[] = [];
  if (systems.length < count) {
    throw new WorldCreationError("母星にする星系が足りない");
  }
  if (count <= 0) return [];
  if (count === 1) return [nextInt(rng, systems.length)];

  let a = -1;
  let b = -1;
  let bestPair = -1;
  for (const s of systems) {
    for (const t of systems) {
      if (t.id <= s.id) continue;
      const d = distSq(s.position, t.position);
      if (d > bestPair) {
        bestPair = d;
        a = s.id;
        b = t.id;
      }
    }
  }
  if (a < 0) throw new WorldCreationError("母星にする星系が足りない");
  if (nextInt(rng, 2) === 1) homes.push(b, a);
  else homes.push(a, b);

  while (homes.length < count) {
    let best = -1;
    let bestD = -1;
    for (const s of systems) {
      if (homes.includes(s.id)) continue;
      let nearestHome = Infinity;
      for (const h of homes) nearestHome = Math.min(nearestHome, distSq(s.position, systems[h]!.position));
      if (nearestHome > bestD) {
        bestD = nearestHome;
        best = s.id;
      }
    }
    if (best < 0) throw new WorldCreationError("母星にする星系が足りない");
    homes.push(best);
  }
  return homes;
}

/** 宙域を置く。母星には重ねない。置ける場所が見つからなかった分は置かない。 */
function placeHazards(systems: StarSystem[], lanes: Hyperlane[], homeIds: number[], rng: RngState): Hazard[] {
  const plan: HazardKind[] = [];
  for (let i = 0; i < PLACEHOLDER.reefCount; i++) plan.push("reef");
  for (let i = 0; i < PLACEHOLDER.darkCount; i++) plan.push("dark");
  for (let i = 0; i < PLACEHOLDER.stormCount; i++) plan.push("storm");

  const size = PLACEHOLDER.universeSize;
  const span = PLACEHOLDER.hazardRadiusMax - PLACEHOLDER.hazardRadiusMin;
  const hazards: Hazard[] = [];
  for (const kind of plan) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const radius = PLACEHOLDER.hazardRadiusMin + nextInt(rng, span + 1);
      const center = {
        x: nextInt(rng, size + 1) - size / 2,
        y: nextInt(rng, size + 1) - size / 2,
      };
      // 母星から少し離す（母星のまわりで艦隊が身動きできなくならないように）
      const margin = radius + PLACEHOLDER.engageRange;
      const nearHome = homeIds.some((h) => distSq(systems[h]!.position, center) < margin * margin);
      if (nearHome) continue;
      // 嵐は、重なるレーンを（ほかの嵐の分も合わせて）すべて除いてもレーンの網が分かれない所にだけ置く。
      // 閉じている間もレーンでたどれる回り道が必ず残るようにするため（仕様書「宙域」の章）。
      if (kind === "storm") {
        const storms = [...hazards.filter((h) => h.kind === "storm"), { center, radius }];
        const open = lanes.filter((lane) => {
          const a = systems[lane.a]!.position;
          const b = systems[lane.b]!.position;
          return !storms.some((h) => segmentTouchesCircle(a, b, h.center, h.radius));
        });
        if (open.length === lanes.length || !isConnected(systems.length, open)) continue;
      }
      const phase = kind === "storm" ? nextInt(rng, PLACEHOLDER.stormPeriodTicks) : 0;
      hazards.push({ id: hazards.length, kind, center, radius, phase });
      break;
    }
  }
  return hazards;
}

/** レーンだけで全部の星系がつながっているか。 */
export function isConnected(count: number, lanes: readonly Hyperlane[]): boolean {
  if (count === 0) return true;
  const adj: number[][] = Array.from({ length: count }, () => []);
  for (const l of lanes) {
    adj[l.a]!.push(l.b);
    adj[l.b]!.push(l.a);
  }
  const seen = new Set<number>([0]);
  const stack = [0];
  while (stack.length > 0) {
    const v = stack.pop()!;
    for (const w of adj[v]!) {
      if (!seen.has(w)) {
        seen.add(w);
        stack.push(w);
      }
    }
  }
  return seen.size === count;
}

// 手作業で配置した初回用マップ。両母星に2方向の出口、中央に迂回可能な嵐を置く。
function frontierSystems(): StarSystem[] {
  const coords: [number, number][] = [
    [-480, -52],
    [-306, 161],
    [-265, -205],
    [-110, 6],
    [-60, 270],
    [95, -254],
    [125, 44],
    [285, 214],
    [312, -134],
    [480, 74],
  ];
  return coords.map(([x, y], id) => ({
    ...systemBodies(0, id, true),
    id,
    name: placeholderSystemName(id),
    position: { x, y },
    owner: null,
    capture: null,
  }));
}

function frontierLanes(): Hyperlane[] {
  const pairs: [number, number][] = [
    [0, 1],
    [0, 2],
    [1, 3],
    [1, 4],
    [2, 3],
    [2, 5],
    [3, 4],
    [3, 6],
    [4, 7],
    [5, 6],
    [5, 8],
    [6, 7],
    [6, 8],
    [7, 9],
    [8, 9],
  ];
  return pairs.map(([a, b]) => ({ a, b }));
}

function frontierHazards(): Hazard[] {
  return [
    { id: 0, kind: "reef", center: { x: -76, y: -187 }, radius: 88, phase: 0 },
    { id: 1, kind: "dark", center: { x: 109, y: 218 }, radius: 87, phase: 0 },
    { id: 2, kind: "storm", center: { x: 6, y: 12 }, radius: 79, phase: 168 },
  ];
}
