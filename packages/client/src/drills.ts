import {
  defaultUniverseConfig,
  ECONOMY,
  PLACEHOLDER as P,
  builtinAiCommands,
  governorOrders,
  governorResearch,
  forecast,
  income,
  step,
  type IssuedCommand,
  type SimEvent,
  type WorldState,
} from "@slow-armada/sim";

/** 同じ宇宙を通常の命令で進め、判断の直前で時間を止める。 */
export const drills = {
  battle: {
    title: "ミラ会戦",
    task: "両艦隊を残して敵1艦隊を撃破",
    order: "Q / E で艦隊を切り替え、両方に戦術を予約",
    mode: "艦隊戦 ・ 20隻",
    icon: "salvo",
    goal: "自軍の2艦隊を両方残し、敵1艦隊を撃破する。",
    hint: "交戦開始直後です。第1艦隊に防御シールドを予約し、第2艦隊にも同じ指示を出して再開してください。艦を押すと、その艦が狙う相手を追えます。一斉射撃を選んだ場合の損害とも比べてみましょう。",
    clear: "自軍の2艦隊を残して敵1艦隊を撃破しました。やり直すと、戦術を変えたときの損害を前回と比べられます。",
  },
  blockade: {
    title: "交易路を断て",
    task: "決算時に交易路を封鎖",
    order: "金の照準を選び、通常航行を予約",
    mode: "通常航行",
    icon: "normal",
    goal: "決算時にデネブとアンタレスの交易路を封鎖する。",
    hint: "第1艦隊は敵の背後にいます。赤い交易路上の金の照準を押し、通常航行を予約して再開してください。星系に入る必要はありません。",
    clear: "敵の交易収入を1路分止めました。封鎖を続けるほど、迎撃を受ける危険も高まります。",
  },
  raid: {
    title: "デネブ奇襲",
    task: "デネブを占領",
    order: "超空間でデネブへ。15秒間駐留して占領",
    mode: "超空間航行",
    icon: "jump",
    goal: "敵の守りが薄いうちにデネブを占領する。",
    hint: "デネブを選び、3つの経路を比べてください。レーンと通常航行は敵の入口で止まります。超空間航行で到着後、敵のいない状態で15秒間とどまると占領できます。",
    clear: "敵星系を確保しました。増援が到着する前に、施設を活用して守りを固めましょう。",
  },
  escape: {
    title: "カペラからの離脱",
    task: "第1艦隊を4隻以上で退避",
    order: "防御シールドと撤退を予約して再開",
    mode: "艦隊戦",
    icon: "shield",
    goal: "第1艦隊を4隻以上残し、撤退で自領に帰還させる。",
    hint: "B で戦場と星図を切り替え、0.1倍速で各艦の動きを追えます。防御シールドと撤退を両方予約して再開します。撤退準備の10秒間はこちらから反撃できません。",
    clear: "撤退に成功しました。損傷した艦隊を造船所のある星系に駐留させると、修理と補充ができます。",
  },
  refit: {
    title: "傷ついた艦隊",
    task: "造船所で第1艦隊を全快",
    order: "ソレイユに造船所を建てて再開",
    mode: "修理・補充",
    icon: "dock",
    goal: "母星で損傷艦を修理し、失った艦を補充して5隻に戻す。",
    hint: "星系開発でソレイユに造船所を予約し、再開してください。帰還した第1艦隊を出港させず、損傷艦の修理と新造艦の完成を待ちます。",
    clear: "修理と補充が完了し、5隻が出撃可能です。損傷した艦隊を自軍の造船所へ戻すと、何度でも整備できます。",
  },
} as const;
export type DrillId = keyof typeof drills;
export interface Drill {
  id: DrillId;
  start: number;
  status: "active" | "cleared" | "missed";
  report?: ReturnType<typeof battleReport>;
}
export const drillLimit = P.ticksPerSecond * 60;

/** 局面を続行しても、演習終了時の被害と直近の戦術は固定する。 */
export function battleReport(w: WorldState, start: number) {
  return {
    elapsed: w.tick - start,
    fleets: w.fleets.map((f) => ({
      tactic: f.tactic?.kind ?? null,
      units: f.units.map((u) => ({ hp: u.hp })),
    })),
  };
}

