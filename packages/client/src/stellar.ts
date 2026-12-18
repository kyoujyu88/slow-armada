import { systemYield, type Planet, type StarClass, type StarSystem, type Vec2 } from "@slow-armada/sim";
import { el, icon } from "./ui.js";

const suns = {
  M: ["赤色", "#ff7553"],
  K: ["橙色", "#ffa342"],
  G: ["黄色", "#ffce68"],
  F: ["黄白色", "#ffecbb"],
  A: ["白色", "#bfe5ff"],
  B: ["青白色", "#78baff"],
} as const;
const surface = {
  ocean: [0, "海洋"],
  forest: [3, "森林"],
  archipelago: [6, "群島"],
  desert: [1, "砂漠"],
  ammonia: [2, "氷巨星"],
  ice: [4, "氷雪"],
  volcanic: [5, "火山"],
  gas: [7, "ガス巨星"],
  rock: [8, "岩石"],
} as const;
const ordinals = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ", "Ⅶ", "Ⅷ"];
export const ease = (x: number, min: number, max: number) => {
  const t = Math.min(1, Math.max(0, (x - min) / (max - min)));
  return t * t * (3 - 2 * t);
};
const textures = new Map<StarClass, string>();

// 6種類の恒星を、対流の粒状斑・周縁減光・高温の縁を持つ小さな円盤としてキャッシュする。
function photosphere(type: StarClass) {
  const cached = textures.get(type);
  if (cached) return cached;
  const n = 144,
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(n, n);
  const rgb = suns[type][1]
    .slice(1)
    .match(/../g)!
    .map((s) => parseInt(s, 16));
  let seed = type.charCodeAt(0) * 239;
  const field = Float32Array.from(
    { length: 256 * 256 },
    () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296,
  );
  const cell = (x: number, y: number) => field[(x & 255) + ((y & 255) << 8)]!;
  const noise = (x: number, y: number) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      a = ease(x - i, 0, 1),
      b = ease(y - j, 0, 1);
    return (
      ((1 - a) * cell(i, j) + a * cell(i + 1, j)) * (1 - b) +
      ((1 - a) * cell(i, j + 1) + a * cell(i + 1, j + 1)) * b
    );
  };
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (2 * x + 1) / n - 1,
        v = (2 * y + 1) / n - 1,
        d = Math.sqrt(u * u + v * v);
      if (d >= 1) continue;
      const mu = Math.sqrt(1 - d * d);
      const a = (u + 1) * 9 + mu * 2,
        b = (v + 1) * 9 + mu * 3;
      const low = noise(a * 0.5, b * 0.5);
      const cells =
        noise(a * 1.7 + low, b * 1.7) + 0.66 * noise(a * 3.8, b * 3.8 + low) + 0.4 * noise(a * 8, b * 8);
      const fine = 0.3 * cell(x, y) + 0.24 * low + 0.33 * cells;
      const light = 0.42 + fine * 0.65 + mu * 0.37 + ease(d, 0.95, 1) * 0.56;
      const v0 = (y * n + x) * 4;
      for (let k = 0; k < 3; k++) image.data[v0 + k] = rgb[k]! * light + (light - 1) * 138;
      image.data[v0 + 3] = Math.min(1, ((1 - d) * n) / 2) * 255;
    }
  ctx.putImageData(image, 0, 0);
  const texture = "url(" + canvas.toDataURL() + ")";
  textures.set(type, texture);
  return texture;
}

export function starName(s: StarSystem) {
  return s.star + "型 " + suns[s.star][0] + "恒星";
}
export function planetTitle(s: StarSystem, i: number) {
  const p = s.planets[i]!;
  return (
    s.name +
    " " +
    ordinals[i] +
    " ・ " +
    (p.kind === "habitable" ? "居住可能惑星" : "資源惑星") +
    "（" +
    surface[p.surface][1] +
    "）"
  );
}
export function starTitle(s: StarSystem) {
  const y = systemYield(s);
  return starName(s) + "　居住可能 " + y.habitable + " ・ 資源 " + y.resource;
}
export function yieldTitle(s: StarSystem) {
  const y = systemYield(s);
  return (
    "研究 ＋" +
    y.research +
    "　交易 ＋" +
    y.routePoints +
    " / 路　採掘 資金 ＋" +
    y.mineCredits +
    "・経済 ＋" +
    y.minePoints
  );
}
export function planetIcon(p: Planet) {
  const i = surface[p.surface][0];
  return (
    '<i class="globe ' +
    p.kind +
    '" style="background-position:' +
    (i % 3) * 50 +
    "% " +
    Math.floor(i / 3) * 50 +
    '%"></i>'
  );
}

