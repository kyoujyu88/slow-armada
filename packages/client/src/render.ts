import * as THREE from "three";
import {
  PLACEHOLDER,
  isLaneClosed,
  isVisibleTo,
  type FactionId,
  type Fleet,
  type FleetId,
  type HazardKind,
  type Vec2,
  type WorldState,
} from "@slow-armada/sim";

/** 勢力の仮の色。勢力ごとのデザインは未決。 */
export const FACTION_COLORS = [0x4fc3ff, 0xff6b5a, 0x8dff7a, 0xffd34f];
const NEUTRAL_COLOR = 0x8a96aa;

/** 宙域の仮の色と濃さ。 */
const HAZARD_LOOK: Record<HazardKind, { color: number; opacity: number }> = {
  reef: { color: 0x9a7a4a, opacity: 0.22 },
  dark: { color: 0x000000, opacity: 0.85 },
  storm: { color: 0x6a8cff, opacity: 0.16 },
};
const LANE_OPEN = new THREE.Color(0x1f3a66);
const LANE_CLOSED = new THREE.Color(0x7a2a3a);

const FLEET_OFFSETS: Vec2[] = [
  { x: -16, y: 20 },
  { x: 16, y: 20 },
  { x: -16, y: -20 },
  { x: 16, y: -20 },
];

/**
 * 見下ろし型の最小の表示。核の状態を読むだけで、書き換えない。
 * 星系は丸（持ち主の色の輪つき）、ハイパーレーンは線（嵐で閉じている間は赤）、
 * 宙域は円、艦隊は三角で描く（形と色はすべて仮）。
 * 見ている勢力（viewer）から見えない敵艦隊は描かない。
 */
