import {
  PLACEHOLDER,
  builtinAiCommands,
  createWorld,
  defaultUniverseConfig,
  dist,
  fleetStatus,
  isVisibleTo,
  retreatTarget,
  step,
  type FactionId,
  type Fleet,
  type FleetId,
  type IssuedCommand,
  type SimEvent,
  type Vec2,
  type WorldState,
} from "@slow-armada/sim";
import { LlmAdmiral, createLlmClient, type LlmProvider } from "@slow-armada/mcp";
import { SimClock } from "./clock.js";
import { Renderer } from "./render.js";

/**
 * 最初に遊べる範囲: 人間（勢力0）対 敵（勢力1）。
 * 敵の提督は、URL に llm と model を付けるとローカルLLM、付けなければ内蔵AI。
 * ローカルLLMにつながらない・返事が壊れているときは、内蔵AIで続ける。
 *   例: ?llm=ollama&model=qwen3:8b
 *       ?llm=openai&llmUrl=http://localhost:8080&model=任意の名前（llama.cpp の llama-server、LM Studio など）
 *       think=0 を付けると、Ollama の考えるモデルに考える手順を使わせない
 */
const HUMAN: FactionId = 0;
const AI: FactionId = 1;
const TICK_MS = 1000 / PLACEHOLDER.ticksPerSecond;
const SPEEDS = [1, 2, 4];
const PICK_FLEET = 24;
const PICK_SYSTEM = 34;

const params = new URLSearchParams(location.search);
const seedParam = Number(params.get("seed"));
// 仮の種。宇宙作成画面ができたら選べるようにする
const SEED = Number.isInteger(seedParam) && params.has("seed") ? seedParam : 20261211;

const world = createWorld(defaultUniverseConfig(SEED));
const admiral = makeAdmiral(params);

function makeAdmiral(p: URLSearchParams): LlmAdmiral | null {
  const provider = p.get("llm");
  const model = p.get("model");
  if (provider !== "ollama" && provider !== "openai") return null;
  if (!model) return null;
  const think = p.get("think");
  const client = createLlmClient({
    provider: provider satisfies LlmProvider,
    model,
    ...(p.get("llmUrl") ? { baseUrl: p.get("llmUrl")! } : {}),
    ...(think === "0" ? { think: false } : think === "1" ? { think: true } : {}),
    fetch: (url, init) => window.fetch(url, init as RequestInit),
  });
  return new LlmAdmiral(AI, client);
}
const view = document.getElementById("view")!;
const hud = document.getElementById("hud")!;
const log = document.getElementById("log")!;
const banner = document.getElementById("banner")!;
const renderer = new Renderer(view, world, HUMAN);
const clock = new SimClock(TICK_MS);

let selected: FleetId | null = world.fleets.find((f) => f.owner === HUMAN)?.id ?? null;
let pending: IssuedCommand[] = [];
let previous = new Map<FleetId, Vec2>();
let lastEvents: SimEvent[] = [];
const logLines: string[] = [];

// タブが裏にある間は止める（戻ったときに一気に進めない）
document.addEventListener("visibilitychange", () => clock.setHidden(document.hidden));
clock.setHidden(document.hidden);

function fleetName(state: WorldState, fleet: Fleet): string {
  const index = state.fleets.filter((f) => f.owner === fleet.owner && f.id <= fleet.id).length;
  const faction = fleet.owner === HUMAN ? "自軍" : "敵";
  return `${faction}第${index}艦隊`;
}

function systemName(id: number): string {
  return world.systems[id]?.name ?? "?";
}

const STATUS_TEXT = {
  idle: "待機",
  moving: "移動中",
  combat: "交戦中",
  charging: "撤退のため中",
  hyperspace: "超空間で撤退中",
  destroyed: "全滅",
} as const;

const REJECT_TEXT: Record<string, string> = {
  notInCombat: "撃ち合っていないので撤退できません",
  darkSpace: "暗黒空間の中では超空間航行が使えません",
  noRetreatTarget: "撤退先になる自分の星系がありません",
  alreadyRetreating: "もう撤退を始めています",
  retreating: "撤退中は命令を変えられません",
  noRoute: "そこへの道がありません",
  destroyed: "その艦隊はもうありません",
};

