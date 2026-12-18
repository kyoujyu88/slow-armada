/**
 * 提督AIの口（「状況を見る」「命令を出す」の中身）。
 *
 * MCP の道具そのもの（サーバーとしての受け答え）はまだ作っていない。ここは道具の中で使う、
 * 核の状態から AI に見せる要約と番号付きの選べる命令を作る部分と、AI の返事を確かめて核の命令に直す部分。
 *
 * - 核（@slow-armada/sim）の公開された型と関数だけを使い、核の状態は書き換えない。
 * - 一覧ごとに識別番号をつける。古くなった一覧、別の艦隊の一覧、使い終わった一覧、
 *   今は実行できない命令は受け付けない（仕様書「AIとMCP」の案）。受け付けなかったときは、
 *   ゲーム側の既定の動き（内蔵AI）で続ける想定。
 */
import {
  commandRejectReason,
  forecast,
  PLACEHOLDER,
  totalPoints,
  dist,
  fleetStatus,
  isVisibleTo,
  lanePath,
  needsJump,
  jumpBlockedReason,
  jumping,
  hostileJammer,
  nearestSystem,
  retreatTarget,
  type Command,
  type FactionId,
  type Fleet,
  type FleetId,
  type FleetStatus,
  type IssuedCommand,
  type SystemId,
  type WorldState,
} from "@slow-armada/sim";

/** 一覧が古くなったとみなすまでの刻み数（仮の値。10刻みで1秒なので30秒）。 */
export const LIST_TTL_TICKS = 300;
/** 選べる命令のうち「星系へ向かう」の候補にする星系の数（仮）。 */
const MOVE_CANDIDATES = 3;
/** 要約に入れる近くの星系の数（仮）。 */
const NEARBY_SYSTEMS = 5;

export interface Option {
  number: number;
  /** AI に見せる短い説明。 */
  label: string;
  command: Command;
}

export interface Observation {
  /** この一覧の識別番号。「命令を出す」でそのまま答えてもらう。 */
  listId: string;
  tick: number;
  campaign?: string;
  fleet: {
    id: FleetId;
    ships: number;
    status: FleetStatus;
    /** いる場所の説明（「星系-03にいる（自分の星系）」「星系-03の近くの宇宙空間」など）。 */
    where: string;
  };
  enemies: { id: FleetId; ships: number; near: string; distance: number }[];
  systems: { id: SystemId; name: string; owner: "自分" | "敵" | "中立"; lanesTo: string[] }[];
  options: Option[];
}

export interface DecideReply {
  listId: string;
  fleetId: FleetId;
  option: number;
}

export type DecideResult =
  | { ok: true; issued: IssuedCommand }
  | {
      ok: false;
      reason: "unknownList" | "otherFleet" | "consumed" | "stale" | "unknownOption" | "notExecutable";
      detail?: string;
    };

/** 「命令を出す」の返事の形（構造化出力で返事を縛るための JSON スキーマ）。 */
export const DECIDE_REPLY_SCHEMA = {
  type: "object",
  properties: {
    listId: { type: "string" },
    fleetId: { type: "integer" },
    option: { type: "integer" },
  },
  required: ["listId", "fleetId", "option"],
  additionalProperties: false,
} as const;

interface IssuedList {
  faction: FactionId;
  fleetId: FleetId;
  tick: number;
  status: FleetStatus;
  options: Option[];
  consumed: boolean;
}

/**
 * 勢力ひとつ分の提督AIの口。一覧を出した記録を持つので、勢力ごとに一つ作る。
 * 核の状態は持たず、呼ぶたびに今の状態を渡してもらう。
 */
export class AdmiralPort {
  private readonly lists = new Map<string, IssuedList>();
  private readonly latest = new Map<FleetId, string>();
  private serial = 0;

  constructor(readonly faction: FactionId) {}

