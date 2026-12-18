import { drillLimit, drills } from "./drills.js";
import { tradeDescription } from "./development.js";
import { scores, verdict } from "./dialogs.js";
import {
  ECONOMY,
  dockStatus,
  systemYield,
  MAX_WAYPOINTS,
  RESEARCH,
  levelFor,
  techLevel,
  PLACEHOLDER as P,
  buildBlockedReason,
  dist,
  forecast,
  income,
  isOnLane,
  isVisibleTo,
  jumping,
  needsJump,
  withinTradeRoute,
  retreatBlockedReason,
  retreatTarget,
  type Facility,
  type Fleet,
  type TravelMode,
} from "@slow-armada/sim";
import {
  duration,
  fields,
  facilities,
  fleetName,
  modes,
  modeLabel,
  reasons,
  seconds,
  speeds,
  Session,
} from "./session.js";
import { affiliation, btn, el, esc, icon, side, update } from "./ui.js";
import { sun, survey } from "./stellar.js";
import { damagedFleet, hulls, serviceAt } from "./shipyard.js";

const explain: Record<TravelMode, string> = {
  lane: "施設を経由して高速移動",
  jump: "8秒充填し、星系へ直行",
  normal: "任意地点へ移動・迎撃",
};
function fleetStatus(g: Session, f: Fleet) {
  if (f.destroyed) return "壊滅";
  if (f.disabled) return "機能停止 " + seconds(f.disabled);
  if (f.retreat) return f.retreat.phase === "charging" ? "離脱準備 " + seconds(f.retreat.remaining) : "撤退中";
  if (f.inCombat) return "交戦中";
  if (g.pending.some((c) => c.fleetId === f.id)) return "命令予約";
  if (jumping(f)) return "超空間航行";
  if (f.order.kind === "sail") return "通常航行";
  if (f.order.kind === "move") {
    const leg = f.order.legs[0]!;
    if (leg.via === "jump") return "充填 " + seconds(leg.charge ?? 0);
    if (leg.via === "lane" && !leg.started) return leg.approaching ? "入口へ接近" : "接続待ち";
    return leg.via === "lane" ? "レーン航行" : "通常航行";
  }
  if (f.atSystem !== null && g.world.systems[f.atSystem]!.capture?.faction === f.owner) return "占領中";
  const yard = dockStatus(g.world, f);
  if (yard.servicing && yard.total) return "造船所で整備中";
  return "待機中";
}

function progress(value: number, parts = 1) {
  return (
    '<div class="track">' +
    Array.from(
      { length: parts },
      (_, i) => '<i><b style="width:' + Math.max(0, Math.min(100, (value * parts - i) * 100)) + '%"></b></i>',
    ).join("") +
    "</div>"
  );
}
function locationText(g: Session, f: Fleet) {
  if (f.retreat) {
    const target =
      f.retreat.phase === "hyperspace" ? g.world.systems[f.retreat.target] : retreatTarget(g.world, f);
    return "退避先　" + (target?.name ?? "喪失");
  }
  if (f.order.kind === "move") return "→ " + g.name(f.order.target);
  if (f.order.kind === "sail") return "→ 指定地点";
  return f.atSystem === null ? "星間空間" : g.name(f.atSystem);
}

