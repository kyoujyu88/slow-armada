import * as THREE from "three";
import type { Vec2, WorldState } from "@slow-armada/sim";

/** 勢力の仮の色。勢力ごとのデザインは未決。 */
const FACTION_COLORS = [0x4fc3ff, 0xff6b5a, 0x8dff7a, 0xffd34f];

/**
 * 見下ろし型の最小の表示。核の状態を読むだけで、書き換えない。
 * 星系は丸、ハイパーレーンは線、艦隊は三角で描く（形はすべて仮）。
 */
export class Renderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.OrthographicCamera;
  private readonly fleetMeshes = new Map<number, THREE.Mesh>();
  private readonly viewSize: number;

  constructor(
    private readonly container: HTMLElement,
    world: WorldState,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(0x04060c);
    container.appendChild(this.renderer.domElement);

    this.viewSize = boundsOf(world) * 1.2;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    this.camera.position.set(0, 0, 100);
    this.camera.lookAt(0, 0, 0);

    this.buildStatic(world);
    for (const fleet of world.fleets) {
      const color = FACTION_COLORS[fleet.owner % FACTION_COLORS.length]!;
      const mesh = new THREE.Mesh(
        new THREE.CircleGeometry(14, 3),
        new THREE.MeshBasicMaterial({ color }),
      );
      mesh.position.z = 2;
      this.scene.add(mesh);
      this.fleetMeshes.set(fleet.id, mesh);
    }

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  /** alpha は前の刻みと今の刻みのあいだの位置（0〜1）。見た目だけ滑らかにする。 */
  draw(world: WorldState, previous: ReadonlyMap<number, Vec2>, alpha: number): void {
    const t = Math.min(Math.max(alpha, 0), 1);
    for (const fleet of world.fleets) {
      const mesh = this.fleetMeshes.get(fleet.id);
      if (!mesh) continue;
      const prev = previous.get(fleet.id) ?? fleet.position;
      const x = prev.x + (fleet.position.x - prev.x) * t;
      const y = prev.y + (fleet.position.y - prev.y) * t;
      // 同じ星系にいる艦隊が重ならないよう、少しずらして描く
      const offset = (fleet.id % 4) * 10 - 15;
      mesh.position.x = x + offset;
      mesh.position.y = y + 18;
      const dx = fleet.position.x - prev.x;
      const dy = fleet.position.y - prev.y;
      if (dx !== 0 || dy !== 0) mesh.rotation.z = Math.atan2(dy, dx);
    }
    this.renderer.render(this.scene, this.camera);
  }

  private buildStatic(world: WorldState): void {
    const lanePoints: number[] = [];
    for (const lane of world.hyperlanes) {
      const a = world.systems[lane.a];
      const b = world.systems[lane.b];
      if (!a || !b) continue;
      lanePoints.push(a.position.x, a.position.y, 0, b.position.x, b.position.y, 0);
    }
    const laneGeometry = new THREE.BufferGeometry();
    laneGeometry.setAttribute("position", new THREE.Float32BufferAttribute(lanePoints, 3));
    this.scene.add(
      new THREE.LineSegments(
        laneGeometry,
        new THREE.LineBasicMaterial({ color: 0x1f3a66, transparent: true, opacity: 0.8 }),
      ),
    );

    const starGeometry = new THREE.CircleGeometry(9, 24);
    const starMaterial = new THREE.MeshBasicMaterial({ color: 0xfff2c4 });
    const haloGeometry = new THREE.CircleGeometry(20, 24);
    const haloMaterial = new THREE.MeshBasicMaterial({
      color: 0xffd98a,
      transparent: true,
      opacity: 0.15,
    });
    for (const system of world.systems) {
      const halo = new THREE.Mesh(haloGeometry, haloMaterial);
      halo.position.set(system.position.x, system.position.y, 0.5);
      const star = new THREE.Mesh(starGeometry, starMaterial);
      star.position.set(system.position.x, system.position.y, 1);
      this.scene.add(halo, star);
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

function boundsOf(world: WorldState): number {
  let max = 1;
  for (const s of world.systems) {
    max = Math.max(max, Math.abs(s.position.x), Math.abs(s.position.y));
  }
  return max * 2;
}
