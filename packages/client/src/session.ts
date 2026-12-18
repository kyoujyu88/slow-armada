import {
  ECONOMY,
  MAX_WAYPOINTS,
  governorResearch,
  researchBlockedReason,
  type ResearchField,
  type ResearchOrder,
  PLACEHOLDER as P,
  buildBlockedReason,
  builtinAiCommands,
  commandRejectReason,
  createWorld,
  defaultUniverseConfig,
  dist,
  forecast,
  governorOrders,
  isVisibleTo,
  needsJump,
  step,
  totalPoints,
  type BuildOrder,
  type Command,
  type Destination,
  type Facility,
  type Fleet,
  type SimEvent,
  type TravelMode,
  type Vec2,
  type WorldState,
} from "@slow-armada/sim";
import { LlmGovernor, LlmAdmiral, createLlmClient, type LlmProvider } from "@slow-armada/mcp";
import {
  drills,
  drillSetup,
  stageDrill,
  evaluateDrill,
  battleReport,
  type Drill,
  type DrillId,
} from "./drills.js";
import { nextAdvice } from "./development.js";
import { SimClock } from "./clock.js";

import {
  autoKey,
  saveKey,
  decodeSave,
  type Entry,
  type Setup,
  type Save,
  type Target,
  type Tone,
} from "./checkpoint.js";
export { modes, speeds, saveKey, autoKey } from "./checkpoint.js";
export const modeLabel = { lane: "ハイパーレーン", jump: "超空間航行", normal: "通常航行" };
export const opponents = { balanced: "標準", trade: "通商重視", strike: "強襲" };
export const fields = { drive: "航行工学", defense: "防衛工学", commerce: "星間経済" };
export const facilities = {
  industry: "採掘基地",
  trade: "交易港",
  lab: "研究所",
  dock: "造船所",
  jammer: "ジャマー",
};
export const reasons: Record<string, string> = {
  committed: "研究成果の取得後は分野を変更できません",
  unknownFleet: "艦隊が見つかりません",
  notOwner: "自軍の艦隊を選択してください",
  destroyed: "艦隊は壊滅しました",
  retreating: "撤退中は命令できません",
  alreadyRetreating: "撤退中です",
  unknownSystem: "星系を選択してください",
  noRoute: "航路なし。敵領を迂回するか超空間航行を選択",
  notInCombat: "交戦中のみ使用可能",
  darkSpace: "暗黒空間からは跳躍できません",
  reefExit: "暗礁宙域には跳躍できません",
  noRetreatTarget: "退避できる自領がありません",
  tooManyPoints: "経由地は最大" + MAX_WAYPOINTS + "か所です",
  inLane: "レーン航行中。出口までは進路変更不可",
  inJump: "跳躍中は進路変更不可",
  jammed: "ジャマーによる機能停止中",
  inCombat: "交戦中です。離脱には撤退を選択",
  outOfBounds: "作戦範囲の外です",
  cooldown: "戦術を再準備中",
  notOwned: "自領で建設できます",
  credits: "資金が不足しています",
  building: "建設中です",
  built: "建設済みです",
  contested: "占領を受けている間は建設できません",
  pointOnly: "任意地点へは通常航行を選択",
  here: "現在地です",
};
export function duration(ticks: number) {
  const sec = Math.ceil(ticks / P.ticksPerSecond);
  return (
    Math.floor(sec / 60)
      .toString()
      .padStart(2, "0") +
    ":" +
    (sec % 60).toString().padStart(2, "0")
  );
}
export function fleetName(f: Fleet) {
  return (f.owner === 0 ? "第" : "敵第") + ((f.id % 2) + 1) + "艦隊";
}
export const seconds = (ticks: number) => Math.ceil(ticks / P.ticksPerSecond) + "秒";
export function initialSetup(params: URLSearchParams): Setup {
  const seed = Number(params.get("seed"));
  const random = params.has("seed") && Number.isSafeInteger(seed);
  return {
    ...defaultUniverseConfig(random ? seed : 20261211),
    map: random ? "random" : "frontier",
    victory: "score",
    goal: ECONOMY.goal,
    speed: 1,
  };
}