function roster(g: Session) {
  const f = g.fleet;
  const full = g.campaign.capacity * P.shipHp;
  const low = f.hp / full < 0.4;
  const active = g.delegated.has(f.id);
  const thinking = active && g.assistant?.status().inFlight;
  return `<div class="roster">${g.mine
    .map(
      (o) => `
    <button data-do="fleet-${o.id}" ${o.destroyed ? "disabled" : ""} aria-pressed="${o.id === f.id}">
      ${icon(o.inCombat ? "salvo" : "fleet", 19)}<span>${fleetName(o)}</span>
      <small class="${o.inCombat ? "danger" : ""}">${o.destroyed ? "壊滅" : o.inCombat ? "交戦" : g.delegated.has(o.id) ? "委任" : o.ships + "隻"}</small>
    </button>`,
    )
    .join("")}</div>
  <div class="portrait ${f.id === 1 ? "second" : ""}">
    <div class="serial">FLEET　0${f.id + 1}</div>
    ${btn("focus", "focus", "選択艦隊を追尾")}
    <div class="ship-title"><strong>${f.id === 0 ? "アストレア" : "オルフェウス"}</strong>
    <span class="state ${f.inCombat ? "danger" : "good"}">${fleetStatus(g, f)}</span></div>
  </div>
  <div class="condition ${low ? "danger" : ""}">
    <div class="row"><span>${icon("planet", 16)}${locationText(g, f)}</span>
    <span>耐久 <b>${Math.ceil(f.hp).toLocaleString()}</b><small> / ${full.toLocaleString()}</small></span></div>
    ${hulls(f)}
  </div>
  ${damagedFleet(g)}
  <div class="section-title"><h2>${icon(f.inCombat ? "salvo" : "target")}${f.retreat ? "撤退" : f.inCombat ? "戦闘指揮" : "航行指示"}</h2>
  ${f.inCombat ? `<button class="zoom-battle" data-do="battle" title="交戦地点を拡大・解除（B）">${icon("focus", 16)}<span>戦闘を拡大</span><span>星図へ戻る</span><kbd>B</kbd></button>` : ""}
  <button class="auto" aria-pressed="${active}" data-do="auto">${icon("ai", 15)}${active ? (thinking ? "思考中" : g.assistant?.status().mode === "llm" ? "LLM委任中" : "委任中") : "AI委任"}</button></div>`;
}
function activeTactic(f: Fleet, tick: number) {
  if (f.disabled) return "ジャマー解除まで " + seconds(f.disabled);
  if (f.retreat?.phase === "charging") return "離脱準備　残り " + seconds(f.retreat.remaining);
  if (f.tactic && f.tactic.until > tick)
    return (f.tactic.kind === "shield" ? "防御中" : "一斉射撃中") + "　残り " + seconds(f.tactic.until - tick);
  return "";
}