function addLog(text: string): void {
  const sec = Math.floor(world.tick / PLACEHOLDER.ticksPerSecond);
  logLines.unshift(`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")} ${text}`);
  logLines.length = Math.min(logLines.length, 8);
  log.textContent = logLines.join("\n");
}

/** 自軍から見て伝える出来事だけを、短い文にする。 */
function describe(e: SimEvent): string | null {
  const fleet = "fleetId" in e ? world.fleets[e.fleetId] : undefined;
  const visible = fleet ? fleet.owner === HUMAN || isVisibleTo(world, fleet, HUMAN) || fleet.destroyed : true;
  switch (e.type) {
    case "commandRejected":
      return fleet?.owner === HUMAN ? `命令を受け付けませんでした: ${REJECT_TEXT[e.reason] ?? e.reason}` : null;
    case "fleetArrived":
      return fleet?.owner === HUMAN ? `${fleetName(world, fleet)}が${systemName(e.systemId)}に着きました` : null;
    case "combatStarted":
      return fleet && visible ? `${fleetName(world, fleet)}が交戦を始めました` : null;
    case "fleetDestroyed":
      return fleet ? `${fleetName(world, fleet)}が全滅しました` : null;
    case "retreatStarted":
      return fleet && visible ? `${fleetName(world, fleet)}が撤退のためを始めました` : null;
    case "retreatJumped":
      return fleet && visible ? `${fleetName(world, fleet)}が超空間へ跳びました` : null;
    case "retreatCancelled":
      return fleet?.owner === HUMAN ? `${fleetName(world, fleet)}は撤退先がなくなり、戦い続けます` : null;
    case "retreatArrived":
      return fleet?.owner === HUMAN ? `${fleetName(world, fleet)}が${systemName(e.systemId)}へ撤退しました` : null;
    case "systemCaptured":
      return e.faction === HUMAN
        ? `${systemName(e.systemId)}を奪いました`
        : e.from === HUMAN
          ? `${systemName(e.systemId)}を奪われました`
          : `敵が${systemName(e.systemId)}を取りました`;
    case "factionDefeated":
      return null;
    case "matchEnded":
      return e.winner === HUMAN ? "勝利しました" : e.winner === null ? "引き分けです" : "敗北しました";
  }
}

function issue(command: IssuedCommand["command"]): void {
  pending.push({ faction: HUMAN, command });
}

view.addEventListener("click", (ev) => {
  if (world.result) return;
  const p = renderer.screenToWorld(ev.clientX, ev.clientY);
  let best: FleetId | null = null;
  let bestD = PICK_FLEET;
  for (const [id, pos] of renderer.drawnFleets) {
    if (world.fleets[id]?.owner !== HUMAN) continue;
    const d = dist(p, pos);
    if (d < bestD) {
      best = id;
      bestD = d;
    }
  }
  if (best !== null) {
    selected = best;
    return;
  }
  if (selected === null) return;
  let target: number | null = null;
  let targetD = PICK_SYSTEM;
  for (const s of world.systems) {
    const d = dist(p, s.position);
    if (d < targetD) {
      target = s.id;
      targetD = d;
    }
  }
  if (target === null) return;
  issue({ type: "moveFleet", fleetId: selected, target, mode: ev.shiftKey ? "normal" : "lane" });
});

window.addEventListener("keydown", (ev) => {
  if (ev.key === " ") {
    clock.togglePause();
    ev.preventDefault();
    return;
  }
  const speedIndex = ["1", "2", "3"].indexOf(ev.key);
  if (speedIndex >= 0) {
    clock.speed = SPEEDS[speedIndex]!;
    return;
  }
  if (ev.key === "Tab") {
    const mine = world.fleets.filter((f) => f.owner === HUMAN && !f.destroyed);
    if (mine.length > 0) {
      const i = mine.findIndex((f) => f.id === selected);
      selected = mine[(i + 1) % mine.length]!.id;
    }
    ev.preventDefault();
    return;
  }
  if (ev.key === "n" || ev.key === "N") {
    const next = Math.floor(Math.random() * 1_000_000);
    params.set("seed", String(next)); // ローカルLLMの指定はそのまま残す
    location.search = params.toString();
    return;
  }
  if (selected === null || world.result) return;
  if (ev.key === "r" || ev.key === "R") issue({ type: "retreat", fleetId: selected });
  if (ev.key === "h" || ev.key === "H") issue({ type: "hold", fleetId: selected });
});