  /** 状況を見る。自分の艦隊でない、または沈んだ艦隊なら null。 */
  observe(state: WorldState, fleetId: FleetId): Observation | null {
    const fleet = state.fleets[fleetId];
    if (!fleet || fleet.owner !== this.faction || fleet.destroyed) return null;

    const options = buildOptions(state, fleet);
    this.serial += 1;
    const listId = `${this.faction}-${fleet.id}-${state.tick}-${this.serial}`;
    this.lists.set(listId, {
      faction: this.faction,
      fleetId: fleet.id,
      tick: state.tick,
      status: fleetStatus(fleet),
      options,
      consumed: false,
    });
    this.latest.set(fleet.id, listId);
    this.forgetOld(state.tick);

    return {
      listId,
      ...(state.campaign ? { campaign: campaignInfo(state, fleet) } : {}),
      tick: state.tick,
      fleet: {
        id: fleet.id,
        ships: fleet.ships,
        status: fleetStatus(fleet),
        where: describeWhere(state, fleet),
      },
      enemies: visibleEnemies(state, fleet),
      systems: nearbySystems(state, fleet),
      options,
    };
  }

  /** 命令を出す。受け付けたら核に渡す命令を返す（渡すのは呼んだ側）。 */
  decide(state: WorldState, reply: DecideReply): DecideResult {
    const list = this.lists.get(reply.listId);
    if (!list) return { ok: false, reason: "unknownList" };
    if (list.fleetId !== reply.fleetId) return { ok: false, reason: "otherFleet" };
    if (list.consumed) return { ok: false, reason: "consumed" };
    const fleet = state.fleets[list.fleetId];
    if (
      this.latest.get(list.fleetId) !== reply.listId ||
      state.tick - list.tick > LIST_TTL_TICKS ||
      !fleet ||
      fleetStatus(fleet) !== list.status
    ) {
      return { ok: false, reason: "stale" };
    }
    const option = list.options.find((o) => o.number === reply.option);
    if (!option) return { ok: false, reason: "unknownOption" };
    const issued: IssuedCommand = { faction: list.faction, command: option.command };
    const why = commandRejectReason(state, issued);
    if (why) return { ok: false, reason: "notExecutable", detail: why };
    list.consumed = true;
    return { ok: true, issued };
  }

  private forgetOld(tick: number): void {
    for (const [id, list] of this.lists) {
      if (tick - list.tick > LIST_TTL_TICKS * 2) this.lists.delete(id);
    }
  }
}

/** 小さめのモデルに渡す短い文章。 */
export function observationToText(o: Observation): string {
  const lines: string[] = [];
  if (o.campaign) lines.push(o.campaign);
  lines.push(`一覧 ${o.listId}（艦隊 ${o.fleet.id}）`);
  lines.push(`自分の艦隊: ${o.fleet.ships}隻、${STATUS_TEXT[o.fleet.status]}、${o.fleet.where}`);
  if (o.enemies.length === 0) lines.push("見えている敵艦隊: なし");
  else {
    lines.push("見えている敵艦隊:");
    for (const e of o.enemies) lines.push(`- ${e.ships}隻、${e.near}、距離 ${e.distance}`);
  }
  lines.push("近くの星系:");
  for (const s of o.systems) {
    const lanes = s.lanesTo.length > 0 ? `、レーン: ${s.lanesTo.join("・")}` : "";
    lines.push(`- ${s.name}（${s.owner}${lanes}）`);
  }
  lines.push("選べる命令:");
  for (const opt of o.options) lines.push(`${opt.number}. ${opt.label}`);
  lines.push(`答え方: {"listId":"${o.listId}","fleetId":${o.fleet.id},"option":番号}`);
  return lines.join("\n");
}

function campaignInfo(state: WorldState, fleet: Fleet) {
  const c = state.campaign!;
  const scores = c.accounts.map((a, i) => (i === fleet.owner ? "自軍" : "敵軍") + totalPoints(a.points) + "点");
  const victory = c.victory === "score" ? "目標" + c.goal + "点、" + scores.join("、") : "全艦撃破で勝利";
  const here = fleet.atSystem === null ? null : state.systems[fleet.atSystem]!;
  const capture =
    here?.capture?.faction === fleet.owner
      ? "。あと" +
        Math.ceil((PLACEHOLDER.captureTicks - here.capture.ticks) / PLACEHOLDER.ticksPerSecond) +
        "秒の駐留で占領。移動で中断"
      : "";
  return victory + "。自艦隊の耐久" + Math.ceil(fleet.hp) + "/" + c.capacity * PLACEHOLDER.shipHp + capture;
}