function battle(g: Session) {
  const f = g.fleet,
    w = g.world;
  if (f.retreat?.phase === "hyperspace") {
    const safe = w.systems[f.retreat.target]!;
    const ticks = Math.ceil(dist(f.position, safe.position) / P.hyperspaceSpeedPerTick);
    return `<div class="ongoing">${icon("jump")}${safe.name}へ退避中　あと${seconds(ticks)}</div><p class="hint">超空間に離脱しました。退避先に到着後、再び指揮できます。</p>`;
  }
  const foes = w.fleets.filter(
    (o) => o.owner !== 0 && o.inCombat && isVisibleTo(w, o, 0) && dist(o.position, f.position) <= P.engageRange,
  );
  const opponents = foes
    .map((o) => {
      const status = activeTactic(o, w.tick);
      return `<div class="opponent danger">
      <div class="row"><span>${icon("fleet")}${fleetName(o)}　${o.ships}隻</span><b>${Math.ceil(o.hp)} HP</b></div>
      ${hulls(o)}
      ${status ? `<small>${status}</small>` : ""}</div>`;
    })
    .join("");
  const wait = (f.tactic?.ready ?? 0) - w.tick;
  const queued = g.pending.find((c) => c.fleetId === f.id && c.type === "tactic");
  const retreating = g.activeOrder?.type === "retreat";
  const locked = !!f.retreat || !!f.disabled || wait > 0;
  const selected =
    queued?.type === "tactic" ? queued.tactic : f.tactic && f.tactic.until > w.tick ? f.tactic.kind : null;
  const status =
    activeTactic(f, w.tick) ||
    (queued && selected
      ? (selected === "shield" ? "防御シールド" : "一斉射撃") + "を予約中"
      : wait > 0
        ? "再使用まで " + seconds(wait)
        : "効果8秒 ・ 再使用30秒");
  const target = retreatTarget(w, f);
  const charge =
    techLevel(g.projected, f.owner, "defense") >= 2 ? RESEARCH.retreatCharge : P.retreatChargeTicks;
  const reason = retreatBlockedReason(w, f);
  const escape = f.retreat
    ? target
      ? target.name + "へ離脱準備中 ・ 移動と反撃は不可"
      : "退避先を喪失。準備完了時に再確認"
    : reason
      ? reasons[reason]
      : (retreating ? "撤退予約　" : "撤退先　") +
        target?.name +
        " ・ 準備" +
        seconds(charge) +
        "は反撃不可" +
        (target?.id === f.atSystem ? "（現在地）" : "");
  return `<div class="engagement">${opponents}</div>
    <p class="hint">${status}</p>
    ${f.retreat ? progress(1 - f.retreat.remaining / charge) : ""}
    <div class="tactics">
    ${(["salvo", "shield"] as const)
      .map(
        (k) =>
          `<button data-do="tactic-${k}" aria-pressed="${selected === k}" ${locked || (retreating && k === "salvo") ? "disabled" : ""}>${icon(k, 24)}
      <strong>${k === "salvo" ? "一斉射撃" : "防御シールド"}</strong><small>${k === "salvo" ? (retreating || f.retreat ? "撤退中は不可" : "攻撃力 +60%") : "被害 −65%"}</small></button>`,
      )
      .join("")}</div>
    <p class="hint ${retreating ? "gold" : ""}">${escape}</p>`;
}
function navigation(g: Session) {
  const f = g.fleet,
    w = g.world;
  const s = typeof g.target === "number" ? w.systems[g.target] : null;
  const planned = g.activeOrder;
  const enemy = income(w, 1);
  const point = typeof g.target === "object" ? g.target : null;
  const deny = point && enemy.routes.some((l) => withinTradeRoute(w, l, point));
  const holding = enemy.blocked.some((l) => withinTradeRoute(w, l, f.position)) && !jumping(f) && !isOnLane(f);
  const force = s
    ? w.fleets
        .filter((o) => o.atSystem === s.id && o.owner !== 0 && isVisibleTo(w, o, 0))
        .reduce((n, o) => n + o.ships, 0)
    : 0;
  const locked = f.retreat || f.disabled || jumping(f) || isOnLane(f);
  const count = g.waypoints.length;
  const target = s ? s.name : g.target ? "指定地点" : count ? "次の目的地" : "星図で目的地を選択";
  const cap = f.atSystem !== null ? w.systems[f.atSystem]!.capture : null;
  const ongoing = f.order.kind !== "idle" && !f.inCombat ? forecast(g.projected, f) : null;
  const now =
    planned?.type === "moveFleet"
      ? "予約　" + g.name(planned.target) + "へ" + modeLabel[planned.mode]
      : planned
        ? "命令を予約中"
        : cap?.faction === 0
          ? "占領完了まで " + seconds(P.captureTicks - cap.ticks)
          : ongoing
            ? "到着まで " +
              duration(ongoing.ticks) +
              (ongoing.wait ? " ・ 嵐 " + seconds(ongoing.wait) + "待ち" : "")
            : f.retreat
              ? "最寄りの自軍星系へ撤退中"
              : holding
                ? "敵の交易路を封鎖中"
                : "";
  let hint =
    s && needsJump(w, 0, s.id)
      ? "敵星系へは超空間航行で侵入"
      : g.target !== null
        ? "到着予想はゲーム内時間で表示"
        : "星系を選ぶか、空間をクリックして通常航行";
  let warning = false;
  const rows = modes
    .map((mode) => {
      const { route, reason } = g.preview(mode);
      const selected = g.mode === mode;
      const disabled = (g.target !== null && !!reason) || (count > 0 && mode !== "normal");
      let detail =
        count && mode !== "normal" ? "経由地は通常航行のみ" : disabled ? reasons[reason!] : explain[mode];
      if (!disabled && mode === "jump" && techLevel(g.projected, f.owner, "drive") >= 2)
        detail = "5秒充填し、星系へ直行";
      if (!disabled && mode === "normal" && techLevel(g.projected, f.owner, "drive"))
        detail = "航行工学 ・ 速度 +25%";
      if (route?.gate !== null && route?.gate !== undefined) detail = "敵の入口で停止・占領不可";
      if (route?.wait) detail = "嵐の待機 " + seconds(route.wait) + " を含む";
      if (route?.reef) detail = "暗礁を通過中は半速";
      if (route?.jammed) detail = "到着後、妨害で5秒間停止";
      if (selected && disabled) {
        hint = reasons[reason!] ?? "航行不可";
        warning = true;
      }
      if (selected && route) {
        if (route.gate !== null) {
          hint = g.name(route.gate) + "の入口止まり。侵入は超空間航行";
          warning = true;
        } else if (route.jammed) {
          hint = "敵ジャマーあり。到着後5秒間は無防備";
          warning = true;
        } else if (deny) {
          hint = "敵の交易路を封鎖 ・ 駐留中は交易収入を阻止";
          warning = true;
        } else if (force) {
          hint = "敵" + force + "隻が駐留中 ・ 到着時に自動交戦";
          warning = true;
        } else if (route.dark) {
          hint = "暗黒空間では視界低下・撤退不可";
          warning = true;
        } else if (s && s.owner !== 0) hint = "到着後、敵のいない状態で15秒駐留して占領";
        else if (s) hint = "自軍星系に駐留・接近した敵を迎撃";
        else hint = "指定地点で迎撃 ・ Shift＋クリックで経由地を追加";
      }
      return `<button class="mode" data-do="mode-${mode}" aria-pressed="${selected}" ${disabled ? "disabled" : ""}>
      ${icon(mode, 22)}<span><strong>${modeLabel[mode]}</strong><small>${detail}</small></span>
      <b>${route ? duration(route.ticks) : "—"}</b></button>`;
    })
    .join("");
  return `${now ? `<div class="ongoing">${icon("clock", 15)}${now}</div>` : ""}
    ${
      locked
        ? `<p class="hint">${f.disabled ? "妨害から復旧中" : f.retreat ? "撤退は中止できません" : isOnLane(f) ? "次の出口まで進路変更不可。待機で次の星系に停泊" : "超空間を航行中。到着まで進路変更不可"}</p>`
        : `
    <div class="destination">
      ${s ? sun(s) : icon("flag")}<b>${target}</b>
      ${s ? `<span class="${side(s.owner)}">${affiliation(s.owner)}</span>` : ""}
      ${count ? `<button class="pin undo" data-do="undo" title="最後の経由地を取り消す">${icon("retreat", 14)} 経由 ${count}</button>` : ""}
      ${point && count < MAX_WAYPOINTS ? `<button class="pin" data-do="pin" title="指定地点を経由地にする">${icon("plus", 14)} 経由</button>` : ""}
      ${g.target !== null || count ? btn("deselect", "close", "目的地と経由地を解除") : ""}
    </div>
    ${s ? survey(s) : ""}
    <div class="modes">${rows}</div>
    <p class="hint ${warning ? "gold" : ""}">${icon(warning ? "warning" : "flag", 15)}${hint}</p>`
    }`;
}
function actions(g: Session) {
  const f = g.fleet;
  const canRetreat = !retreatBlockedReason(g.world, f);
  const queued = g.pending.some((c) => c.fleetId === f.id);
  const { reason } = g.preview();
  const blocked = jumping(f) || f.retreat || f.disabled;
  const paused = g.clock.userPaused;
  const play =
    paused &&
    (!!f.inCombat ||
      !!blocked ||
      isOnLane(f) ||
      (g.target === null &&
        !g.waypoints.length &&
        (!g.planning || g.pending.length > 0 || g.delegated.size > 0)));
  const primary =
    g.waypoints.length && g.target === null
      ? "終点を選択"
      : play
        ? g.planning
          ? "作戦開始"
          : "再開"
        : g.planning
          ? "出航して開始"
          : paused
            ? "航行を予約"
            : "出航";
  const retreating = g.activeOrder?.type === "retreat";
  const tactic = g.pending.some((c) => c.fleetId === f.id && c.type === "tactic");
  const left =
    g.planning && !reason
      ? `<button data-do="reserve" title="時間を進めず命令を予約">${icon("clock", 15)}出航予約</button>`
      : tactic && paused
        ? `<button data-do="cancel-tactic">${icon("close")}戦術取消</button>`
        : queued && paused && !retreating
          ? `<button data-do="cancel">${icon("close")}予約取消</button>`
          : `<button data-do="hold" title="その場で待機（H）" ${blocked || f.inCombat || f.order.kind === "idle" ? "disabled" : ""}>${icon("hold", 15)}待機</button>`;
  const right =
    retreating && paused
      ? `<button data-do="cancel-retreat" class="danger">${icon("close", 16)}撤退取消</button>`
      : `<button data-do="retreat" class="${canRetreat ? "danger" : ""}" title="交戦中に撤退（R）" ${canRetreat ? "" : "disabled"}>${icon("retreat", 16)}撤退</button>`;
  return `<div class="action-row">${left}${right}</div>
    <button class="primary" data-do="${play ? "pause" : "dispatch"}" ${reason && !play ? "disabled" : ""}>${icon(play ? "play" : "normal", 18)}${primary}</button>`;
}