export function sun(s: StarSystem) {
  return '<i class="stellar" style="--sun:' + suns[s.star][1] + '"></i>';
}

/** 星図と施設画面のどちらからも、所有者に関係なく惑星系を確認できる。 */
export function survey(s: StarSystem, full = false) {
  const y = systemYield(s);
  const summary = starTitle(s) + "\n" + yieldTitle(s) + "\n星系";
  return (
    '<button class="survey' +
    (full ? " detailed" : "") +
    '" data-do="inspect-' +
    s.id +
    '" title="' +
    summary +
    'を拡大・解除（Z）" aria-label="' +
    s.name +
    "星系の拡大・解除　" +
    summary +
    '">' +
    (full
      ? '<span class="system-strip">' +
        sun(s) +
        s.planets
          .map((p, i) => '<span title="' + planetTitle(s, i) + '">' + planetIcon(p) + "</span>")
          .join("") +
        "<small>" +
        s.star +
        "型</small></span>"
      : "") +
    '<span class="census"><span class="livable">' +
    icon("planet", 14) +
    "居住可能 <b>" +
    y.habitable +
    '</b></span><span class="ores">' +
    icon("industry", 14) +
    "資源 <b>" +
    y.resource +
    '</b></span><span class="zoom-to">' +
    icon("focus", 14) +
    "<span>拡大</span><span>星図へ</span></span></span></button>"
  );
}

export class SystemView {
  private orbs: HTMLButtonElement[][] = [];
  init(systems: StarSystem[], stars: HTMLButtonElement[], choose: (id: number) => void) {
    const root = el("orbits");
    root.replaceChildren();
    this.orbs = systems.map((s) => {
      stars[s.id]!.style.setProperty("--photosphere", photosphere(s.star));
      return s.planets.map((planet, i) => {
        const b = document.createElement("button");
        b.className = "satellite " + planet.kind;
        b.setAttribute("aria-label", planetTitle(s, i));
        b.dataset.planet = s.id + "-" + i;
        b.innerHTML =
          planetIcon(planet) +
          "<span>" +
          ordinals[i] +
          "　" +
          (planet.kind === "habitable" ? "居住" : "資源") +
          "</span>";
        b.hidden = true;
        b.addEventListener("click", () => choose(s.id));
        root.append(b);
        return b;
      });
    });
  }
  draw(
    c: CanvasRenderingContext2D,
    s: StarSystem,
    p: Vec2,
    unit: number,
    time: number,
    width: number,
    height: number,
    combat: boolean,
    detail: number,
  ) {
    const nodes = this.orbs[s.id]!;
    const extent = 62 * unit + 54;
    if (!detail || p.x < -extent || p.y < -extent || p.x > width + extent || p.y > height + extent) {
      for (const b of nodes) if (!b.hidden) b.hidden = true;
      return;
    }
    const angle = ((s.id % 5) - 2) * 0.08,
      tilt = 0.76 + (s.id % 4) * 0.04;
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    const shade = combat ? 0.34 : 1;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(angle);
    c.globalAlpha = detail * shade;
    c.lineWidth = 1;
    for (const [i, planet] of s.planets.entries()) {
      const b = nodes[i]!;
      const orbit = 14 + 6.15 * i;
      const r = orbit * unit;
      const t = 2.4 * i + s.id * 1.63 + 0.37 + time * 0.005 * Math.pow(14 / orbit, 1.5);
      const x = r * Math.cos(t),
        y = r * tilt * Math.sin(t);
      c.beginPath();
      c.ellipse(0, 0, r, r * tilt, 0, 0, 2 * Math.PI);
      c.strokeStyle = planet.kind === "habitable" ? "#64ddd450" : "#c7b59447";
      c.stroke();
      const px = p.x + x * cos - y * sin,
        py = p.y + x * sin + y * cos;
      b.hidden = px < -60 || py < -60 || px > width + 60 || py > height + 60;
      if (b.hidden) continue;
      const gas = planet.surface === "gas" || planet.surface === "ammonia";
      const size = Math.min(68, (gas ? 5 : planet.kind === "habitable" ? 4.1 : 3.4) * unit);
      b.style.transform = "translate(" + px + "px," + py + "px)";
      b.style.setProperty("--diameter", size + "px");
      b.style.opacity = String(detail * shade);
      b.style.pointerEvents = detail > 0.65 && !combat ? "auto" : "none";
      b.classList.toggle("labeled", unit > 4.6 && !combat);
    }
    c.restore();
  }
}