const STATUS_TEXT: Record<FleetStatus, string> = {
  idle: "待機中",
  moving: "移動中",
  combat: "交戦中",
  charging: "撤退のため中",
  hyperspace: "超空間で撤退中",
  destroyed: "全滅",
};

function ownerLabel(state: WorldState, faction: FactionId, id: SystemId): "自分" | "敵" | "中立" {
  const owner = state.systems[id]?.owner ?? null;
  if (owner === null) return "中立";
  return owner === faction ? "自分" : "敵";
}

function describeWhere(state: WorldState, fleet: Fleet): string {
  if (fleet.atSystem !== null) {
    const s = state.systems[fleet.atSystem]!;
    return `${s.name}にいる（${ownerLabel(state, fleet.owner, s.id)}の星系）`;
  }
  const near = nearestSystem(state, fleet.position);
  return near ? `${near.name}の近くの宇宙空間` : "宇宙空間";
}

function visibleEnemies(state: WorldState, fleet: Fleet): Observation["enemies"] {
  return state.fleets
    .filter((o) => o.owner !== fleet.owner && !o.destroyed && isVisibleTo(state, o, fleet.owner))
    .map((o) => {
      const near = o.atSystem !== null ? state.systems[o.atSystem] : nearestSystem(state, o.position);
      const where = o.atSystem !== null ? `${near?.name ?? "?"}にいる` : `${near?.name ?? "?"}の近くの宇宙空間`;
      return { id: o.id, ships: o.ships, near: where, distance: Math.round(dist(o.position, fleet.position)) };
    })
    .sort((a, b) => a.distance - b.distance || a.id - b.id)
    .slice(0, 4);
}

function nearbySystems(state: WorldState, fleet: Fleet): Observation["systems"] {
  return [...state.systems]
    .sort((a, b) => dist(a.position, fleet.position) - dist(b.position, fleet.position) || a.id - b.id)
    .slice(0, NEARBY_SYSTEMS)
    .map((s) => ({
      id: s.id,
      name: s.name,
      owner: ownerLabel(state, fleet.owner, s.id),
      lanesTo: state.hyperlanes
        .filter((l) => l.a === s.id || l.b === s.id)
        .map((l) => state.systems[l.a === s.id ? l.b : l.a]!.name),
    }));
}

/** レーンでたどる道のり（たどれなければ直線）。 */
function travelCost(state: WorldState, fleet: Fleet, target: SystemId): number {
  const start = fleet.atSystem ?? nearestSystem(state, fleet.position)?.id ?? null;
  const goal = state.systems[target]!;
  if (start === null) return dist(fleet.position, goal.position);
  const path = lanePath(state, start, target);
  if (!path) return dist(fleet.position, goal.position);
  let cost = dist(fleet.position, state.systems[start]!.position);
  let prev = start;
  for (const id of path) {
    cost += dist(state.systems[prev]!.position, state.systems[id]!.position);
    prev = id;
  }
  return cost;
}

/**
 * 選べる命令を5つ前後作る。
 * 撃ち合い中は戦術、撤退、交戦継続。
 * それ以外は、行き先の候補（奪われかけている自分の星系、敵艦隊のいる星系、近い敵や中立の星系）を
 * 星系3件までと、最寄りへの別航法、待機。
 */