function exerciseButton(g: Session) {
  const d = g.drill!;
  const time = duration(Math.max(0, drillLimit - (g.world.tick - d.start)));
  const state = d.status === "active" ? time : d.status === "cleared" ? "達成" : "未達";
  const instruction = drills[d.id].task;
  return `<div class="opening drill"><button data-do="brief" title="演習の目標とヒント"><span>演習　${state}</span>${instruction}${icon("help", 14)}</button></div>`;
}
function adviceButton(g: Session, tip: NonNullable<Session["advice"]>) {
  let section: string, label: string;
  if (tip.kind === "research") {
    if (g.tab === "tech") return "";
    section = "研究";
    label = "研究する分野を選ぶ";
  } else if (tip.kind === "expand") {
    if (g.tab === "fleet" && g.selected === tip.fleet && g.target === tip.system) return "";
    section = "拡張";
    label = fleetName(g.world.fleets[tip.fleet]!) + "で" + g.name(tip.system) + "へ";
  } else {
    if (g.tab === "civil" && g.colony === tip.system) return "";
    section = "開発";
    label = g.name(tip.system) + "に" + facilities[tip.kind] + "を検討";
  }
  return `<div class="opening"><button data-do="advise" data-action="${tip.kind}" title="時間を止めて候補を表示"><span>${section}</span>${label}${icon("arrow", 14)}</button>${btn("hideguide", "close", "初動ガイドを閉じる")}</div>`;
}

