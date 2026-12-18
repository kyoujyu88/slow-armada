import { dockStatus, distSq, ECONOMY, PLACEHOLDER as P, type Fleet, type Ship } from "@slow-armada/sim";
import { fleetName, seconds, type Session } from "./session.js";
import { icon } from "./ui.js";

/** 各区画は同じ艦番号を保つ。退避・再出撃でも損傷艦を識別できる。 */
export function hulls(f: { units: readonly Pick<Ship, "hp">[] }) {
  const bars = f.units.map(({ hp }, slot) => {
    const label = slot + 1 + "番艦　" + (hp ? "耐久 " + Math.ceil(hp) + " / " + P.shipHp : "喪失");
    return (
      '<i data-unit-slot="' +
      slot +
      '" class="' +
      (!hp ? "lost" : hp < P.shipHp / 3 ? "critical" : "") +
      '" title="' +
      label +
      '" aria-label="' +
      label +
      '"><b style="width:' +
      (hp / P.shipHp) * 100 +
      '%"></b></i>'
    );
  });
  return '<div class="track hulls">' + bars.join("") + "</div>";
}

function service(g: Session, f: Fleet, civil: boolean) {
  const d = dockStatus(g.world, f);
  const subject = civil ? fleetName(f) : "造船所";
  const active = d.total > 0;
  if (!active && !civil) return "";
  const remaining = active ? (d.servicing ? "整備完了まで " + seconds(d.total) : "整備中断中") : "整備完了";
  const repair = d.damage ? "修理 " + Math.ceil(d.damage) + " HP ・ " + seconds(d.repairTicks) : "損傷なし";
  const next = d.missing
    ? "補充 " + d.missing + "隻 ・ 次 " + seconds(ECONOMY.replacementTicks - d.progress)
    : "定数充足";
  return (
    '<div class="service"><div class="row"><span>' +
    icon("dock", 15) +
    subject +
    "</span><b>" +
    remaining +
    "</b></div>" +
    (civil && active ? hulls(f) : "") +
    (active ? '<div class="row"><small>' + repair + "</small><small>" + next + "</small></div>" : "") +
    (d.missing
      ? '<div class="track replacement"><i><b style="width:' +
        (d.progress / ECONOMY.replacementTicks) * 100 +
        '%"></b></i></div>'
      : "") +
    "</div>"
  );
}

export function serviceAt(g: Session, id: number) {
  const stationed = g.mine.filter((f) => f.atSystem === id && dockStatus(g.world, f).docked);
  return (
    stationed.map((f) => service(g, f, true)).join("") ||
    '<p class="hint">味方の艦隊を駐留させると、修理と補充を同時に行います。</p>'
  );
}

export function damagedFleet(g: Session) {
  const f = g.fleet;
  if (f.destroyed || f.inCombat || f.retreat) return "";
  const { total, docked } = dockStatus(g.world, f);
  if (docked) return service(g, f, false);
  if (!total || f.order.kind !== "idle" || f.disabled || g.activeOrder) return "";
  const dock = g.world.systems
    .filter((s) => s.owner === 0 && !s.capture && g.campaign.colonies[s.id]!.facility === "dock")
    .sort((a, b) => distSq(f.position, a.position) - distSq(f.position, b.position))[0];
  const id =
    dock?.id ??
    (f.atSystem !== null && g.world.systems[f.atSystem]!.owner === 0
      ? f.atSystem
      : g.world.systems.find((s) => s.owner === 0 && !s.capture)?.id);
  if (id === undefined) return "";
  const action = dock ? "repair-" + id : "develop-" + id;
  const label = dock ? dock.name + "の造船所を目的地に" : "内政で造船所を建設";
  return (
    '<button class="seek-dock" data-do="' +
    action +
    '">' +
    icon("dock", 15) +
    label +
    icon("arrow", 14) +
    "</button>"
  );
}