function hudText(): string {
  const lines: string[] = [];
  const sec = Math.floor(world.tick / PLACEHOLDER.ticksPerSecond);
  const state = clock.userPaused ? "一時停止中" : `${clock.speed}倍`;
  lines.push(`経過 ${Math.floor(sec / 60)}分${sec % 60}秒（${state}）  種 ${SEED}`);
  const mineSystems = world.systems.filter((s) => s.owner === HUMAN).length;
  const theirSystems = world.systems.filter((s) => s.owner === AI).length;
  lines.push(`星系: 自軍 ${mineSystems} / 敵 ${theirSystems} / 全 ${world.systems.length}`);
  lines.push(`敵の提督: ${admiralText()}`);
  lines.push("");
  for (const f of world.fleets.filter((x) => x.owner === HUMAN)) {
    const mark = f.id === selected ? "▶ " : "  ";
    const status = fleetStatus(f);
    let where = "";
    if (f.atSystem !== null) where = ` ${systemName(f.atSystem)}`;
    else if (f.order.kind === "move") where = ` → ${systemName(f.order.target)}`;
    let extra = "";
    if (f.retreat?.phase === "charging") {
      const to = retreatTarget(world, f);
      extra = `（あと${Math.ceil(f.retreat.remaining / PLACEHOLDER.ticksPerSecond)}秒、${to ? to.name : "撤退先なし"}へ）`;
    }
    if (f.atSystem !== null) {
      const cap = world.systems[f.atSystem]?.capture;
      if (cap && cap.faction === HUMAN) {
        extra = `（奪っている ${Math.floor((cap.ticks / PLACEHOLDER.captureTicks) * 100)}%）`;
      }
    }
    lines.push(
      `${mark}${fleetName(world, f)} ${f.ships}隻 ${STATUS_TEXT[status]}${status === "destroyed" ? "" : where}${extra}`,
    );
  }
  const danger = world.systems.filter((s) => s.owner === HUMAN && s.capture && s.capture.faction !== HUMAN);
  if (danger.length > 0) {
    lines.push("");
    lines.push(`奪われかけている星系: ${danger.map((s) => s.name).join("、")}`);
  }
  if (clock.lostMs > 0) lines.push(`（処理が追いつかず、${Math.round(clock.lostMs / 1000)}秒分進めていません）`);
  return lines.join("\n");
}

function admiralText(): string {
  if (!admiral) return "内蔵AI";
  const st = admiral.status();
  if (st.mode === "fallback") return `内蔵AI（${st.reason ?? "ローカルLLMが使えない"}ため。${st.label}）`;
  return `ローカルLLM（${st.label}${st.inFlight > 0 ? "、考え中" : ""}）`;
}

function frame(now: number): void {
  const steps = clock.advance(now);
  for (let i = 0; i < steps && !world.result; i++) {
    previous = new Map(world.fleets.map((f) => [f.id, { ...f.position }]));
    const enemy = admiral ? admiral.tick(world, lastEvents) : builtinAiCommands(world, AI);
    const commands = [...pending, ...enemy];
    pending = [];
    const events = step(world, commands);
    lastEvents = events;
    for (const e of events) {
      const text = describe(e);
      if (text) addLog(text);
    }
    for (const note of admiral?.takeNotes() ?? []) addLog(note);
  }
  if (selected !== null && world.fleets[selected]?.destroyed) {
    selected = world.fleets.find((f) => f.owner === HUMAN && !f.destroyed)?.id ?? null;
  }

  renderer.draw(world, previous, clock.alpha, selected, now);
  hud.textContent = hudText();
  if (world.result) {
    const w = world.result.winner;
    banner.textContent = `${w === HUMAN ? "勝利" : w === null ? "引き分け" : "敗北"}　N キーで新しい宇宙`;
    banner.hidden = false;
  }
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