function civil(g: Session, tip: Session["advice"]) {
  const w = g.world,
    c = g.campaign,
    s = w.systems[g.colony]!,
    site = c.colonies[s.id]!;
  const change = income(w, 0);
  const points = c.accounts[0]!.points;
  const order = g.builds.find((b) => b.systemId === s.id);
  const project = site.project;
  const y = systemYield(s);
  const effects: Record<Facility, string> = {
    industry: "資金 +" + y.mineCredits + " ・ 経済 +" + y.minePoints,
    trade: tradeDescription(g.projected, g.builds, s.id),
    lab: "技術 +" + y.research,
    dock: "耐久 +" + ECONOMY.repair + " ・ 1隻補充 / 10秒",
    jammer: "跳躍してきた敵を5秒間無力化",
  };
  return `<div class="section-title"><h2>${icon("money")}資金　${g.available()} <small>+ ${change.credits} / 10秒</small></h2>
    <button class="auto" data-do="governor" aria-pressed="${g.governor}">${icon("ai", 15)}${g.governor ? (g.administrator?.status().endsWith("・思考中") ? "思考中" : g.administrator ? "内政委任中" : "委任中") : "AI委任"}</button></div>
    <div class="breakdown">${(["economy", "trade", "research"] as const).map((k, i) => `<div>${["経済", "交易", "技術"][i]}<b>${points[k]} <small>+${change.points[k]}</small></b></div>`).join("")}</div>
    <div class="section-title"><h2>${icon("planet")}開発する星系</h2><small>交易路 ${change.routes.length} 本</small></div>
    <div class="colonies">${
      w.systems
        .filter((o) => o.owner === 0)
        .map(
          (o) =>
            `<button data-do="colony-${o.id}" aria-pressed="${o.id === s.id}">${sun(o)}${o.name}${o.capture ? " !" : ""}</button>`,
        )
        .join("") || "自領なし"
    }</div>
    <div class="destination">${sun(s)}<b>${s.name}</b><span class="${side(s.owner)}">${affiliation(s.owner)} ・ ${site.facility ? facilities[site.facility] : "未開発"}</span></div>
    ${survey(s, true)}
    ${site.facility === "dock" && s.owner === 0 ? serviceAt(g, s.id) : ""}
    ${order ? `<button class="ongoing" data-do="cancel-build">${facilities[order.facility]}　建設予約を取消 ${icon("close")}</button>` : ""}
    ${project ? `<div class="ongoing">${facilities[project.facility]}　${s.capture ? "占領により中断" : "あと" + seconds(project.remaining)}</div>${progress(1 - project.remaining / ECONOMY.construction)}` : ""}
    <div class="facilities">${(Object.keys(facilities) as Facility[])
      .map((facility) => {
        const cost = ECONOMY.costs[facility];
        const reason = buildBlockedReason(w, { faction: 0, systemId: s.id, facility });
        const suggest =
          (g.drill?.id === "refit" &&
            g.drill.status === "active" &&
            s.id === g.home &&
            !site.facility &&
            !project &&
            !order &&
            facility === "dock") ||
          (tip && (tip.kind === "trade" || tip.kind === "lab") && tip.system === s.id && tip.kind === facility);
        const effect = effects[facility];
        return `<button data-do="build-${facility}" class="mode${suggest ? " suggested" : ""}" ${reason || order || g.available() < cost ? "disabled" : ""} title="${reason ? reasons[reason] : "建設する"}">
        ${icon(facility, 21)}<span><strong>${facilities[facility]}${facility === "trade" ? `<em class="per-route">1路 +${y.routePoints}</em>` : ""}${suggest ? "<em>推奨</em>" : ""}</strong><small>${effect}</small></span>
        <b class="gold">${site.facility === facility ? icon("check") : cost}</b></button>`;
      })
      .join("")}</div>
    <p class="hint">${s.owner !== 0 ? "占領後に建設できます" : s.capture ? "敵の占領中は建設できません" : "居住可能惑星は研究・交易、資源惑星は採掘を強化。1星系に1施設。建設12秒、収支は10秒ごと。"}</p>`;
}