function buildOptions(state: WorldState, fleet: Fleet): Option[] {
  const out: Omit<Option, "number">[] = [];
  const name = (id: SystemId) => state.systems[id]!.name;
  const faction = fleet.owner;

  if (fleet.retreat || jumping(fleet) || fleet.disabled) {
    // 撤退が始まったら取り消せないので、選べる命令はない
    return [];
  }

  if (fleet.inCombat) {
    if (state.campaign && (!fleet.tactic || fleet.tactic.ready <= state.tick)) {
      out.push({
        label: "一斉射撃（8秒間、攻撃力を60%上げる）",
        command: { type: "tactic", fleetId: fleet.id, tactic: "salvo" },
      });
      out.push({
        label: "防御シールド（8秒間、被害を65%軽減）",
        command: { type: "tactic", fleetId: fleet.id, tactic: "shield" },
      });
    }
    const to = retreatTarget(state, fleet);
    if (
      commandRejectReason(state, { faction, command: { type: "retreat", fleetId: fleet.id } }) === null &&
      to
    ) {
      out.push({
        label: `撤退する（ための後、${to.name} へ跳ぶ）`,
        command: { type: "retreat", fleetId: fleet.id },
      });
    }
    out.push({ label: "その場で戦い続ける", command: { type: "hold", fleetId: fleet.id } });
    return out.map((o, i) => ({ ...o, number: i + 1 }));
  }

  const scored: { id: SystemId; reason: string; rank: number; cost: number }[] = [];
  for (const s of state.systems) {
    if (s.id === fleet.atSystem) continue;
    const enemyHere = state.fleets.some(
      (o) => o.owner !== faction && !o.destroyed && o.atSystem === s.id && isVisibleTo(state, o, faction),
    );
    let rank: number;
    let reason: string;
    if (s.owner === faction && s.capture && s.capture.faction !== faction) {
      rank = 0;
      reason = "奪われかけている自分の星系";
    } else if (enemyHere) {
      rank = 1;
      reason = "敵艦隊がいる";
    } else if (s.owner !== faction) {
      rank = 2;
      reason = s.owner === null ? "中立の星系" : "敵の星系";
    } else {
      rank = 3;
      reason = "自分の星系";
    }
    scored.push({ id: s.id, reason, rank, cost: travelCost(state, fleet, s.id) });
  }
  scored.sort((a, b) => a.rank - b.rank || a.cost - b.cost || a.id - b.id);

  const picks = scored.filter((c) => c.rank < 3).slice(0, MOVE_CANDIDATES);
  if (picks.length === 0) picks.push(...scored.slice(0, 1));
  for (const c of picks) {
    const breach = needsJump(state, faction, c.id);
    const mode = breach ? (jumpBlockedReason(state, fleet, c.id) ? "normal" : "jump") : "lane";
    const action =
      mode === "jump" ? "超空間で侵入" : mode === "normal" ? "入口まで通常航行" : "ハイパーレーンで向かう";
    const site = state.campaign?.colonies[c.id]?.facility;
    const risk = hostileJammer(state, faction, c.id)
      ? "・ジャマーあり"
      : site === "trade"
        ? "・交易港"
        : site === "lab"
          ? "・研究所"
          : "";
    out.push({
      label: name(c.id) + " へ" + action + "（" + c.reason + risk + "）",
      command: { type: "moveFleet", fleetId: fleet.id, target: c.id, mode },
    });
  }
  const nearest = [...picks].sort((a, b) => a.cost - b.cost || a.id - b.id)[0];
  if (nearest) {
    const target = nearest.id;
    for (const mode of ["normal", "jump"] as const) {
      if (
        out.some(
          (o) => o.command.type === "moveFleet" && o.command.target === target && o.command.mode === mode,
        )
      )
        continue;
      const action =
        mode === "jump"
          ? "超空間航行で直行"
          : needsJump(state, faction, target)
            ? "入口まで通常航行"
            : "通常航行で向かう";
      out.push({
        label: name(target) + " へ" + action,
        command: { type: "moveFleet", fleetId: fleet.id, target, mode },
      });
    }
  }
  out.push({
    label: fleet.order.kind === "move" ? "止まって待機する" : "ここで待機する",
    command: { type: "hold", fleetId: fleet.id },
  });

  return out
    .filter((o) => commandRejectReason(state, { faction, command: o.command }) === null)
    .map((o, i) => {
      const plan = state.campaign && o.command.type === "moveFleet" ? forecast(state, fleet, o.command) : null;
      const label = plan
        ? o.label +
          "、約" +
          Math.ceil(plan.ticks / PLACEHOLDER.ticksPerSecond) +
          "秒" +
          (plan.gate !== null ? "、入口で停止" : "")
        : o.label;
      return { ...o, label, number: i + 1 };
    });
}