export interface Commanders {
  provider: LlmProvider;
  model: string;
  baseUrl: string;
  enemy: boolean;
  player: boolean;
  civil: boolean;
  think: "default" | "0" | "1";
}
function defaults(p: URLSearchParams): Commanders {
  const provider = p.get("llm"),
    model = p.get("model"),
    think = p.get("think");
  return {
    provider: provider === "openai" ? "openai" : "ollama",
    model: model ?? "",
    baseUrl: p.get("llmUrl") ?? "",
    enemy: !!model && (provider === "openai" || provider === "ollama"),
    player: false,
    civil: false,
    think: think === "0" || think === "1" ? think : "default",
  };
}
export function clientFor(settings: Commanders, cancel?: AbortSignal) {
  const { provider, model, baseUrl, think } = settings;
  return createLlmClient({
    provider,
    model,
    ...(baseUrl ? { baseUrl } : {}),
    ...(think === "0" ? { think: false } : think === "1" ? { think: true } : {}),
    fetch: (url, init) => {
      const options = init as RequestInit;
      if (cancel) options.signal = options.signal ? AbortSignal.any([cancel, options.signal]) : cancel;
      return window.fetch(url, { ...options, credentials: "omit", referrerPolicy: "no-referrer" });
    },
  });
}
function makeAdmiral(settings: Commanders, w: WorldState, assigned?: Set<number>) {
  const goal =
    w.campaign?.victory === "score"
      ? "経済・交易・技術の合計点か敵艦隊の殲滅で勝つ。"
      : "敵の全艦隊の撃破で勝利。";
  const mission = assigned
    ? ""
    : w.campaign?.opponent === "strike"
      ? "敵の交易港や研究所へ戦力を集めて強襲。"
      : w.campaign?.opponent === "trade"
        ? "交易路の拡大と防衛を優先。"
        : "";
  return new LlmAdmiral(
    assigned ? 0 : 1,
    clientFor(settings),
    {
      systemPrompt:
        "星系を占領し、" +
        goal +
        mission +
        "敵領へは原則超空間航行で侵入。提示された選択肢から命令を1つ選び、指定のJSONだけを返す。",
    },
    assigned,
  );
}

export class Session {
  readonly world: WorldState;
  drill: Drill | null = null;
  previousBattle: Drill | undefined;
  readonly clock = new SimClock(1000 / P.ticksPerSecond);
  commanders = defaults(new URLSearchParams(location.search));
  admiral: LlmAdmiral | null = null;
  assistant: LlmAdmiral | null = null;
  administrator: LlmGovernor | null = null;
  private explicitMode = false;
  configure(config: Commanders) {
    this.commanders = config;
    this.delegateCivil(this.governor);
    this.admiral = config.enemy ? makeAdmiral(config, this.world) : null;
    this.assistant = this.playerAdmiral();
  }
  delegateCivil(enabled: boolean) {
    this.governor = enabled;
    this.administrator =
      enabled && this.commanders.civil ? new LlmGovernor(0, clientFor(this.commanders)) : null;
  }
  private playerAdmiral() {
    return this.commanders.player && this.delegated.size
      ? makeAdmiral(this.commanders, this.world, new Set(this.delegated))
      : null;
  }
  delegate(id: number, enabled: boolean) {
    if (enabled) {
      this.pending = this.pending.filter((c) => c.fleetId !== id);
      this.delegated.add(id);
      this.clearTarget();
    } else if (!this.delegated.delete(id)) return;
    // Drop the old port and its outstanding replies, even for a rapid off/on transition.
    this.assistant = this.playerAdmiral();
  }
  setMode(mode: TravelMode) {
    this.mode = mode;
    this.explicitMode = true;
  }
  previous = new Map<number, Vec2>();
  selected = 0;
  target: Target = null;
  waypoints: Vec2[] = [];
  mode: TravelMode = "lane";
  pending: Command[] = [];
  builds: BuildOrder[] = [];
  log: Entry[] = [];
  research: ResearchOrder | null = null;
  delegated = new Set<number>();
  governor = false;
  tab: "fleet" | "civil" | "tech" = "fleet";
  colony: number;
  lastEvents: SimEvent[] = [];
  toast: Entry | null = null;
  toastUntil = 0;
  autoPause = true;
  guide = true;
  onChange = () => {};
  onCue = (_type: "order" | "combat" | "capture" | "end" | "jump" | "loss") => {};

