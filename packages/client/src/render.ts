import { SystemView, starTitle, yieldTitle, planetTitle, ease, sun } from "./stellar.js";
import { blockadePoint } from "./drills.js";
import {
  PLACEHOLDER as P,
  dist,
  forecast,
  income,
  isExposed,
  isLaneClosed,
  isVisibleTo,
  jumping,
  type Fleet,
  type Hazard,
  type Vec2,
} from "@slow-armada/sim";
import { facilities, fleetName, seconds, Session } from "./session.js";
import { affiliation, el, icon, side, update } from "./ui.js";
import { Ships } from "./ships.js";
import { battleFrame, deploy, type Squadron } from "./formation.js";
import { drawCombat } from "./weapons.js";

const cyan = "#60eef3",
  red = "#ff7569",
  gold = "#ffcb76";
const hazardInfo = {
  reef: { label: "暗礁宙域", color: "#efb16d", hint: "通常航行は半速。超空間からの到着不可" },
  storm: { label: "宙域嵐", color: "#9e9bff", hint: "重なるレーンを周期的に閉鎖" },
  dark: { label: "暗黒空間", color: "#c3a4f8", hint: "視界低下。跳躍・撤退不可" },
};
function circle(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
}
function line(c: CanvasRenderingContext2D, a: Vec2, b: Vec2) {
  c.beginPath();
  c.moveTo(a.x, a.y);
  c.lineTo(b.x, b.y);
  c.stroke();
}
function noise(i: number) {
  const v = Math.sin(i * 341.7 + 79.2) * 45315.93;
  return v - Math.floor(v);
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Orthographic chart coordinates are CSS pixels. Only the adapter knows about camera transforms. */
export class Renderer {
  private chart = el("chart");
  private canvas = el("routes") as HTMLCanvasElement;
  private ctx = this.canvas.getContext("2d")!;
  private base = document.createElement("canvas");
  private ships = new Ships(() => this.request());
  private stars: HTMLButtonElement[] = [];
  private systems = new SystemView();
  private transition: {
    at: number;
    duration: number;
    from: Vec2;
    start: number;
    to: Vec2;
    end: number;
  } | null = null;
  private followingBattle = false;
  private inspected: number | null = null;
  private tokens: HTMLButtonElement[] = [];
  private watched: { fleet: number; slot: number } | null = null;
  private hullButtons: HTMLButtonElement[][] = [];
  private w = 0;
  private h = 0;
  private scale = 1;
  private origin = { x: 0, y: 0 };
  private pan = { x: 0, y: 0 };
  private zoom = 1;
  private dragged = false;
  private pointer: PointerEvent | null = null;
  private drag: { x: number; y: number; start: Vec2; id: number } | null = null;
  private touches = new Map<number, Vec2>();
  private pinch: { distance: number; zoom: number; pivot: Vec2 } | null = null;
  private groups: Squadron[] = [];
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private backgroundDirty = true;
  private baseTick = -1;
  private lastDraw = -100;
  private invalidated = true;
  private angle = new Map<number, number>();
  private lastOffset = new Map<number, Vec2>();
  private paths: { color: string; points: Vec2[]; draft: boolean; markers: number }[] = [];
  private routesDirty = true;
  private focusId: number | null = null;
  private lastSelected = -1;
  private anim = 0;
  private visualTick = 0;
  private get interpolation() {
    return clamp(1 + this.visualTick - this.game.world.tick, 0, 1);
  }
  private lastTick = -1;

  constructor(public game: Session) {
    const marker = el("drill-target");
    marker.innerHTML = icon("target", 21);
    marker.addEventListener("click", () => {
      if (this.dragged || this.game.drill?.id !== "blockade" || this.game.drill.status !== "active") return;
      this.game.select(0);
      this.game.aim(blockadePoint(this.game.world), "normal");
    });
    this.bind();
    this.reset(game);
    new ResizeObserver(() => this.resize()).observe(this.chart);
  }
  reset(game: Session) {
    this.game = game;
    this.lastSelected = game.selected;
    this.pointer = null;
    this.drag = null;
    this.pinch = null;
    this.touches.clear();
    this.dragged = false;
    el("tip").hidden = true;
    el("stars").replaceChildren();
    el("tokens").replaceChildren();
    this.stars = game.world.systems.map((s) => {
      const star = document.createElement("button");
      star.dataset.system = String(s.id);
      star.innerHTML =
        sun(s) +
        '<i class="orbit"></i><i class="brackets"></i><span class="star-name"></span><span class="meter"></span>';
      star.addEventListener("click", (e) => {
        if (this.dragged) return;
        if (game.tab === "tech") game.tab = "civil";
        game.aim(s.id, e.shiftKey ? "normal" : undefined, e.shiftKey);
        el("tip").hidden = true;
      });
      star.addEventListener("dblclick", () => {
        if (!this.dragged) this.inspect(s.id);
      });
      el("stars").append(star);
      return star;
    });
    this.systems.init(game.world.systems, this.stars, (id) => {
      if (this.dragged || game.world.result) return;
      if (game.tab === "tech") game.tab = "civil";
      game.aim(id);
      el("tip").hidden = true;
    });
    this.tokens = game.world.fleets.map((f) => {
      const token = document.createElement("button");
      token.dataset.fleet = String(f.id);
      token.addEventListener("click", () => {
        if (this.dragged) return;
        if (f.owner === 0) game.select(f.id);
        else if (isVisibleTo(game.world, f, 0)) {
          if (f.atSystem !== null) game.aim(f.atSystem);
          else game.aim({ ...f.position }, "normal");
          game.notify(
            fleetName(f) + "　" + f.ships + "隻 ・ 耐久 " + Math.ceil(f.hp) + "　現在位置を指定",
            "danger",
          );
        }
      });
      token.addEventListener("dblclick", () => {
        if (this.dragged) return;
        if (f.inCombat) this.battle(f.id);
        else if (f.owner === 0) this.focus(f.id);
      });
      el("tokens").append(token);
      return token;
    });
    this.hullButtons = game.world.fleets.map((f) =>
      f.units.map((_, slot) => {
        const button = document.createElement("button");
        button.className = "vessel-hit " + side(f.owner);
        button.dataset.vessel = f.id + "-" + slot;
        button.hidden = true;
        button.innerHTML =
          "<span><b><em>" + (f.id % 2 === 0 ? "Ⅰ" : "Ⅱ") + "·</em>" + (slot + 1) + "</b><i></i></span>";
        button.addEventListener("click", () => {
          if (this.dragged) return;
          const current = this.watched?.fleet === f.id && this.watched.slot === slot;
          if (f.owner === 0) game.select(f.id);
          this.watched = current ? null : { fleet: f.id, slot };
          el("tip").hidden = true;
          this.request();
        });
        el("tokens").append(button);
        return button;
      }),
    );
    this.angle.clear();
    this.lastOffset.clear();
    this.formations.clear();
    this.debris = [];
    this.lastTick = -1;
    this.visualTick = game.world.tick;
    this.fit(false);
  }
  request() {
    this.invalidated = true;
    this.routesDirty = true;
  }
  private twoFingers() {
    const [a, b] = this.touches.values();
    if (!a || !b) return null;
    return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.max(1, dist(a, b)) };
  }
  private bind() {
    this.chart.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (!e.deltaY) return;
        const raw = e.deltaMode === 0 ? e.deltaY / 80 : Math.sign(e.deltaY);
        this.magnify(1.22 ** clamp(-raw, -1, 1), this.local(e));
      },
      { passive: false },
    );
    this.chart.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.pointerType === "touch") {
        if (this.touches.size >= 2) return;
        this.touches.set(e.pointerId, this.local(e));
        const fingers = this.twoFingers();
        if (fingers) {
          this.releaseCamera(true);
          this.drag = null;
          this.dragged = true;
          this.pinch = { distance: fingers.distance, zoom: this.zoom, pivot: this.toWorld(fingers.center) };
          for (const id of this.touches.keys()) this.chart.setPointerCapture(id);
          el("tip").hidden = true;
          return;
        }
      }
      if (this.drag) return;
      this.dragged = false;
      this.drag = { x: e.clientX, y: e.clientY, start: this.pan, id: e.pointerId };
    });
    this.chart.addEventListener("pointermove", (e) => {
      if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, this.local(e));
      if (this.pinch) {
        const fingers = this.twoFingers();
        if (!fingers) return;
        const { zoom, pivot, distance } = this.pinch;
        this.zoom = clamp((zoom * fingers.distance) / distance, 0.75, this.maximum);
        const pan = this.centered(pivot, this.zoom);
        this.pan = {
          x: pan.x + fingers.center.x - this.w / 2,
          y: pan.y + fingers.center.y - this.h / 2,
        };
        this.reframe();
        return;
      }
      if (this.drag && this.drag.id === e.pointerId && e.buttons) {
        const dx = e.clientX - this.drag.x,
          dy = e.clientY - this.drag.y;
        if (!this.dragged && Math.hypot(dx, dy) < 5) return;
        if (!this.dragged) this.chart.setPointerCapture(e.pointerId);
        this.dragged = true;
        this.pan = { x: this.drag.start.x + dx, y: this.drag.start.y + dy };
        this.releaseCamera(true);
        this.reframe();
        el("tip").hidden = true;
      } else if (e.pointerType !== "touch") {
        this.pointer = e;
        this.tooltip(e);
      }
    });
    const finish = (e: PointerEvent) => {
      if (this.drag?.id === e.pointerId) this.drag = null;
      if (this.touches.delete(e.pointerId)) this.pinch = null;
    };
    this.chart.addEventListener("pointerup", finish);
    this.chart.addEventListener("pointercancel", finish);
    this.chart.addEventListener("pointerleave", (e) => {
      this.pointer = null;
      if (!this.dragged) finish(e);
      el("tip").hidden = true;
    });
    this.chart.addEventListener("click", (e) => {
      if (this.dragged || (e.target as HTMLElement).closest("button")) return;
      const p = this.toWorld(this.local(e));
      if (this.game.tab !== "fleet") return;
      if (Math.max(Math.abs(p.x), Math.abs(p.y)) > P.universeSize / 2) {
        this.game.notify("作戦範囲外です。星図の内側を選択してください", "gold");
        return;
      }
      this.game.aim({ x: Math.round(p.x), y: Math.round(p.y) }, "normal", e.shiftKey);
      el("tip").hidden = true;
    });
  }
  private hullLabel(f: Fleet, slot: number) {
    const u = f.units[slot]!;
    const m = u.motion;
    const enemy = m ? this.game.world.fleets[m.enemy] : undefined;
    const aim =
      m && m.target !== null && enemy && enemy.units[m.target]?.hp
        ? "　→　" + fleetName(enemy) + " " + (m.target + 1) + "番艦"
        : "";
    return fleetName(f) + " " + (slot + 1) + "番艦　耐久 " + Math.ceil(u.hp) + " / " + P.shipHp + aim;
  }
  private tooltip(e: PointerEvent) {
    const p = this.local(e),
      world = this.game.world;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const star = under?.closest<HTMLElement>("[data-system]");
    const token = under?.closest<HTMLElement>("[data-fleet]");
    const orb = under?.closest<HTMLElement>("[data-planet]");
    const tip = el("tip");
    let label = "";
    const vessel = under?.closest<HTMLElement>("[data-vessel]");
    if (vessel) {
      const [id, slot] = vessel.dataset.vessel!.split("-").map(Number);
      label = this.hullLabel(world.fleets[id!]!, slot!);
    } else if (orb) {
      const [id, slot] = orb.dataset.planet!.split("-").map(Number);
      label = planetTitle(world.systems[id!]!, slot!);
    } else if (star) {
      const s = world.systems[Number(star.dataset.system)]!;
      const force = world.fleets
        .filter((f) => f.atSystem === s.id && isVisibleTo(world, f, 0))
        .reduce((n, f) => n + f.ships, 0);
      const facility = this.game.campaign.colonies[s.id]!.facility;
      label =
        s.name +
        " ・ " +
        affiliation(s.owner) +
        (facility ? " ・ " + facilities[facility] : "") +
        (force ? " ・ 駐留 " + force + "隻" : "") +
        "\n" +
        starTitle(s) +
        "\n" +
        yieldTitle(s);
    } else if (token) {
      const f = world.fleets[Number(token.dataset.fleet)]!;
      label = fleetName(f) + " ・ " + f.ships + "隻 ・ 耐久 " + Math.ceil(f.hp);
    } else {
      const pos = this.toWorld(p);
      // Don't obscure a close engagement with a strategic hazard tooltip on empty space.
      const hazard =
        !this.groups.some((g) => g.detail > 0.53 && dist(g.anchor, p) < this.unit * 62) &&
        world.hazards.find((h) => dist(h.center, pos) <= h.radius);
      if (this.game.tab === "fleet" && Math.max(Math.abs(pos.x), Math.abs(pos.y)) > P.universeSize / 2)
        label = "作戦範囲外";
      else if (hazard) {
        label = hazardInfo[hazard.kind].label + "　" + hazardInfo[hazard.kind].hint;
        if (hazard.kind === "storm") {
          const pulse = (world.tick + hazard.phase) % P.stormPeriodTicks;
          label =
            "宙域嵐　" +
            (pulse < P.stormClosedTicks
              ? "閉鎖中 ・ 再開まで " + seconds(P.stormClosedTicks - pulse)
              : "レーン閉鎖まで " + seconds(P.stormPeriodTicks - pulse));
        }
      }
    }
    tip.hidden = !label;
    if (label) {
      tip.textContent = label;
      tip.style.left = clamp(p.x + 16, 8, this.w - tip.offsetWidth - 8) + "px";
      tip.style.top =
        clamp(
          p.y > tip.offsetHeight + 30 ? p.y - tip.offsetHeight - 13 : p.y + 24,
          4,
          this.h - tip.offsetHeight - 4,
        ) + "px";
    }
  }
  private local(e: MouseEvent) {
    const rect = this.chart.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  // Fit large monitors without revealing the tactical layer on the opening chart.
  private get detailScale() {
    return Math.min(this.unit, this.zoom * 1.12);
  }
  private get unit() {
    return this.scale * this.zoom;
  }
  private project = (p: Vec2) => ({
    x: this.w / 2 + (p.x - this.origin.x) * this.unit + this.pan.x,
    y: this.h / 2 - (p.y - this.origin.y) * this.unit + this.pan.y,
  });
  private toWorld(p: Vec2) {
    return {
      x: (p.x - this.w / 2 - this.pan.x) / this.unit + this.origin.x,
      y: -(p.y - this.h / 2 - this.pan.y) / this.unit + this.origin.y,
    };
  }
  private releaseCamera(keepWatch = false) {
    document.body.classList.remove("camera-moving");
    this.focusId = null;
    this.inspected = null;
    this.followingBattle = false;
    if (!keepWatch) this.watched = null;
    this.transition = null;
  }
  private travel(zoom: number, to: Vec2, duration = 480) {
    el("tip").hidden = true;
    if (this.reduced.matches || duration === 0) {
      this.transition = null;
      this.pan = to;
      this.zoom = zoom;
    } else {
      this.transition = {
        at: performance.now(),
        duration,
        from: { ...this.pan },
        start: this.zoom,
        to,
        end: zoom,
      };
    }
    document.body.classList.toggle("camera-moving", !!this.transition);
    this.reframe();
  }
  private updateCamera(now: number) {
    const move = this.transition;
    if (!move) return;
    const t = ease(now - move.at, 0, move.duration);
    // 対数スケールで動かし、カーソルの下の座標を補間中も動かさない。
    this.zoom = move.start * Math.pow(move.end / move.start, t);
    const k =
      Math.abs(move.end - move.start) < 0.00001 ? t : (this.zoom - move.start) / (move.end - move.start);
    this.pan = {
      x: move.from.x + (move.to.x - move.from.x) * k,
      y: move.from.y + (move.to.y - move.from.y) * k,
    };
    if (t >= 1) {
      document.body.classList.remove("camera-moving");
      this.zoom = move.end;
      this.pan = move.to;
      this.transition = null;
    }
    this.reframe();
  }
  private centered(p: Vec2, zoom: number): Vec2 {
    return { x: (this.origin.x - p.x) * this.scale * zoom, y: (p.y - this.origin.y) * this.scale * zoom };
  }
  private get maximum() {
    return clamp(22 / this.scale, 12, 100);
  }
  fit(smooth = true) {
    this.releaseCamera();
    if (!smooth) {
      this.pan = { x: 0, y: 0 };
      this.zoom = 1;
      this.resize(true);
    } else this.travel(1, { x: 0, y: 0 }, 370);
  }
  magnify(factor: number, p = { x: this.w / 2, y: this.h / 2 }) {
    const prev = this.transition;
    const start = prev?.end ?? this.zoom,
      pan = prev?.to ?? this.pan;
    const zoom = clamp(start * factor, 0.75, this.maximum);
    const q = { x: p.x - this.w / 2, y: p.y - this.h / 2 };
    this.releaseCamera(true);
    this.travel(
      zoom,
      { x: q.x + ((pan.x - q.x) * zoom) / start, y: q.y + ((pan.y - q.y) * zoom) / start },
      155,
    );
  }
  private orbitZoom(id: number) {
    const star = this.game.world.systems[id]!;
    const orbit = 14 + 6.15 * (star.planets.length - 1);
    const scale = Math.min(
      (this.w - 72) / (orbit * 2.1),
      (this.h - Math.min(180, this.h * 0.28)) / (orbit * 1.86),
    );
    return clamp(Math.max(2.35, scale) / this.scale, 1.75, this.maximum);
  }
  inspect(id: number) {
    const star = this.game.world.systems[id];
    if (!star) return;
    if (this.inspected === id) {
      this.fit();
      return;
    }
    this.releaseCamera();
    this.inspected = id;
    const zoom = this.orbitZoom(id);
    this.travel(zoom, this.centered(star.position, zoom));
  }
  private centerOfBattle(f: Fleet) {
    return battleFrame(this.game.world.fleets, f).center;
  }
  private battleZoom(f: Fleet) {
    const frame = battleFrame(this.game.world.fleets, f);
    const unit = Math.min((this.w - 48) / frame.width, (this.h - Math.min(155, this.h * 0.23)) / frame.height);
    return clamp(unit / this.scale, 2.15, this.maximum);
  }
  battle(id: number) {
    const f = this.game.world.fleets[id];
    if (!f?.inCombat) return;
    if (this.followingBattle && this.focusId === id) {
      this.fit();
      return;
    }
    this.releaseCamera();
    this.focusId = id;
    this.followingBattle = true;
    const zoom = this.battleZoom(f);
    this.travel(zoom, this.centered(this.centerOfBattle(f), zoom));
  }
  focus(id: number) {
    const f = this.game.world.fleets[id]!;
    if (f.inCombat) return this.battle(id);
    const release = this.focusId === id;
    this.releaseCamera();
    if (!release) {
      this.focusId = id;
      const zoom = Math.max(1.75, this.zoom);
      this.travel(zoom, this.centered(f.position, zoom), 300);
    } else this.request();
  }
  private resize(reset = false) {
    const old = !reset && this.w && this.h ? this.toWorld({ x: this.w / 2, y: this.h / 2 }) : null;
    const w = (this.w = this.chart.clientWidth),
      h = (this.h = this.chart.clientHeight);
    if (!w || !h) return;
    const density = Math.min(devicePixelRatio, 2);
    for (const c of [this.canvas, this.base]) {
      c.width = Math.round(w * density);
      c.height = Math.round(h * density);
      c.getContext("2d")!.setTransform(density, 0, 0, density, 0, 0);
    }
    const systems = this.game.world.systems;
    const x = systems.map((s) => s.position.x),
      y = systems.map((s) => s.position.y);
    const width = Math.max(...x) - Math.min(...x),
      height = Math.max(...y) - Math.min(...y);
    this.origin = { x: Math.min(...x) + width * 0.5, y: Math.min(...y) + height * 0.5 };
    const marginX = w < 560 ? Math.min(136, w * 0.32) : clamp(w * 0.21, 190, 324),
      marginY = Math.min(h * 0.43, 268);
    this.scale = Math.max(0.04, Math.min((w - marginX) / width, (h - marginY) / height));
    this.ships.resize(w, h);
    if (this.inspected !== null) {
      this.zoom = this.orbitZoom(this.inspected);
      this.pan = this.centered(systems[this.inspected]!.position, this.zoom);
    } else if (this.followingBattle && this.focusId !== null) {
      const f = this.game.world.fleets[this.focusId]!;
      this.zoom = this.battleZoom(f);
      this.pan = this.centered(this.centerOfBattle(f), this.zoom);
    } else if (old) this.pan = this.centered(old, this.zoom);
    this.transition = null;
    document.body.classList.remove("camera-moving");
    this.reframe();
  }
  private reframe() {
    this.pan.x = clamp(
      this.pan.x,
      (this.origin.x - 550) * this.unit - this.w * 0.25,
      (this.origin.x + 550) * this.unit + this.w * 0.25,
    );
    this.pan.y = clamp(
      this.pan.y,
      (-550 - this.origin.y) * this.unit - this.h * 0.25,
      (550 - this.origin.y) * this.unit + this.h * 0.25,
    );
    this.backgroundDirty = true;
    this.request();
    el("zoom-value").textContent = Math.round(this.zoom * 100) + "%";
  }
  private backdrop() {
    const c = this.base.getContext("2d")!;
    const { w, h } = this,
      world = this.game.world;
    c.clearRect(0, 0, w, h);
    for (let i = 1; i <= (w * h) / 620; i++) {
      const a = noise(i * 13);
      c.fillStyle = "rgba(199,224,255," + (0.13 + a * a * 0.61) + ")";
      const x = noise(i) * w,
        y = noise(i + 335) * h;
      const r = 0.22 + 0.82 * a * a;
      circle(c, x, y, r);
      c.fill();
      if (a > 0.99) {
        c.fillRect(x - 3, y - 0.3, 6, 0.6);
        c.fillRect(x - 0.3, y - 3, 0.6, 6);
      }
    }
    // Sparse survey marks retain a sense of scale while zooming.
    const step = 100 * this.unit * (this.unit < 0.6 ? 2 : 1);
    const zero = this.project({ x: 0, y: 0 });
    c.fillStyle = "rgba(164,215,238,.23)";
    for (let x = zero.x % step; x < w; x += step)
      for (let y = zero.y % step; y < h; y += step) {
        c.fillRect(x - 2, y - 0.5, 5, 1);
        c.fillRect(x, y - 2.5, 1, 5);
      }
    for (const hazard of world.hazards) this.zone(c, hazard);
    const trade = income(world, 0),
      rivals = income(world, 1);
    for (const l of world.hyperlanes) {
      const a = this.project(world.systems[l.a]!.position),
        b = this.project(world.systems[l.b]!.position);
      const closed = isLaneClosed(world, l),
        friend = trade.routes.includes(l),
        route = friend || rivals.routes.includes(l);
      const blocked = trade.blocked.includes(l) || rivals.blocked.includes(l);
      const color = blocked ? gold : closed ? "#ff7769" : friend ? cyan : route ? red : "#7ca9c9";
      c.save();
      c.strokeStyle = color + (closed ? "cc" : route ? "ad" : "80");
      c.lineWidth = route ? 2 : 1.15;
      if (closed) c.setLineDash([5, 6]);
      line(c, a, b);
      c.setLineDash([]);
      const d = dist(a, b);
      if (d > 95) {
        c.translate(a.x, a.y);
        c.rotate(Math.atan2(b.y - a.y, b.x - a.x));
        c.lineWidth = 1.3;
        c.strokeStyle = color + "b0";
        for (const x of [P.gateDistance * this.unit, d - P.gateDistance * this.unit]) {
          c.beginPath();
          c.moveTo(x - 2, 0);
          c.lineTo(x, -3);
          c.lineTo(x + 2, 0);
          c.lineTo(x, 3);
          c.closePath();
          c.fillStyle = "#0c1823";
          c.fill();
          c.stroke();
        }
        if (blocked) {
          c.lineWidth = 2;
          c.strokeStyle = gold;
          const m = d * 0.5;
          line(c, { x: m - 4, y: -4 }, { x: m + 4, y: 4 });
          line(c, { x: m - 4, y: 4 }, { x: m + 4, y: -4 });
        }
        if (route) {
          c.fillStyle = color;
          c.fillRect(d * 0.5 - 5, -2, 4, 4);
          c.fillRect(d * 0.5 + 1, -2, 4, 4);
        }
      }
      c.restore();
    }
    this.baseTick = world.tick;
    this.backgroundDirty = false;
  }
  private zone(c: CanvasRenderingContext2D, h: Hazard) {
    const { x, y } = this.project(h.center),
      r = h.radius * this.unit;
    const info = hazardInfo[h.kind],
      color = info.color;
    c.save();
    c.translate(x, y);
    const shade = c.createRadialGradient(0, 0, 1, 0, 0, r);
    shade.addColorStop(0, h.kind === "dark" ? "#01020af5" : color + "32");
    shade.addColorStop(0.8, h.kind === "dark" ? "#090219bc" : color + "13");
    shade.addColorStop(1, color + "04");
    circle(c, 0, 0, r);
    c.fillStyle = shade;
    c.fill();
    c.setLineDash([3, 5]);
    c.strokeStyle = color + "74";
    c.lineWidth = 1;
    c.stroke();
    c.setLineDash([]);
    for (let i = 1; i < 145; i++) {
      const t = noise(i * 9) * 6.28,
        d = Math.sqrt(noise(i * 2)) * 0.94;
      c.fillStyle = color + ["37", "64", "8a"][i % 3];
      if (h.kind === "reef") {
        const a = Math.cos(t) * d * r,
          b = Math.sin(t) * d * r,
          k = Math.min(4, r * 0.053) * noise(i + 323);
        c.beginPath();
        c.moveTo(a, b - k);
        c.lineTo(a + k, b + k * 0.75);
        c.lineTo(a - k, b + k * 0.5);
        c.fill();
      } else {
        c.strokeStyle = color + (h.kind === "dark" ? "20" : "38");
        c.beginPath();
        c.arc(0, 0, r * d, t, t + noise(i) * 0.54);
        c.stroke();
      }
    }
    if (r > 27 && this.w > 500) {
      c.font = "600 " + clamp(r * 0.19, 10, 13) + "px 'Yu Gothic UI',sans-serif";
      c.textAlign = "center";
      c.fillStyle = color;
      c.shadowColor = "#030510";
      c.shadowBlur = 4;
      c.fillText(info.label, 0, r * 0.55 + 4);
    }
    c.restore();
  }
  private diameter(id: number) {
    const home = this.game.world.factions.some((f) => f.home === id);
    const far = clamp((home ? 55 : 36 + (id % 3) * 3) * this.unit, home ? 26 : 18, home ? 62 : 43);
    const close = clamp((home ? 11 : 9.2) * this.unit, 31, 139);
    return far + (close - far) * ease(this.detailScale, 1.4, 4.1);
  }
  private positionStars() {
    const game = this.game,
      w = game.world;

    const time = this.visualTick;
    const detail = el("detail-view");
    const nearby = w.systems
      .filter(
        (s) =>
          dist(this.project(s.position), { x: this.w / 2, y: this.h / 2 }) < Math.min(this.w, this.h) * 0.42,
      )
      .sort(
        (a, b) =>
          dist(this.project(a.position), { x: this.w / 2, y: this.h / 2 }) -
          dist(this.project(b.position), { x: this.w / 2, y: this.h / 2 }),
      )[0];
    const observed = this.inspected !== null ? w.systems[this.inspected] : nearby;
    const close = this.detailScale > 2.05;
    const battle =
      close &&
      w.fleets.some(
        (f) =>
          f.owner === 0 &&
          f.inCombat &&
          dist(this.project(f.position), { x: this.w / 2, y: this.h / 2 }) < Math.max(this.w, this.h) * 0.65,
      );
    this.chart.classList.toggle("close-chart", close);
    const selection = game.tab === "civil" ? game.colony : game.target;
    document.body.classList.toggle(
      "inspecting-choice",
      this.inspected !== null && selection === this.inspected,
    );
    detail.hidden = !close;
    if (close) {
      const title = battle
        ? (observed ? observed.name + "星系" : "星間空間") + " ・ 艦隊戦"
        : observed
          ? observed.name + "星系"
          : "星間空間";
      const desc = battle
        ? this.watched
          ? "個艦の照準を表示中"
          : "艦を選択して標的を確認"
        : observed
          ? starTitle(observed)
          : "詳細表示";
      update(
        detail,
        '<button data-do="fit" title="星図全体に戻る（F）">' +
          icon("back", 15) +
          "星図</button><span>" +
          title +
          "</span><small>" +
          desc +
          "</small>" +
          (observed && !battle ? '<div class="yield-summary">' + yieldTitle(observed) + "</div>" : ""),
      );
    }
    for (const s of w.systems) {
      const b = this.stars[s.id]!,
        p = this.project(s.position);
      const home = w.factions.some((f) => f.home === s.id);
      const target = game.tab === "fleet" ? game.target === s.id : game.tab === "civil" && game.colony === s.id;
      const size = this.diameter(s.id);
      const fighting = battle && w.fleets.some((f) => f.inCombat && dist(f.position, s.position) < 84);
      this.systems.draw(
        this.ctx,
        s,
        p,
        this.unit,
        time,
        this.w,
        this.h,
        fighting,
        ease(this.detailScale, 1.18, 3.25),
      );
      b.style.setProperty("--diameter", size + "px");
      b.style.transform = "translate(" + p.x + "px," + p.y + "px)";
      b.className =
        "system " +
        side(s.owner) +
        (home ? " capital" : "") +
        (fighting ? " obscured" : "") +
        (target ? " target" : "") +
        (s.capture ? " capturing" : "");
      b.setAttribute("aria-label", s.name + "　" + affiliation(s.owner) + (home ? "母星" : "星系"));
      b.setAttribute("aria-pressed", String(target));
      const colony = game.campaign.colonies[s.id]!;
      const facility = colony.facility;
      const capturing = s.capture;
      const progress = capturing ? Math.floor((100 * capturing.ticks) / P.captureTicks) : 0;
      b.style.setProperty("--progress", progress + "%");
      b.style.setProperty("--captor", capturing?.faction === 0 ? cyan : red);
      update(
        b.querySelector(".star-name")!,
        (home ? icon("crown", 13) : "") +
          s.name +
          (facility ? icon(facility, 13) : "") +
          (capturing ? "<small>" + progress + "%</small>" : ""),
      );
    }
  }
  private fleetPoint(f: Fleet) {
    const g = this.game;
    const a = this.interpolation;
    const prev = g.previous.get(f.id) ?? f.position;
    return { x: prev.x + (f.position.x - prev.x) * a, y: prev.y + (f.position.y - prev.y) * a };
  }
  private fleetPositions() {
    const g = this.game,
      w = g.world;
    const visible = w.fleets.filter((f) => isVisibleTo(w, f, 0));
    const small = this.w < 590;
    const obstacles = w.systems.map((s) => {
      const p = this.project(s.position),
        r = this.diameter(s.id) / 2 + (small ? 5 : 10);
      const extra =
        (s.capture ? 28 : 0) +
        (w.factions.some((f) => f.home === s.id) ? 15 : 0) +
        (g.campaign.colonies[s.id]!.facility ? 14 : 0);
      return {
        p,
        r,
        label: (s.name.length * (small ? 10 : clamp(window.innerWidth * 0.01, 12, 16)) + extra) / 2,
      };
    });
    const cost = (x: number, y: number, half: number) => {
      let score = 0;
      if (x < half + 5 || x > this.w - half - 5 || y < half + 4 || y > this.h - half - 17) score += 200;
      if (this.groups.some((o) => Math.abs(o.x - x) < half * 2 && Math.abs(o.y - y) < half * 2 + 11))
        score += 120;
      for (const { p: q, r, label } of obstacles) {
        if (Math.hypot(q.x - x, q.y - y) < r + half) score += 100;
        if (
          Math.abs(q.x - x) < label + Math.max(half, small ? 12 : 23) + 3 &&
          y + half + 15 > q.y + r + 3 &&
          y - half < q.y + r + 25
        )
          score += 80;
      }
      return score;
    };
    this.groups = [];
    for (const f of w.fleets) {
      this.tokens[f.id]!.hidden = !visible.includes(f);
      for (const [slot, b] of this.hullButtons[f.id]!.entries())
        if (!f.inCombat || !f.units[slot]!.hp || !visible.includes(f)) b.hidden = true;
    }
    const alpha = this.interpolation;
    for (const f of visible) {
      const color = f.owner === 0 ? "ally" : "enemy";
      const prev = g.previous.get(f.id) ?? f.position;
      const p = this.project(this.fleetPoint(f));
      const anchor = { ...p };
      const dx = f.position.x - prev.x,
        dy = f.position.y - prev.y;
      const size = clamp(24 * this.unit, small ? 10 : 13, 38);
      const friendly = f.owner === 0;
      const running = dx !== 0 || dy !== 0;
      if (running) this.angle.set(f.id, Math.atan2(-dy, dx));
      const enemy = f.inCombat ? closestEnemy(w.fleets, f) : null;
      if (enemy)
        this.angle.set(f.id, Math.atan2(f.position.y - enemy.position.y, enemy.position.x - f.position.x));
      if (f.atSystem !== null) {
        const k = visible.filter((x) => x.atSystem === f.atSystem && x.owner === f.owner).indexOf(f);
        const sign = friendly ? -1 : 1;
        const radius =
          clamp(68 * this.unit, small ? 38 : 63, 105) +
          ease(this.detailScale, 1.8, 5.5) * Math.min(this.w * 0.22, 15 * this.unit);
        const dy = (k === 0 ? -1 : 1) * size * 1.62;
        const half = size * 1.2;
        let bestScore = Infinity,
          best = { ...p };
        // Try both sides and polar berths, preferring the faction's normal side.
        for (const flip of [1, -1])
          for (const [ox, oy] of [
            [radius, dy],
            [radius + 12, dy],
            [radius, dy - 9],
            [radius, -dy],
            [radius * 0.7, -size * 2.9],
            [radius * 0.45, size * 3.4 + 20],
            [0, -size * 3.5 - 10],
            [radius * 0.9, -size * 4.5],
            [0, size * 3.8 + 16],
          ] as [number, number][]) {
            const x = p.x + ox * sign * flip,
              y = p.y + oy;
            const score = cost(x, y, half) + (flip < 0 ? 8 : 0);
            if (score < bestScore) {
              bestScore = score;
              best = { x, y };
            }
            if (score === 0) break;
          }
        p.x = best.x;
        p.y = best.y;
      } else {
        // A marker near a planet moves off the lettering. A leader retains the actual tactical position.
        const half = size * 1.08;
        const score = cost(p.x, p.y, half);
        if (score && p.x > -half && p.x < this.w + half && p.y > -half && p.y < this.h + half) {
          let best = score;
          const anchor = { ...p };
          const last = this.lastOffset.get(f.id);
          const preferred = last ?? { x: friendly ? -size : size, y: -size };
          for (let d = half * 0.45; d <= half * 4.3; d += half * 0.45) {
            for (let i = 0; i < 16; i++) {
              const t = (i / 8) * Math.PI,
                ox = d * Math.cos(t),
                oy = d * Math.sin(t);
              const x = anchor.x + ox,
                y = anchor.y + oy;
              const weight =
                cost(x, y, half) + d / size + (Math.hypot(ox - preferred.x, oy - preferred.y) / size) * 0.8;
              if (weight < best) {
                best = weight;
                p.x = x;
                p.y = y;
              }
            }
            if (best < 4) break;
          }
        }
      }
      this.lastOffset.set(f.id, { x: p.x - anchor.x, y: p.y - anchor.y });
      const angle =
        enemy && dist(f.position, enemy.position) < 1
          ? friendly
            ? 0
            : Math.PI
          : (this.angle.get(f.id) ?? (friendly ? -0.18 : Math.PI - 0.18));
      const detail =
        f.inCombat && f.units.some((u) => u.motion)
          ? ease(this.detailScale, 1.25, Math.min(3.55, Math.max(1.9, this.battleZoom(f) * this.scale)))
          : 0;
      this.groups.push({
        detail,
        vessels: [],
        ...p,
        fleet: f,
        anchor,
        angle,
        size,
        running,
        jumping: jumping(f) || f.retreat?.phase === "hyperspace",
      });
      const b = this.tokens[f.id]!;
      b.hidden = detail >= 0.88;
      b.style.opacity = String(1 - ease(detail, 0.08, 0.88));
      b.className =
        "token " + color + (f.id === g.selected ? " current" : "") + (f.inCombat ? " fighting" : "");
      b.style.transform = "translate(" + p.x + "px," + p.y + "px)";
      b.style.setProperty("--size", Math.ceil(size * 2.28) + "px");
      b.setAttribute("aria-label", fleetName(f) + " " + f.ships + "隻");
      update(
        b,
        `<span>${f.inCombat ? icon("salvo", 12) : ""}${f.id % 2 === 0 ? "Ⅰ" : "Ⅱ"} <i style="--hp:${(100 * f.hp) / (g.campaign.capacity * P.shipHp)}%"></i></span>`,
      );
    }
    for (const group of this.groups) {
      if (!group.fleet.inCombat) continue;
      const enemy = closestEnemy(w.fleets, group.fleet);
      const target = this.groups.find((o) => o.fleet === enemy);
      if (target) group.angle = Math.atan2(target.y - group.y, target.x - group.x);
    }
    deploy(this.groups, this.unit, alpha);
    const watched = this.watched;
    const group = watched && this.groups.find((o) => o.fleet.id === watched.fleet);
    const vessel = group && group.detail > 0.53 && group.vessels.find((o) => o.slot === watched!.slot);
    const info = el("watch");
    if (!group || !vessel) {
      this.watched = null;
      info.hidden = true;
    } else {
      const f = group.fleet,
        u = f.units[vessel.slot]!,
        m = u.motion;
      const foe = vessel.aim && m && w.fleets[m.enemy];
      const label = (a: Fleet, slot: number) =>
        '<span class="' +
        side(a.owner) +
        '">' +
        fleetName(a) +
        " " +
        (slot + 1) +
        "番艦 " +
        "<b>" +
        Math.ceil(a.units[slot]!.hp) +
        "</b></span>";
      const active = foe && vessel.aim;
      info.hidden = false;
      update(
        info,
        label(f, vessel.slot) +
          (active ? icon("arrow", 15) + label(foe, active.slot) : "<small>射撃停止</small>") +
          '<button data-do="unwatch" title="個艦の選択を解除" aria-label="個艦の選択を解除">' +
          icon("close", 13) +
          "</button>",
      );
    }
    for (const group of this.groups) {
      if (!group.fleet.inCombat) continue;
      const fleet = group.fleet;
      const together = this.groups.some(
        (other) =>
          other !== group &&
          other.detail > 0.53 &&
          other.fleet.owner === fleet.owner &&
          dist(other.fleet.position, fleet.position) <= 84,
      );
      for (const part of group.vessels) {
        const { x, y, size, slot } = part;
        const button = this.hullButtons[fleet.id]![slot]!;
        button.hidden = group.detail < 0.53 || x < -size || x > this.w + size || y < -size || y > this.h + size;
        if (button.hidden) continue;
        const unit = fleet.units[slot]!;
        const label = this.hullLabel(fleet, slot);
        if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
        const target = unit.motion;
        button.dataset.aim = part.aim && target ? target.enemy + "-" + target.target : "";
        button.style.transform = "translate(" + x + "px," + y + "px)";
        button.style.opacity = String(ease(group.detail, 0.53, 0.99));
        button.style.setProperty("--size", Math.max(21, size) + "px");
        button.style.setProperty("--hp", (100 * unit.hp) / P.shipHp + "%");
        button.classList.toggle("watched", part === vessel);
        button.classList.toggle("targeted", !!vessel && vessel.aim === part);
        button.setAttribute("aria-pressed", String(part === vessel));
        button.classList.toggle("flagship", slot === 0);
        button.classList.toggle("selected", fleet.id === g.selected);
        button.classList.toggle("critical", unit.hp < P.shipHp / 3);
        button.classList.toggle("multiple", together);
        button.classList.toggle("small", size < 26);
      }
    }
  }
  unwatch() {
    this.watched = null;
    this.request();
  }
  private calcPaths() {
    const g = this.game;
    this.paths = [];
    for (const f of g.mine) {
      if (f.destroyed) continue;
      const cmd = g.pending.find((c) => c.fleetId === f.id && c.type !== "tactic");
      const draft = g.tab === "fleet" && f.id === g.selected && (g.target !== null || g.waypoints.length > 0);
      const plan = draft
        ? g.preview().route
        : cmd
          ? cmd.type === "moveFleet" || cmd.type === "sail"
            ? forecast(g.projected, f, cmd)
            : null
          : forecast(g.projected, f);
      const markers = draft
        ? g.waypoints.length
        : cmd
          ? "waypoints" in cmd
            ? cmd.waypoints?.length
            : 0
          : f.order.kind !== "idle"
            ? f.order.waypoints?.length
            : 0;
      if (plan)
        this.paths.push({
          color: draft ? gold : cyan,
          points: plan.points.map(this.project),
          draft,
          markers: markers ?? 0,
        });
      else if (draft && g.waypoints.length)
        this.paths.push({
          color: gold,
          points: [f.position, ...g.waypoints].map(this.project),
          draft,
          markers: g.waypoints.length,
        });
      if (f.retreat?.phase === "hyperspace")
        this.paths.push({
          color: cyan,
          points: [this.project(f.position), this.project(g.world.systems[f.retreat.target]!.position)],
          draft: false,
          markers: 0,
        });
    }
    this.routesDirty = false;
  }
  private debris: { at: Vec2; start: number; power: number }[] = [];
  private formations = new Map<number, Map<number, Vec2>>();
  private impacts() {
    if (this.reduced.matches) return;
    const current = new Map<number, Map<number, Vec2>>();
    for (const group of this.groups) {
      const slots = new Map<number, Vec2>();
      for (const part of group.vessels) slots.set(part.slot, this.toWorld(part));
      current.set(group.fleet.id, slots);
    }
    for (const [id, previous] of this.formations) {
      const fleet = this.game.world.fleets[id]!;
      if (!fleet.destroyed && !current.has(id)) continue;
      for (const [slot, at] of previous)
        if (!fleet.units[slot]!.hp) {
          this.debris.push({ at, start: this.anim, power: slot === 0 ? 1.5 : 1 });
        }
    }
    this.formations = current;
    this.debris = this.debris.filter((s) => this.anim - s.start < 830);
    const c = this.ctx;
    for (const burst of this.debris) {
      const pos = this.project(burst.at);
      const time = (this.anim - burst.start) / 830;
      const size = clamp(27 * this.unit, 16, 55) * burst.power;
      c.save();
      c.translate(pos.x, pos.y);
      c.globalCompositeOperation = "lighter";
      const r = size * (0.24 + time * 0.82);
      const core = c.createRadialGradient(0, 0, 0, 0, 0, r);
      core.addColorStop(0, "#fffcdf");
      core.addColorStop(0.25, "#ffaf61");
      core.addColorStop(1, "#e1321300");
      c.globalAlpha = (1 - time) ** 3;
      circle(c, 0, 0, r);
      c.fillStyle = core;
      c.fill();
      c.globalAlpha = (1 - time) ** 2;
      circle(c, 0, 0, r * 1.4);
      c.strokeStyle = "#ffb07f";
      c.lineWidth = 1;
      c.stroke();
      for (let i = 1; i <= 16; i++) {
        const angle = noise(i * 71) * Math.PI * 2;
        const distance = (0.1 + time * (1 + noise(i) * 2)) * size;
        const x = Math.cos(angle) * distance,
          y = Math.sin(angle) * distance;
        c.strokeStyle = i % 2 ? "#ffc885" : "#ff6c37";
        c.lineWidth = 0.8 + noise(i);
        line(c, { x: x * 0.72, y: y * 0.72 }, { x, y });
      }
      c.restore();
    }
  }
  private overlay() {
    const c = this.ctx;
    for (const route of this.paths) {
      const { points, color, draft } = route;
      c.save();
      c.strokeStyle = color;
      c.lineWidth = draft ? 2 : 1.6;
      c.shadowColor = color;
      c.shadowBlur = 5;
      c.setLineDash(draft ? [8, 6] : [4, 5]);
      c.lineDashOffset = -this.anim * 0.018;
      c.beginPath();
      for (const p of points) c.lineTo(p.x, p.y);
      c.stroke();
      c.setLineDash([]);
      const dest = points[points.length - 1]!;
      c.shadowBlur = 0;
      for (let i = 1; i <= route.markers; i++) {
        const q = points[i]!;
        circle(c, q.x, q.y, 9);
        c.fillStyle = "#081526";
        c.fill();
        c.stroke();
        c.fillStyle = color;
        c.font = "bold 11px sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(String(i), q.x, q.y + 0.5);
      }
      if (draft && this.game.target !== null && typeof this.game.target === "object") {
        circle(c, dest.x, dest.y, P.engageRange * this.unit);
        c.fillStyle = gold + "0d";
        c.fill();
        c.strokeStyle = gold + "75";
        c.lineWidth = 1;
        c.setLineDash([3, 5]);
        c.stroke();
        c.setLineDash([]);
        c.strokeStyle = gold;
        c.lineWidth = 2;
        circle(c, dest.x, dest.y, 9);
        c.stroke();
        circle(c, dest.x, dest.y, 2);
        c.fillStyle = color;
        c.fill();
      }
      c.restore();
    }
    for (const g of this.groups) {
      const f = g.fleet;
      const color = f.owner === 0 ? cyan : red;
      c.save();
      if (dist(g.anchor, g) > 2 && g.detail < 0.5) {
        c.strokeStyle = color + "85";
        c.setLineDash([2, 3]);
        line(c, g.anchor, g);
        c.setLineDash([]);
        if (f.atSystem === null) {
          circle(c, g.anchor.x, g.anchor.y, 2.2);
          c.fillStyle = color;
          c.fill();
        }
      }
      const leg = f.order.kind === "move" ? f.order.legs[0] : null;
      if (leg?.via === "jump" && !leg.started && !f.inCombat) {
        const charge = leg.charge ?? P.jumpChargeTicks;
        const pct = 1 - charge / (leg.totalCharge ?? P.jumpChargeTicks);
        c.lineWidth = 2;
        c.strokeStyle = color + "48";
        circle(c, g.x, g.y, g.size * 1.27);
        c.stroke();
        c.strokeStyle = color;
        c.shadowBlur = 4;
        c.shadowColor = color;
        c.beginPath();
        c.arc(g.x, g.y, g.size * 1.27, -Math.PI / 2, 2 * Math.PI * pct - Math.PI / 2);
        c.stroke();
      }
      const active = f.tactic && f.tactic.until > this.game.world.tick;
      if (
        g.detail < 0.65 &&
        (f.retreat?.phase === "charging" || f.disabled || (active && f.tactic!.kind === "shield") || g.jumping)
      ) {
        c.strokeStyle = f.disabled ? gold : color;
        c.fillStyle = color + "29";
        circle(c, g.x, g.y, g.size * 1.33);
        c.fill();
        c.stroke();
      }
      if (f.inCombat) drawCombat(c, g, color, this.anim, this.game.world.tick, this.reduced.matches);
      c.restore();
    }
    if (this.watched) {
      const gun = this.groups
        .find((g) => g.fleet.id === this.watched!.fleet)
        ?.vessels.find((v) => v.slot === this.watched!.slot);
      if (gun?.aim) {
        c.save();
        c.strokeStyle = "#ffe29cb0";
        c.lineWidth = 1.5;
        c.setLineDash([3, 6]);
        c.lineDashOffset = -this.anim * 0.025;
        line(c, gun, gun.aim);
        c.restore();
      }
    }
    this.ships.draw(this.groups, c);
    this.impacts();
  }
  draw(now: number) {
    const g = this.game;
    const tick = g.world.tick;
    this.updateCamera(now);
    if (this.lastTick !== tick) {
      if (
        this.lastTick >= 0 &&
        g.clock.userPaused &&
        g.autoPause &&
        !this.followingBattle &&
        g.lastEvents.some((e) => e.type === "combatStarted" && e.fleetId === g.selected)
      ) {
        const p = this.project(g.fleet.position);
        if (p.x < 0 || p.y < 0 || p.x > this.w || p.y > this.h) this.battle(g.selected);
      }
      this.routesDirty = true;
      this.lastTick = tick;
      if (g.clock.paused || g.world.result) this.invalidated = true;
    }
    const interval = this.detailScale > 2 ? 15 : 30;
    if (!this.invalidated && (g.clock.paused || g.world.result || now - this.lastDraw < interval)) return;
    if (!this.w || !this.h) return;
    // Pausing displays the completed tick. Resuming at 0.1x must not rewind a full tick.
    this.visualTick = Math.max(
      this.visualTick,
      tick - (g.clock.paused || g.world.result ? 0 : 1 - g.clock.alpha),
    );
    if (!this.reduced.matches) this.anim = (this.visualTick * 1000) / P.ticksPerSecond;
    if (this.lastSelected !== g.selected) {
      this.lastSelected = g.selected;
      // 交戦の自動停止や艦隊切替で、操作中の艦隊を画面外に置き去りにしない。
      const p = this.project(g.fleet.position);
      const offscreen = p.x < 35 || p.x > this.w - 35 || p.y < 55 || p.y > this.h - 45;
      if (this.followingBattle) this.focusId = g.selected;
      else if (this.focusId !== null || (!this.transition && offscreen)) {
        const follow = this.focusId !== null;
        this.releaseCamera();
        if (follow) this.focusId = g.selected;
        const zoom = Math.min(1.75, this.zoom);
        this.travel(zoom, this.centered(g.fleet.position, zoom), 330);
      }
    }
    if (
      this.followingBattle &&
      this.focusId !== null &&
      !g.world.fleets[this.focusId]!.inCombat &&
      !g.world.result
    ) {
      const f = g.world.fleets[this.focusId]!;
      if (f.destroyed || f.retreat) this.fit();
      else {
        this.followingBattle = false;
        const zoom = 1.75;
        this.travel(zoom, this.centered(f.position, zoom), 520);
      }
    }
    document.body.classList.toggle("battle-tracking", this.followingBattle && this.focusId === g.selected);
    const tracking = document.querySelector<HTMLButtonElement>('[data-do="focus"]');
    if (tracking && tracking.getAttribute("aria-pressed") !== String(this.focusId !== null)) {
      const following = this.focusId !== null;
      tracking.setAttribute("aria-pressed", String(following));
      tracking.title = following ? "艦隊の追尾を解除" : "選択艦隊を追尾";
      tracking.setAttribute("aria-label", tracking.title);
    }
    if (!this.transition && this.focusId !== null) {
      const f = g.world.fleets[this.focusId]!;
      if (f.destroyed) this.focusId = null;
      else {
        const center = this.followingBattle && f.inCombat ? this.centerOfBattle(f) : this.fleetPoint(f);
        const scale = this.followingBattle ? this.battleZoom(f) : this.zoom;
        const { x, y } = this.centered(center, scale);
        if (
          this.followingBattle &&
          (Math.abs(scale - this.zoom) > 0.01 || Math.hypot(x - this.pan.x, y - this.pan.y) > 4)
        ) {
          this.travel(scale, { x, y }, 380);
        } else if (x !== this.pan.x || y !== this.pan.y) {
          this.pan = { x, y };
          this.backgroundDirty = true;
          this.routesDirty = true;
        }
      }
    }
    if (
      this.backgroundDirty ||
      (this.baseTick !== tick && (tick % 10 === 0 || g.lastEvents.length > 0 || tick - this.baseTick >= 10))
    )
      this.backdrop();
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.ctx.drawImage(this.base, 0, 0, this.w, this.h);
    this.positionStars();
    const marker = el("drill-target");
    marker.hidden = !(
      g.drill?.id === "blockade" &&
      g.drill.status === "active" &&
      !g.world.result &&
      !g.world.fleets[0]!.inCombat &&
      g.world.fleets[0]!.order.kind === "idle" &&
      !g.pending.some((c) => c.fleetId === 0) &&
      g.world.fleets[0]!.ships > 0
    );
    if (!marker.hidden) {
      const p = this.project(blockadePoint(g.world));
      marker.style.left = p.x + "px";
      marker.style.top = p.y + "px";
    }
    if (this.pointer && !el("tip").hidden && tick % 10 === 0) this.tooltip(this.pointer);
    this.fleetPositions();
    if (this.routesDirty) this.calcPaths();
    this.overlay();
    this.lastDraw = now;
    this.invalidated = false;
  }
}
function closestEnemy(fleets: Fleet[], f: Fleet) {
  return fleets
    .filter((o) => o.owner !== f.owner && isExposed(o) && dist(o.position, f.position) <= P.engageRange)
    .sort((a, b) => dist(a.position, f.position) - dist(b.position, f.position) || a.id - b.id)[0];
}