export function drillSetup(id: DrillId) {
  return {
    ...defaultUniverseConfig(20261211),
    map: "frontier",
    victory: "score",
    goal: ECONOMY.goal,
    speed: 1,
    opponent: id === "blockade" ? "trade" : "balanced",
  } as const;
}

export function blockadePoint(w: WorldState) {
  const a = w.systems[7]!.position,
    b = w.systems[9]!.position;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function stageDrill(w: WorldState, id: DrillId): Drill {
  if (id === "battle") {
    // 遠い側が先に跳躍を開始する。実際の所要時間を使って同時着を組み、初斉射で停止する。
    const orders = w.fleets.map((f) => {
      const command = { type: "moveFleet" as const, mode: "jump" as const, fleetId: f.id, target: 3 };
      const route = forecast(w, f, command);
      if (!route) throw Error("ミラへの演習航路がありません");
      return { order: { faction: f.owner, command }, ticks: route.ticks };
    });
    const arrival = Math.max(...orders.map((o) => o.ticks));
    while (w.tick < arrival && !w.result) {
      step(
        w,
        orders.filter((o) => w.tick === arrival - o.ticks).map((o) => o.order),
      );
    }
    return { id, start: w.tick, status: "active" };
  }
  const destination = (fleetId: number, target: number, mode: "lane" | "jump" = "lane"): IssuedCommand => ({
    faction: 0,
    command: { type: "moveFleet", fleetId, target, mode },
  });
  // 封鎖は背後への進出が済んでから、奇襲は敵の反転前、離脱は交戦開始時に止める。
  const combat = id === "escape" || id === "refit";
  const stop = id === "blockade" ? 820 : id === "raid" ? 350 : 650;
  while (w.tick < stop && !w.result) {
    const orders: IssuedCommand[] = [];
    if (combat) {
      if (w.tick === 120) orders.push(destination(0, 6, "jump"));
      if (id === "refit" && w.fleets[0]!.inCombat && !w.fleets[0]!.retreat)
        orders.push({ faction: 0, command: { type: "retreat", fleetId: 0 } });
    } else if (!w.tick) {
      orders.push(
        id === "raid"
          ? destination(0, 1)
          : { faction: 0, command: { type: "sail", fleetId: 0, point: { x: 416, y: 324 } } },
        destination(1, 2),
      );
    }
    const sides = combat ? [1] : [0, 1];
    const events = step(
      w,
      [...orders, ...builtinAiCommands(w, 1)],
      sides.flatMap((f) => governorOrders(w, f)),
      sides.flatMap((f) => governorResearch(w, f)),
    );
    if (id === "escape" && w.fleets[0]!.inCombat) break;
    if (id === "refit" && events.some((e) => e.type === "retreatArrived" && e.fleetId === 0)) break;
  }
  return { id, start: w.tick, status: "active" };
}

export function evaluateDrill(d: Drill, w: WorldState, events: readonly SimEvent[]): Drill["status"] {
  if (d.status !== "active") return d.status;
  if (
    d.id === "blockade" &&
    w.tick % ECONOMY.interval === 0 &&
    income(w, 1).blocked.some((l) => l.a === 7 && l.b === 9)
  )
    return "cleared";
  if (d.id === "raid" && w.systems[7]!.owner === 0) return "cleared";
  if (d.id === "battle") {
    if (w.fleets.some((f) => f.owner === 0 && f.destroyed)) return "missed";
    if (w.fleets.some((f) => f.owner !== 0 && f.destroyed)) return "cleared";
  }
  if (d.id === "refit") {
    const f = w.fleets[0]!;
    if (f.destroyed) return "missed";
    if (f.hp === f.units.length * P.shipHp) return "cleared";
  }
  if (d.id === "escape") {
    if (w.fleets[0]!.ships < 4) return "missed";
    if (events.some((e) => e.type === "retreatArrived" && e.fleetId === 0)) return "cleared";
  }
  return w.result || w.tick - d.start >= drillLimit ? "missed" : "active";
}
