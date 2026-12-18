import * as THREE from "three";
import { el } from "./ui.js";

import type { Squadron } from "./formation.js";

type Point = [number, number, number];

// Profiles use a +X bow. Paint each facet once so the map and WebGL fallback
// have identical markings, armor seams, engines and faction silhouettes.
function hull(hostile: boolean) {
  const facets: { xyz: Point[]; tint: number }[] = [];
  const plasma = hostile ? 0xff5336 : 0x2ceeff,
    hot = hostile ? 0xffdcc5 : 0xdbffff;
  const trim = hostile ? 0xe65f42 : 0x4595be,
    metal = hostile ? 0x883447 : 0x2f526e;
  const dark = hostile ? 0x311e35 : 0x15273d,
    panel = hostile ? 0x873f48 : 0x58758f;
  const silver = hostile ? 0xff9c79 : 0xc8e6fa,
    edge = hostile ? 0xffdbac : 0xf7feff;
  function face(tint: number, a: Point, b: Point, c: Point, d?: Point) {
    facets.push({ xyz: [a, b, c], tint });
    if (d) facets.push({ xyz: [a, c, d], tint });
  }
  // Cross-sections [x, half-beam, height], beveled deck and independent side armor.
  function body(y: number, base: number, profile: Point[], paint: number, lip: number, side: number) {
    let last: Point[] = [];
    for (const [x, r, h] of profile) {
      const next: Point[] = [
        [x, y - r, base],
        [x, y - r * 0.57, base + h * 0.85],
        [x, y + r * 0.48, base + h],
        [x, y + r, base],
      ];
      if (last.length)
        [side, paint, lip].forEach((t, i) => face(t, last[i]!, last[i + 1]!, next[i + 1]!, next[i]!));
      else face(side, next[0]!, next[1]!, next[2]!, next[3]!);
      last = next;
    }
    face(side, last[0]!, last[1]!, last[2]!, last[3]!);
  }
  function detail(x: number, y: number, z: number, dx: number, dy: number, paint: number) {
    face(paint, [x, y - dy, z], [x + dx, y - dy, z], [x + dx, y + dy, z], [x, y + dy, z]);
  }

  body(
    0,
    0,
    [
      [-0.45, 0.12, 0.065],
      [-0.26, 0.15, 0.088],
      [0.1, 0.115, 0.084],
      [0.38, 0.06, 0.047],
      [0.56, 0.012, 0.02],
    ],
    metal,
    panel,
    dark,
  );
  for (const k of [-1, 1]) {
    const outer = hostile ? 0.222 : 0.2;
    // Swept outriggers and hull cutouts.
    face(
      metal,
      [-0.42, k * 0.08, 0.02],
      [-0.33, k * 0.288, 0.016],
      [-0.1, k * outer, 0.03],
      [0.24, k * 0.07, 0.042],
    );
    face(
      trim,
      [-0.36, k * 0.09, 0.03],
      [-0.32, k * 0.275, 0.026],
      [-0.24, k * 0.22, 0.035],
      [0.04, k * 0.097, 0.044],
    );
    if (hostile) {
      body(
        k * 0.176,
        0.025,
        [
          [-0.43, 0.083, 0.041],
          [-0.16, 0.075, 0.054],
          [0.22, 0.042, 0.042],
          [0.48, 0.003, 0.006],
        ],
        trim,
        silver,
        metal,
      );
      body(
        k * 0.267,
        0.025,
        [
          [-0.32, 0.042, 0.02],
          [-0.24, 0.047, 0.032],
          [0.085, 0.005, 0.005],
        ],
        panel,
        plasma,
        dark,
      );
      detail(0.055, k * 0.175, 0.083, 0.145, 0.009, hot);
    } else {
      body(
        k * 0.16,
        0.018,
        [
          [-0.49, 0.077, 0.047],
          [-0.27, 0.085, 0.071],
          [0.015, 0.054, 0.047],
          [0.19, 0.013, 0.014],
        ],
        silver,
        edge,
        metal,
      );
      body(
        k * 0.249,
        0.01,
        [
          [-0.36, 0.035, 0.023],
          [-0.24, 0.046, 0.04],
          [-0.015, 0.003, 0.01],
        ],
        trim,
        silver,
        metal,
      );
      detail(-0.31, k * 0.16, 0.097, 0.173, 0.017, dark);
      detail(-0.275, k * 0.16, 0.1, 0.084, 0.009, plasma);
    }
    // Paired aft cowlings and bright reaction chambers.
    const y = k * 0.123;
    body(
      y,
      0.054,
      [
        [-0.532, 0.047, 0.04],
        [-0.47, 0.052, 0.056],
        [-0.36, 0.049, 0.047],
        [-0.3, 0.024, 0.038],
      ],
      dark,
      panel,
      metal,
    );
    detail(-0.537, y, 0.103, 0.032, 0.038, plasma);
    detail(-0.538, y, 0.106, 0.017, 0.031, hot);
    for (let j = 0; j < 3; j++) detail(-0.464 + j * 0.041, y, 0.115, 0.014, 0.035, j === 0 ? trim : panel);
    body(
      k * 0.077,
      0.067,
      [
        [0.018, 0.03, 0.042],
        [0.111, 0.033, 0.036],
        [0.32, 0.006, 0.016],
      ],
      silver,
      edge,
      metal,
    );
    detail(0.148, k * 0.076, 0.101, 0.176, 0.009, trim);
    detail(0.309, k * 0.076, 0.102, 0.04, 0.009, plasma);
  }
  body(
    0,
    0.071,
    [
      [-0.451, 0.059, 0.041],
      [-0.2, 0.105, 0.064],
      [-0.088, 0.095, 0.06],
      [0.16, 0.043, 0.028],
      [0.38, 0.014, 0.001],
    ],
    panel,
    silver,
    metal,
  );
  body(
    0,
    0.014,
    [
      [0.18, 0.058, 0.085],
      [0.38, 0.064, 0.063],
      [0.576, 0.017, 0.018],
    ],
    silver,
    edge,
    metal,
  );
  detail(0.21, 0, 0.107, 0.158, 0.012, metal);
  detail(0.29, 0, 0.11, 0.069, 0.008, plasma);
  body(
    0,
    0.113,
    [
      [-0.29, 0.06, 0.025],
      [-0.175, 0.072, 0.071],
      [-0.029, 0.065, 0.052],
      [0.103, 0.013, 0.011],
    ],
    silver,
    edge,
    dark,
  );
  body(
    0,
    0.165,
    [
      [-0.176, 0.05, 0.02],
      [-0.083, 0.045, 0.025],
      [0.018, 0.022, 0.003],
    ],
    dark,
    trim,
    metal,
  );
  detail(-0.112, 0, 0.196, 0.049, 0.04, plasma);
  detail(-0.079, 0, 0.197, 0.018, 0.035, hot);
  detail(-0.391, 0, 0.143, 0.092, 0.021, plasma);

  const v: number[] = [],
    c: number[] = [];
  for (const facet of facets) {
    const rgb = new THREE.Color(facet.tint);
    for (const p of facet.xyz) {
      v.push(...p);
      c.push(rgb.r, rgb.g, rgb.b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(192, 128);
  ctx.scale(300, -300);
  const depth = (p: (typeof facets)[number]) => p.xyz.reduce((s, i) => s + i[2], 0);
  for (const { xyz, tint } of facets.sort((a, b) => depth(a) - depth(b))) {
    ctx.fillStyle = ctx.strokeStyle = "#" + tint.toString(16).padStart(6, "0");
    ctx.lineWidth = 0.003;
    ctx.beginPath();
    for (const [x, y, z] of xyz) ctx.lineTo(x, y + z * 0.22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  return { geo, canvas };
}

/** WebGL2 is optional. The tactical canvas draws silhouettes if the GPU context is absent or lost. */
export class Ships {
  private models = [hull(false), hull(true)];
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(0, 1, 0, -1, 0.1, 500);
  private renderer: THREE.WebGLRenderer | null = null;
  private batches: THREE.InstancedMesh[] = [];
  private temp = new THREE.Object3D();
  private lost = false;

  constructor(redraw: () => void) {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
    if (!gl) return;
    this.renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.setClearColor(0x000000, 0);
    this.camera.position.z = 200;
    for (const model of this.models) {
      const batch = new THREE.InstancedMesh(
        model.geo,
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
        }),
        64,
      );
      batch.frustumCulled = false;
      this.batches.push(batch);
      this.scene.add(batch);
    }
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
      canvas.hidden = true;
      redraw();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.lost = false;
      canvas.hidden = false;
      redraw();
    });
    el("ships").append(canvas);
  }
  resize(w: number, h: number) {
    this.camera.right = w;
    this.camera.bottom = -h;
    this.camera.updateProjectionMatrix();
    this.renderer?.setSize(w, h, false);
  }
  draw(groups: Squadron[], ctx: CanvasRenderingContext2D) {
    const gpu = this.renderer && !this.lost;
    for (const batch of this.batches) batch.count = 0;
    for (const g of groups) {
      const batch = this.batches[g.fleet.owner];
      const color = g.fleet.owner === 0 ? "#49f9ff" : "#ff6250";
      for (const ship of g.vessels) {
        const { x, y, size } = ship;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ship.angle);
        if (!g.fleet.disabled) {
          const len = size * (g.jumping ? 2.82 : 0.29 + ship.thrust * 0.82);
          const flame = ctx.createLinearGradient(-len - size * 0.51, 0, -size * 0.475, 0);
          flame.addColorStop(0, color + "00");
          flame.addColorStop(0.72, color + "ae");
          flame.addColorStop(0.9, color);
          flame.addColorStop(1, "#ffffff");
          ctx.fillStyle = flame;
          ctx.shadowColor = color;
          ctx.shadowBlur = Math.min(11, size * 0.19);
          for (const k of [-1, 1]) {
            const y = k * size * 0.123;
            ctx.beginPath();
            ctx.moveTo(-len - size * 0.51, y);
            ctx.lineTo(-size * 0.485, y + size * 0.046);
            ctx.lineTo(-size * 0.485, y - size * 0.046);
            ctx.fill();
          }
        }
        if (gpu && batch) {
          this.temp.position.set(x, -y, 0);
          this.temp.rotation.set(-0.25 + ship.bank * 0.72, 0, -ship.angle, "ZXY");
          this.temp.scale.setScalar(size);
          this.temp.updateMatrix();
          batch.setMatrixAt(batch.count++, this.temp.matrix);
        } else {
          ctx.shadowBlur = 0;
          ctx.drawImage(
            this.models[g.fleet.owner]!.canvas,
            -size * 0.64,
            (-size * 128) / 300,
            size * 1.28,
            (size * 256) / 300,
          );
        }
        ctx.restore();
      }
    }
    if (gpu) {
      for (const batch of this.batches) batch.instanceMatrix.needsUpdate = true;
      this.renderer!.render(this.scene, this.camera);
    }
  }
}