export class Renderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.OrthographicCamera;
  private readonly fleetMeshes = new Map<FleetId, THREE.Mesh>();
  private readonly ringMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly laneMaterials: THREE.LineBasicMaterial[] = [];
  private readonly stormMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly selection: THREE.Mesh;
  private readonly viewSize: number;
  /** 最後に描いた艦隊の位置（クリックで選ぶのに使う）。 */
  readonly drawnFleets = new Map<FleetId, Vec2>();

  constructor(
    private readonly container: HTMLElement,
    world: WorldState,
    private readonly viewer: FactionId,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(0x04060c);
    container.appendChild(this.renderer.domElement);

    const b = boundsOf(world);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    this.viewSize = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 1.1 + 80;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    this.camera.position.set(cx, cy, 100);
    this.camera.lookAt(cx, cy, 0);

    this.buildStatic(world);
    for (const fleet of world.fleets) {
      const color = FACTION_COLORS[fleet.owner % FACTION_COLORS.length]!;
      const mesh = new THREE.Mesh(
        new THREE.CircleGeometry(13, 3),
        new THREE.MeshBasicMaterial({ color, transparent: true }),
      );
      mesh.position.z = 3;
      this.scene.add(mesh);
      this.fleetMeshes.set(fleet.id, mesh);
    }
    this.selection = new THREE.Mesh(
      new THREE.RingGeometry(18, 21, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.selection.position.z = 2.5;
    this.selection.visible = false;
    this.scene.add(this.selection);

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  /** 画面上の位置を宇宙の座標に直す。 */
  screenToWorld(clientX: number, clientY: number): Vec2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
    const v = new THREE.Vector3(nx, ny, 0).unproject(this.camera);
    return { x: v.x, y: v.y };
  }

  /** alpha は前の刻みと今の刻みのあいだの位置（0〜1）。見た目だけ滑らかにする。 */
  draw(
    world: WorldState,
    previous: ReadonlyMap<FleetId, Vec2>,
    alpha: number,
    selected: FleetId | null,
    now: number,
  ): void {
    const t = Math.min(Math.max(alpha, 0), 1);

    for (const system of world.systems) {
      const mat = this.ringMaterials[system.id];
      if (!mat) continue;
      const owner = system.owner;
      mat.color.set(owner === null ? NEUTRAL_COLOR : FACTION_COLORS[owner % FACTION_COLORS.length]!);
      // 奪われかけている星系は点滅させる
      mat.opacity = system.capture ? 0.35 + 0.45 * Math.abs(Math.sin(now / 250)) : 0.8;
    }
    world.hyperlanes.forEach((lane, i) => {
      this.laneMaterials[i]?.color.copy(isLaneClosed(world, lane) ? LANE_CLOSED : LANE_OPEN);
    });
    for (const m of this.stormMaterials) m.opacity = 0.12 + 0.06 * Math.sin(now / 400);

    const perSystem = new Map<number, number>();
    this.drawnFleets.clear();
    this.selection.visible = false;
    for (const fleet of world.fleets) {
      const mesh = this.fleetMeshes.get(fleet.id);
      if (!mesh) continue;
      if (!this.isShown(world, fleet)) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const prev = previous.get(fleet.id) ?? fleet.position;
      let x = prev.x + (fleet.position.x - prev.x) * t;
      let y = prev.y + (fleet.position.y - prev.y) * t;
      if (fleet.atSystem !== null) {
        // 同じ星系にいる艦隊が重ならないよう、少しずらして描く
        const k = perSystem.get(fleet.atSystem) ?? 0;
        perSystem.set(fleet.atSystem, k + 1);
        const off = FLEET_OFFSETS[k % FLEET_OFFSETS.length]!;
        x += off.x;
        y += off.y;
      }
      mesh.position.x = x;
      mesh.position.y = y;
      const dx = fleet.position.x - prev.x;
      const dy = fleet.position.y - prev.y;
      if (dx !== 0 || dy !== 0) mesh.rotation.z = Math.atan2(dy, dx);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const scale = 0.55 + 0.45 * (fleet.ships / PLACEHOLDER.shipsPerFleet);
      mesh.scale.set(scale, scale, 1);
      if (fleet.retreat?.phase === "charging") mat.opacity = 0.4 + 0.6 * Math.abs(Math.sin(now / 120));
      else if (fleet.retreat?.phase === "hyperspace") mat.opacity = 0.35;
      else mat.opacity = 1;
      this.drawnFleets.set(fleet.id, { x, y });
      if (fleet.id === selected) {
        this.selection.visible = true;
        this.selection.position.x = x;
        this.selection.position.y = y;
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  private isShown(world: WorldState, fleet: Fleet): boolean {
    if (fleet.destroyed) return false;
    if (fleet.owner === this.viewer) return true;
    return isVisibleTo(world, fleet, this.viewer);
  }

  private buildStatic(world: WorldState): void {
    for (const h of world.hazards) {
      const look = HAZARD_LOOK[h.kind];
      const material = new THREE.MeshBasicMaterial({
        color: look.color,
        transparent: true,
        opacity: look.opacity,
      });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(h.radius, 48), material);
      // 暗黒空間は星系や艦隊より手前に描いて、中を見えにくくする
      disc.position.set(h.center.x, h.center.y, h.kind === "dark" ? 2.8 : 0.2);
      this.scene.add(disc);
      if (h.kind === "storm") this.stormMaterials.push(material);
      const edge = new THREE.Mesh(
        new THREE.RingGeometry(h.radius - 1.5, h.radius, 64),
        new THREE.MeshBasicMaterial({
          color: h.kind === "dark" ? 0x3a2a55 : look.color,
          transparent: true,
          opacity: 0.6,
        }),
      );
      edge.position.set(h.center.x, h.center.y, 2.9);
      this.scene.add(edge);
    }

    for (const lane of world.hyperlanes) {
      const a = world.systems[lane.a];
      const b = world.systems[lane.b];
      if (!a || !b) continue;
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(a.position.x, a.position.y, 0.4),
        new THREE.Vector3(b.position.x, b.position.y, 0.4),
      ]);
      const material = new THREE.LineBasicMaterial({
        color: LANE_OPEN.clone(),
        transparent: true,
        opacity: 0.9,
      });
      this.scene.add(new THREE.Line(geometry, material));
      this.laneMaterials.push(material);
    }

    const starGeometry = new THREE.CircleGeometry(8, 24);
    const starMaterial = new THREE.MeshBasicMaterial({ color: 0xfff2c4 });
    const ringGeometry = new THREE.RingGeometry(11, 15, 32);
    for (const system of world.systems) {
      const ringMaterial = new THREE.MeshBasicMaterial({
        color: NEUTRAL_COLOR,
        transparent: true,
        opacity: 0.8,
      });
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      ring.position.set(system.position.x, system.position.y, 1);
      const star = new THREE.Mesh(starGeometry, starMaterial);
      star.position.set(system.position.x, system.position.y, 1.2);
      this.scene.add(ring, star);
      this.ringMaterials[system.id] = ringMaterial;
    }
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    const aspect = w / Math.max(h, 1);
    const half = this.viewSize / 2;
    if (aspect >= 1) {
      this.camera.left = -half * aspect;
      this.camera.right = half * aspect;
      this.camera.top = half;
      this.camera.bottom = -half;
    } else {
      this.camera.left = -half;
      this.camera.right = half;
      this.camera.top = half / aspect;
      this.camera.bottom = -half / aspect;
    }
    this.camera.updateProjectionMatrix();
  }
}

function boundsOf(world: WorldState) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of world.systems) {
    minX = Math.min(minX, s.position.x);
    minY = Math.min(minY, s.position.y);
    maxX = Math.max(maxX, s.position.x);
    maxY = Math.max(maxY, s.position.y);
  }
  for (const h of world.hazards) {
    minX = Math.min(minX, h.center.x - h.radius);
    minY = Math.min(minY, h.center.y - h.radius);
    maxX = Math.max(maxX, h.center.x + h.radius);
    maxY = Math.max(maxY, h.center.y + h.radius);
  }
  if (!Number.isFinite(minX)) return { minX: -500, minY: -500, maxX: 500, maxY: 500 };
  return { minX, minY, maxX, maxY };
}