const advances = {
  drive: { icon: "jump", effects: ["通常航行の速度 ＋25%", "超空間の充填 8秒 → 5秒"] },
  defense: { icon: "shield", effects: ["受けるダメージ −10%", "撤退準備 10秒 → 7秒"] },
  commerce: { icon: "trade", effects: ["交易路ごとに資金 ＋4、交易 ＋1", "施設のある星系ごとに経済 ＋1"] },
} as const;
function research(g: Session) {
  const a = g.campaign.accounts[0]!;
  const field = g.research?.field ?? a.field;
  const level = levelFor(a.points.research);
  const locked = !!a.field && level > 0;
  const rate = income(g.world, 0).points.research;
  const next = level === 2 ? null : RESEARCH.thresholds[level];
  const amount = a.points.research;
  const status = !rate
    ? "研究所を建設して技術点を獲得"
    : !field
      ? "研究する分野を1つ選択"
      : next
        ? "あと" + (next - amount) + "点で次の成果"
        : "全段階の研究を完了";
  return `<div class="section-title"><h2>${icon("lab")}技術　${amount} pt</h2><small class="ally">+ ${rate} / 10秒</small></div>
    <div class="lab-progress" style="--team:var(--aqua)">
      <div class="row"><span>${status}</span><b>${next ? amount + " / " + next : level + " / 2"}</b></div>
      ${progress(next ? amount / next : 1)}
      <p class="hint">居住可能惑星の数に応じ、研究所ごとに10秒で技術＋3〜5。技術点はそのまま勝利点に加算されます。</p>
    </div>
    <div class="section-title"><h2>${icon("layers")}研究分野</h2>
      ${g.research ? `<button class="auto" data-do="cancel-research">予約取消 ${icon("close", 14)}</button>` : locked ? "<small>分野確定</small>" : "<small>1分野を選択</small>"}</div>
    <div class="research">${RESEARCH.fields
      .map((key) => {
        const selected = field === key;
        const info = advances[key];
        return `<button data-do="research-${key}" aria-pressed="${selected}" ${locked || selected ? "disabled" : ""}>
        <strong>${icon(info.icon, 19)} ${fields[key]}<small>${selected ? (g.research ? "予約中" : level === 2 ? "研究完了" : "研究中") : locked ? "選択不可" : "選択"}</small></strong>
        ${info.effects
          .map((text, i) => {
            const done = a.field === key && level > i;
            return `<span class="${done ? "ally" : ""}"><b>${done ? icon("check", 14) : RESEARCH.thresholds[i] + " pt"}</b>${text}</span>`;
          })
          .join("")}
      </button>`;
      })
      .join("")}</div>
    <p class="hint">${icon("flag", 15)}${locked ? "研究成果は全艦隊と全星系に反映されます。" : "最初の成果を得るまで分野を変更できます。技術12点以上で選ぶと、再開後すぐに確定します。"}</p>`;
}