  constructor(
    readonly setup: Setup,
    save?: Save,
  ) {
    this.world = save?.world ?? createWorld(setup);

    this.clock.speed = setup.speed;
    this.clock.togglePause();
    this.clock.setHidden(document.hidden);
    this.colony = this.world.factions[0]!.home;
    if (save) {
      this.drill = save.drill ?? null;
      this.selected = save.selected;
      this.tab = save.tab ?? "fleet";
      this.colony = save.colony ?? this.colony;
      this.log = save.log;
      this.delegated = new Set(save.delegated);
      this.governor = save.governor;
      this.pending = save.pending;
      this.builds = save.builds;
      this.research = save.research ?? null;
      this.mode = save.mode;
      this.target = save.target;
      this.waypoints = save.waypoints ?? [];
    } else {
      this.target = setup.map === "frontier" ? 1 : this.closest();
    }
    this.configure(this.commanders);
  }
  static exercise(id: DrillId) {
    const game = new Session(drillSetup(id));
    game.drill = stageDrill(game.world, id);
    game.aim(null);
    if (id === "blockade") game.setMode("normal");
    if (id === "raid") game.aim(7, "jump");
    if (id === "refit") game.tab = "civil";
    game.record("演習開始　" + drills[id].title, "gold");
    game.record(drills[id].order);
    return game;
  }
  // 初回用のミラ宙域だけで、未指示の艦隊と母星開発に近道を出す。操作は確定しない。
  get opening() {
    const w = this.world;
    if (
      this.drill ||
      !this.guide ||
      this.setup.map !== "frontier" ||
      w.tick >= 600 ||
      w.result ||
      this.mine.some((f) => f.inCombat || f.destroyed || f.retreat)
    )
      return null;
    const idle = this.mine.find(
      (f) =>
        f.atSystem === this.home &&
        f.order.kind === "idle" &&
        !this.delegated.has(f.id) &&
        !this.pending.some((c) => c.fleetId === f.id && c.type !== "hold"),
    );
    const home = this.campaign.colonies[this.home]!;
    const developed =
      !!home.project || !!home.facility || this.governor || this.builds.some((b) => b.systemId === this.home);
    const active = this.mine.filter(
      (f) =>
        f.atSystem !== this.home ||
        f.order.kind !== "idle" ||
        this.delegated.has(f.id) ||
        this.pending.some((c) => c.fleetId === f.id && c.type !== "hold"),
    ).length;
    const progress = Math.min(3, active + (developed ? 1 : 0));
    if (idle) {
      const claimed = [...this.pending, ...this.mine.map((o) => o.order)].flatMap((c) =>
        "target" in c ? [c.target] : [],
      );
      const system = [1, 2]
        .map((id) => w.systems[id]!)
        .find((s) => s.owner === null && !s.capture && !claimed.includes(s.id));
      if (system) {
        const aimed =
          this.tab === "fleet" &&
          this.selected === idle.id &&
          this.target === system.id &&
          !this.waypoints.length;
        const ready = aimed && !this.preview().reason;
        return {
          progress,
          label: ready
            ? fleetName(idle) + "を" + system.name + (this.clock.userPaused ? "へ出航予約" : "へ出航")
            : fleetName(idle) + "の目的地に" + system.name + "を選ぶ",
          fleet: idle.id,
          system: system.id,
          action: ready ? "reserve" : "select",
        };
      }
    }
    if (
      !developed &&
      !w.systems[this.home]!.capture &&
      w.systems[this.home]!.owner === 0 &&
      this.available() >= ECONOMY.costs.industry
    ) {
      const ready = this.tab === "civil" && this.colony === this.home;
      return {
        progress,
        label: ready
          ? (this.clock.userPaused ? "採掘基地を予約　資金 " : "採掘基地を建設　資金 ") + ECONOMY.costs.industry
          : "母星の開発画面を開く",
        fleet: null,
        system: this.home,
        action: ready ? "build" : "select",
      };
    }
    if (this.planning && progress === 3)
      return { progress, label: "準備完了 ・ 作戦開始", fleet: null, system: this.home, action: "start" };
    return null;
  }
  get advice() {
    if (this.drill || !this.guide || this.setup.map !== "frontier" || this.world.tick === 0) return null;
    return nextAdvice(this.projected, {
      orders: this.builds,
      funds: this.available(),
      hasField: !!(this.research || this.campaign.accounts[0]!.field),
      governor: this.governor,
      freeFleets: this.mine
        .filter((f) => !this.delegated.has(f.id) && !this.pending.some((cmd) => cmd.fleetId === f.id))
        .map((f) => f.id),
      claimed: [...this.pending, ...this.mine.map((f) => f.order)].flatMap((cmd) =>
        "target" in cmd ? [cmd.target] : [],
      ),
    });
  }
  get fleet() {
    return this.world.fleets[this.selected]!;
  }
  get campaign() {
    return this.world.campaign!;
  }
  get planning() {
    return this.world.tick === 0 && this.clock.userPaused;
  }
  get mine() {
    return this.world.fleets.filter((f) => f.owner === 0);
  }
  get activeOrder() {
    return this.pending.find((c) => c.fleetId === this.selected && c.type !== "tactic");
  }
  get home() {
    return this.world.factions[0]!.home;
  }
  score(id: number) {
    return totalPoints(this.campaign.accounts[id]!.points);
  }
  name(id: number) {
    return this.world.systems[id]!.name;
  }
  closest() {
    return (
      this.world.systems
        .filter((s) => s.owner !== 0)
        .sort((a, b) => dist(a.position, this.fleet.position) - dist(b.position, this.fleet.position))[0]?.id ??
      null
    );
  }
  destination(mode = this.mode): Destination | null {
    if (this.target === null) return null;
    const fleetId = this.selected;
    const path = this.waypoints.length ? { waypoints: this.waypoints } : {};
    if (typeof this.target === "number")
      return { type: "moveFleet", fleetId, target: this.target, mode, ...path };
    return mode === "normal" ? { type: "sail", fleetId, point: this.target, ...path } : null;
  }
  get projected(): WorldState {
    if (!this.research) return this.world;
    const accounts = this.campaign.accounts.slice();
    accounts[0] = { ...accounts[0]!, field: this.research.field };
    return { ...this.world, campaign: { ...this.campaign, accounts } };
  }
  preview(mode = this.mode) {
    const cmd = this.destination(mode);
    const reason = !cmd
      ? this.target === null
        ? "unknownSystem"
        : "pointOnly"
      : cmd.type === "moveFleet" && cmd.target === this.fleet.atSystem && !cmd.waypoints?.length
        ? "here"
        : commandRejectReason(this.world, { faction: 0, command: cmd });
    return { cmd, reason, route: cmd && !reason ? forecast(this.projected, this.fleet, cmd) : null };
  }
  select(id: number) {
    const f = this.world.fleets[id];
    if (!f || f.owner !== 0 || f.destroyed) return;
    if (this.selected !== id) {
      this.clearTarget();
      this.mode = "lane";
    }
    this.selected = id;
    this.tab = "fleet";
    this.onChange();
  }
  private clearTarget() {
    this.target = null;
    this.waypoints = [];
    this.explicitMode = false;
  }
  pin() {
    if (!this.target || typeof this.target === "number" || this.tab !== "fleet") return false;
    if (this.waypoints.length >= MAX_WAYPOINTS) {
      this.notify(reasons.tooManyPoints!, "gold");
      return false;
    }
    this.waypoints.push(this.target);
    this.target = null;
    this.mode = "normal";
    this.onChange();
    return true;
  }
  undoPoint() {
    const p = this.waypoints.pop();
    if (!p) return;
    if (this.target === null) this.target = p;
    this.onChange();
  }
  aim(target: Target, mode?: TravelMode, append = false) {
    if (this.tab === "fleet" && this.fleet.inCombat && target !== null) {
      this.notify("交戦中は戦術を選ぶか撤退してください", "gold");
      return;
    }
    if (this.world.result || this.tab === "tech") return;
    if (this.tab === "civil" && typeof target === "number") {
      this.colony = target;
      this.onChange();
      return;
    }
    if (append && this.target && typeof this.target === "object" && !this.pin()) return;
    if (target === null) this.clearTarget();
    this.target = target;
    if (this.waypoints.length) this.mode = "normal";
    else if (mode) this.mode = mode;
    else if (target !== null && typeof target !== "number") this.mode = "normal";
    else if (!this.explicitMode && typeof target === "number")
      this.mode = needsJump(this.world, 0, target) && this.preview("jump").route ? "jump" : "lane";
    this.onChange();
  }
  notify(text: string, tone: Tone = "info", record = false) {
    this.toast = { text, tone, tick: this.world.tick };
    this.toastUntil = performance.now() + 3600;
    if (record) this.record(text, tone);
    this.onChange();
  }
  record(text: string, tone: Tone = "info") {
    this.log.unshift({ text, tone, tick: this.world.tick });
    if (this.log.length > 100) this.log.pop();
  }
  dispatch(reserve = false) {
    const { cmd, reason } = this.preview();
    if (reason || !cmd) return this.notify(reasons[reason ?? "unknownSystem"]!, "gold");
    this.issue(cmd, reserve);
  }
  issue(command: Command, reserve = false) {
    if (this.world.result) return;
    const reason = commandRejectReason(this.world, { faction: 0, command });
    if (reason) return this.notify(reasons[reason] ?? reason, "gold");
    const first = !reserve && this.planning && (command.type === "moveFleet" || command.type === "sail");
    this.delegate(command.fleetId, false);
    this.explicitMode = false;
    const cancelledSalvo =
      command.type === "retreat" &&
      this.pending.some((c) => c.fleetId === command.fleetId && c.type === "tactic" && c.tactic === "salvo");
    if (
      command.type === "tactic" &&
      command.tactic === "salvo" &&
      this.pending.some((c) => c.fleetId === command.fleetId && c.type === "retreat")
    )
      return this.notify("撤退予約中は防御シールドのみ使用できます", "gold");
    this.pending = this.pending.filter((c) => {
      if (c.fleetId !== command.fleetId) return true;
      if (cancelledSalvo && c.type === "tactic" && c.tactic === "salvo") return false;
      return (c.type === "tactic") !== (command.type === "tactic");
    });
    this.pending.push(command);
    if (command.type !== "tactic") this.clearTarget();
    if (first) this.clock.togglePause();
    const label =
      command.type === "moveFleet"
        ? this.name(command.target) + "へ" + modeLabel[command.mode]
        : command.type === "hold"
          ? "待機"
          : command.type === "sail"
            ? "指定地点へ通常航行"
            : command.type === "retreat"
              ? "撤退"
              : command.tactic === "salvo"
                ? "一斉射撃"
                : "防御シールド";
    this.onCue("order");
    this.notify(
      fleetName(this.fleet) +
        "　" +
        (cancelledSalvo ? "一斉射撃を取り消し、" : "") +
        label +
        (this.clock.userPaused ? "を予約・再開で実行" : ""),
      "good",
      true,
    );
  }
  cancel(kind?: "retreat" | "tactic") {
    this.pending = this.pending.filter((c) => c.fleetId !== this.selected || (!!kind && c.type !== kind));
    this.notify((kind === "retreat" ? "撤退" : kind === "tactic" ? "戦術" : "") + "予約を取り消しました");
  }
  build(facility: Facility) {
    const order = { faction: 0, systemId: this.colony, facility };
    const reason = buildBlockedReason(this.world, order);
    if (reason) return this.notify(reasons[reason] ?? reason, "gold");
    if (this.available() < ECONOMY.costs[facility]) return this.notify(reasons.credits!, "gold");
    if (this.builds.some((b) => b.systemId === order.systemId)) return;
    this.builds.push(order);
    this.onCue("order");
    this.notify(
      this.name(this.colony) +
        "　" +
        facilities[facility] +
        (this.clock.userPaused ? "を予約・再開で着工" : "の建設を指示"),
      "good",
    );
  }
  chooseResearch(field: ResearchField) {
    const order = { faction: 0, field };
    const reason = researchBlockedReason(this.world, order);
    if (reason) return this.notify(reasons[reason] ?? reason, "gold");
    this.research = order;
    this.onCue("order");
    this.notify(fields[field] + (this.clock.userPaused ? "を予約・再開で研究開始" : "を選択"), "good");
  }
  available() {
    return this.campaign.accounts[0]!.credits - this.builds.reduce((v, b) => v + ECONOMY.costs[b.facility], 0);
  }
  advance(now: number) {
    const n = this.clock.advance(now);
    let changed = false;
    for (let i = 0; i < n && !this.world.result; i++) {
      const w = this.world;
      this.previous = new Map(w.fleets.map((f) => [f.id, { ...f.position }]));
      const enemy = this.admiral ? this.admiral.tick(w, this.lastEvents) : builtinAiCommands(w, 1);
      const auto = this.assistant
        ? this.assistant.tick(w, this.lastEvents)
        : this.delegated.size
          ? builtinAiCommands(w, 0).filter((x) => this.delegated.has(x.command.fleetId))
          : [];
      const commands = [...this.pending.map((command) => ({ command, faction: 0 })), ...auto, ...enemy];
      const builds = [...this.builds, ...governorOrders(w, 1)];
      const research = governorResearch(w, 1);
      if (this.research) research.push(this.research);
      if (this.governor && !this.builds.length && !this.research) {
        const orders = this.administrator?.tick(w);
        builds.push(...(orders?.builds ?? governorOrders(w, 0)));
        research.push(...(orders?.research ?? governorResearch(w, 0)));
      }
      this.research = null;
      this.pending = [];
      this.builds = [];
      this.lastEvents = step(w, commands, builds, research);
      changed = true;
      for (const event of this.lastEvents) this.handle(event);
      for (const msg of this.admiral?.takeNotes() ?? []) this.record("敵軍　" + msg, "gold");
      for (const msg of this.administrator?.takeNotes() ?? []) this.record(msg, "gold");
      for (const msg of this.assistant?.takeNotes() ?? []) this.record("自軍　" + msg, "gold");
      if (this.fleet.destroyed) {
        const next = this.mine.find((f) => !f.destroyed);
        if (next) this.select(next.id);
      }
      if (w.result) this.clearTarget();
      if (this.drill?.status === "active") {
        this.drill.status = evaluateDrill(this.drill, w, this.lastEvents);
        if (this.drill.status !== "active" && !w.result) {
          if (this.drill.id === "battle") this.drill.report = battleReport(w, this.drill.start);
          const ok = this.drill.status === "cleared";
          this.record(drills[this.drill.id].title + (ok ? "　演習達成" : "　演習未達"), ok ? "good" : "gold");
          this.onCue(ok ? "capture" : "loss");
          this.clock.togglePause();
          break;
        }
      }
      if (this.autoPause && !w.result) {
        const starts = this.lastEvents.flatMap((e) =>
          e.type === "combatStarted" &&
          w.fleets[e.fleetId]!.owner === 0 &&
          !w.fleets[e.fleetId]!.destroyed &&
          !this.delegated.has(e.fleetId)
            ? [e.fleetId]
            : [],
        );
        if (!starts.length) continue;
        this.clock.togglePause();
        if (!starts.includes(this.selected)) this.select(starts[0]!);
        this.clearTarget();
        this.tab = "fleet";
        this.notify(fleetName(this.fleet) + "が交戦開始　戦術を選び、再開してください", "danger");
        break;
      }
    }
    return changed;
  }
  private handle(e: SimEvent) {
    const w = this.world;
    const f = "fleetId" in e ? w.fleets[e.fleetId] : null;
    const mine = f?.owner === 0;
    const name = f ? fleetName(f) : "";
    const sys = "systemId" in e ? this.name(e.systemId) : "";
    if (f && !mine && e.type !== "fleetDestroyed" && !isVisibleTo(w, f, 0)) return;
    switch (e.type) {
      case "commandRejected":
        if (e.issued.faction === 0) this.notify(reasons[e.reason] ?? e.reason, "danger", true);
        break;
      case "researchRejected":
        if (e.faction === 0) this.notify(reasons[e.reason] ?? e.reason, "danger", true);
        break;
      case "researchChanged":
        if (e.faction === 0) this.record(fields[e.field] + "の研究を開始", "good");
        break;
      case "researchAdvanced":
        if (e.faction === 0) this.notify(fields[e.field] + "　段階 " + e.level + " 到達", "good", true);
        else this.record("敵軍が" + fields[e.field] + "の段階 " + e.level + " に到達", "danger");
        break;
      case "buildRejected":
        if (e.order.faction === 0) this.notify(reasons[e.reason] ?? e.reason, "danger", true);
        break;
      case "buildStarted":
      case "built":
        if (e.order.faction === 0)
          this.record(
            this.name(e.order.systemId) +
              "　" +
              facilities[e.order.facility] +
              (e.type === "built" ? "が完成" : "を着工"),
            "good",
          );
        break;
      case "pointReached":
        if (mine) this.record(name + " が指定地点に到着");
        break;
      case "fleetArrived":
        if (mine) this.record(name + " が" + sys + "に到着");
        break;
      case "gateReached":
        if (mine) this.notify(name + " は" + sys + "の入口で停止。超空間航行で侵入できます", "gold", true);
        break;
      case "jumpStarted":
        if (mine) {
          this.record(name + " が超空間へ移行");
          this.onCue("jump");
        }
        break;
      case "jammed":
        if (mine) this.notify(sys + "の妨害で" + name + "が" + seconds(P.jamTicks) + "停止", "danger", true);
        break;
      case "combatStarted":
        if (mine) {
          this.record(name + " が交戦開始", "danger");
          this.onCue("combat");
        }
        break;
      case "shipDestroyed":
        this.record(name + "　" + (e.slot + 1) + "番艦が沈没", mine ? "danger" : "good");
        break;
      case "repaired":
        if (mine) this.record(name + "　損傷艦の修理完了", "good");
        break;
      case "reinforced":
        if (mine)
          this.notify(name + "　" + (e.slot + 1) + "番艦を補充 ・ 現在" + f!.ships + "隻", "good", true);
        break;
      case "fleetDestroyed":
        this.notify(name + " が壊滅", mine ? "danger" : "good", true);
        break;
      case "tacticStarted":
        if (!mine) this.record(name + " が" + (e.tactic === "shield" ? "シールド展開" : "一斉射撃"), "danger");
        break;
      case "retreatStarted":
        this.record(name + " が撤退準備を開始", "gold");
        break;
      case "retreatJumped":
        if (mine) this.record(name + " が" + sys + "へ離脱");
        break;
      case "retreatArrived":
        if (mine) this.record(name + " が" + sys + "に退避");
        break;
      case "retreatCancelled":
        if (mine) this.notify(name + " は退避先を喪失", "danger", true);
        break;
      case "systemCaptured":
        this.record(
          e.faction === 0 ? sys + "を確保" : e.from === 0 ? sys + "を喪失" : "敵が" + sys + "を確保",
          e.faction === 0 ? "good" : "danger",
        );
        if (e.faction === 0) this.onCue("capture");
        break;
      case "matchEnded":
        this.onCue(e.winner === 1 ? "loss" : "end");
        break;
    }
  }
  snapshot(): Save {
    if (this.world.result) throw Error("終了した作戦です");
    return {
      version: 2,
      tab: this.tab,
      colony: this.colony,
      savedAt: Date.now(),
      drill: this.drill,
      setup: { ...this.setup, speed: this.clock.speed },
      world: this.world,
      pending: this.pending,
      builds: this.builds,
      selected: this.selected,
      log: this.log,
      delegated: [...this.delegated],
      governor: this.governor,
      mode: this.mode,
      target: this.target,
      waypoints: this.waypoints,
      research: this.research,
    };
  }
  save(automatic = false) {
    localStorage.setItem(automatic ? autoKey : saveKey, JSON.stringify(this.snapshot()));
  }
  static load(automatic = false) {
    const save = decodeSave(localStorage.getItem(automatic ? autoKey : saveKey));
    return new Session(save.setup, save);
  }
}
