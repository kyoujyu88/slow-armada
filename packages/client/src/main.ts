import {
  PLACEHOLDER,
  createWorld,
  defaultUniverseConfig,
  hashState,
  step,
  type IssuedCommand,
  type Vec2,
} from "@slow-armada/sim";
import { createDemoOrders } from "./demo.js";
import { Renderer } from "./render.js";

const SEED = 20261211; // 仮の種。宇宙作成画面ができたら選べるようにする
const TICK_MS = 1000 / PLACEHOLDER.ticksPerSecond;
const MAX_TICKS_PER_FRAME = 5;

const world = createWorld(defaultUniverseConfig(SEED));
const demo = createDemoOrders(world);
const view = document.getElementById("view")!;
const hud = document.getElementById("hud")!;
const renderer = new Renderer(view, world);

let pending: IssuedCommand[] = demo.initial();
let previous = new Map<number, Vec2>();
let lastHash = hashState(world);
let accumulator = 0;
let lastTime = performance.now();

function frame(now: number): void {
  accumulator += now - lastTime;
  lastTime = now;

  // 画面の速さに関係なく、核は一定の刻みで進める
  let steps = 0;
  while (accumulator >= TICK_MS && steps < MAX_TICKS_PER_FRAME) {
    previous = new Map(world.fleets.map((f) => [f.id, { ...f.position }]));
    const events = step(world, pending);
    pending = demo.react(events);
    accumulator -= TICK_MS;
    steps++;
    if (world.tick % PLACEHOLDER.ticksPerSecond === 0) lastHash = hashState(world);
  }
  if (steps === MAX_TICKS_PER_FRAME) accumulator = 0; // タブが裏にあった後などは追いつかずに捨てる

  renderer.draw(world, previous, accumulator / TICK_MS);
  hud.textContent = [
    `刻み: ${world.tick}（${PLACEHOLDER.ticksPerSecond}刻み/秒・仮）`,
    `状態の指紋: ${lastHash}`,
    ...world.fleets.map((f) => {
      const owner = world.factions[f.owner]?.name ?? "?";
      const where =
        f.atSystem !== null
          ? (world.systems[f.atSystem]?.name ?? "?")
          : f.order.kind === "moveToSystem"
            ? `→ ${world.systems[f.order.target]?.name ?? "?"}`
            : "宇宙空間";
      return `${owner} 第${f.id + 1}艦隊（${f.ships}隻）: ${where}`;
    }),
  ].join("\n");

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