export function refresh(g: Session) {
  const w = g.world,
    c = g.campaign;
  const owned = w.systems.filter((s) => s.owner === 0),
    hostile = w.systems.filter((s) => s.owner === 1);
  const ships = g.mine.reduce((n, f) => n + f.ships, 0);
  const victory = c.victory === "score";
  const paused = g.clock.userPaused || !!w.result;
  const command = g.tab === "fleet";
  update(
    el("totals"),
    `<button data-do="score" title="両陣営の戦況">${icon("planet", 20)}<small>星系</small><b class="ally">${owned.length}</b><i>/</i><b class="enemy">${hostile.length}</b></button>
    <button data-do="fleet" title="自軍の残存艦">${icon("fleet", 21)}<small>艦艇</small><b>${ships}</b></button>
    <button data-do="civil" title="資金と星系開発">${icon("money", 20)}<small>資金</small><b class="gold">${g.available()}</b></button>`,
  );
  update(
    el("clock"),
    `<span class="time ${paused ? "gold" : ""}">${icon("clock", 16)}${duration(Math.floor(w.tick / 10) * 10)}</span>
    <button class="play" aria-label="${w.result ? "戦果を表示" : paused ? (g.planning ? "開始" : "再開") : "停止"}" data-do="pause" title="スペースで切り替え">${icon(w.result ? "score" : paused ? "play" : "pause", 14)}${w.result ? "結果" : paused ? (g.planning ? "開始" : "再開") : "停止"}</button>
    <div class="speeds">${speeds.map((n) => `<button data-do="speed-${n}" ${w.result ? "disabled" : ""} title="${n === 0.1 ? "低速　実時間10秒で1秒進行" : n + "倍速"}" aria-pressed="${g.clock.speed === n}">${n}×</button>`).join("")}</div>`,
  );
  const tip = g.opening;
  const advice = tip ? null : g.advice;
  update(
    el("objective"),
    `<div class="map-title"><i></i>${g.setup.map === "frontier" ? "ミラ宙域" : "第" + g.setup.seed + "宙域"}<small>${w.result ? "作戦終了" : paused ? "一時停止中" : "作戦進行中"}</small></div>
    <button data-do="score">${icon("flag", 16)}${victory ? `先に${c.goal}点を獲得　<b class="ally">${g.score(0)}</b><span>対</span><b class="enemy">${g.score(1)}</b>` : "敵艦隊を殲滅　残り " + w.fleets.filter((f) => f.owner !== 0 && !f.destroyed).length + " 艦隊"}${icon("arrow", 14)}</button>
    ${g.drill && !w.result ? exerciseButton(g) : tip ? `<div class="opening"><button data-do="suggest" data-action="${tip.action}"><span>初動 ${tip.progress}/3</span>${tip.label}${icon("arrow", 14)}</button>${btn("hideguide", "close", "初動ガイドを閉じる")}</div>` : advice ? adviceButton(g, advice) : ""}`,
  );
  const danger = owned.find((s) => s.capture);
  const blocked = income(w, 0).blocked.length;
  const recent = g.log.slice(0, 2).reverse();
  update(
    el("feed"),
    `<button data-do="log" aria-label="作戦記録を開く"><span>${icon("log", 16)}作戦記録 ${icon("up", 13)}</span></button>
    ${danger ? `<button class="danger" data-do="danger-${danger.id}">${icon("warning")} ${danger.name} が占領を受けています</button>` : ""}
    ${blocked ? `<button class="danger" data-do="score">${icon("warning")} 交易路 ${blocked} 本が封鎖されています</button>` : ""}
    ${recent.map((e) => `<div class="${e.tone}"><time>${duration(Math.floor(e.tick / 10) * 10)}</time>${esc(e.text)}</div>`).join("") || "<div>星系を選んで航路を確認。空間クリックで自由移動</div>"}`,
  );
  if (w.result) {
    update(el("tabs"), `<button data-do="end">${icon("score")} 戦果報告　${verdict(g)}</button>`);
    update(
      el("controls"),
      `<div class="report">${scores(g)}<button data-do="log">${icon("log")} 作戦記録</button></div>`,
    );
    update(
      el("actions"),
      `<button data-do="retry">同じ宇宙で再戦</button><button data-do="new" class="primary">新しい宇宙</button>`,
    );
    el("toast").hidden = true;
    return;
  }
  update(
    el("tabs"),
    `<button data-do="fleet" aria-pressed="${command}">${icon("fleet", 20)}艦隊指揮</button><button data-do="civil" aria-pressed="${g.tab === "civil"}">${icon("industry", 19)}星系開発</button><button data-do="tech" aria-pressed="${g.tab === "tech"}" class="${!c.accounts[0]!.field && c.accounts[0]!.points.research >= 12 ? "ready" : ""}">${icon("lab", 18)}研究</button>`,
  );
  update(
    el("controls"),
    command
      ? roster(g) + (g.fleet.inCombat || g.fleet.retreat ? battle(g) : navigation(g))
      : g.tab === "tech"
        ? research(g)
        : civil(g, advice),
  );
  update(
    el("actions"),
    command
      ? actions(g)
      : g.tab === "tech"
        ? `<button data-do="civil">${icon("industry", 17)}星系開発で研究所を建設</button>`
        : `<button data-do="fleet">${icon("back", 17)}艦隊指揮に戻る</button>`,
  );
  const toast = el("toast");
  if (g.toast && g.toastUntil > performance.now()) {
    toast.hidden = false;
    toast.className = g.toast.tone;
    toast.textContent = g.toast.text;
  } else toast.hidden = true;
}
