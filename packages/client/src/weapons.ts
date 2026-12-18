import { PLACEHOLDER as P, type Vec2 } from "@slow-armada/sim";
import type { Squadron, Vessel } from "./formation.js";

function flash(c: CanvasRenderingContext2D, p: Vec2, r: number, color: string) {
  if (r <= 0) return;
  const grad = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
  grad.addColorStop(0, "#fffef4");
  grad.addColorStop(0.15, "#fffcea");
  grad.addColorStop(0.37, color + "c0");
  grad.addColorStop(1, color + "00");
  c.fillStyle = grad;
  c.fillRect(p.x - r, p.y - r, r * 2, r * 2);
}

function fire(
  c: CanvasRenderingContext2D,
  gun: Vessel,
  target: Vessel,
  t: number,
  color: string,
  salvo: boolean,
  detail: number,
) {
  // The victim is the simulation target. Pulse cadence visualizes continuous fire.
  const a = gun.angle,
    dx = Math.cos(a),
    dy = Math.sin(a);
  const x = gun.x + dx * gun.size * 0.5,
    y = gun.y + dy * gun.size * 0.5;
  const toX = target.x - dx * target.size * 0.26,
    toY = target.y - dy * target.size * 0.26;
  const r = Math.min(gun.size, target.size);
  const from = Math.max(0, t - (salvo ? 0.39 : 0.18)),
    to = Math.min(1, t);
  c.save();
  c.globalCompositeOperation = "lighter";
  c.lineCap = "round";
  if (t <= 1.2) {
    c.lineWidth = 0.8 + detail * 0.5;
    c.strokeStyle = color + (salvo ? "42" : "27");
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(toX, toY);
    c.stroke();
    const lx = x + (toX - x) * from,
      ly = y + (toY - y) * from;
    const hx = x + (toX - x) * to,
      hy = y + (toY - y) * to;
    const beam = c.createLinearGradient(lx, ly, hx, hy);
    beam.addColorStop(0, color + "18");
    beam.addColorStop(0.68, color);
    beam.addColorStop(1, "#fff8ef");
    c.shadowColor = color;
    c.shadowBlur = detail * 8 + 4;
    c.strokeStyle = beam;
    c.lineWidth = 1.2 + detail + (salvo ? 1.3 : 0);
    c.beginPath();
    c.moveTo(lx, ly);
    c.lineTo(hx, hy);
    c.stroke();
    c.shadowBlur = 0;
    if (t < 0.41) flash(c, { x, y }, r * (0.41 - t) * 0.65, color);
  }
  if (t > 0.96 && t < 1.51) {
    const age = (t - 0.96) / 0.55;
    flash(c, { x: toX, y: toY }, (r * 0.37 + 3) * (1 - age), "#ffb04a");
    if (detail > 0.5) {
      c.strokeStyle = "rgba(255,194,100," + (1 - age) + ")";
      c.lineWidth = 1.4;
      const d = age * r * 0.56;
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const h = a + i * 2.27,
          vx = Math.cos(h) * d,
          vy = Math.sin(h) * d;
        c.moveTo(toX + vx * 0.6, toY + vy * 0.6);
        c.lineTo(toX + vx, toY + vy);
      }
      c.stroke();
    }
  }
  c.restore();
}

export function drawCombat(
  c: CanvasRenderingContext2D,
  g: Squadron,
  color: string,
  time: number,
  tick: number,
  reduced: boolean,
) {
  const f = g.fleet;
  const active = f.tactic && f.tactic.until > tick && !f.disabled;
  const salvo = !!active && f.tactic!.kind === "salvo";
  const shield = active && f.tactic!.kind === "shield";
  for (const gun of g.vessels) {
    const { x, y, size, slot, aim } = gun;
    const unit = f.units[slot]!;
    if (g.detail > 0 && (shield || f.disabled || f.retreat)) {
      c.save();
      c.translate(x, y);
      c.rotate(gun.angle);
      c.globalAlpha = g.detail;
      const tint = f.disabled ? "#ffcc65" : color;
      const r = size * 0.82;
      const bubble = c.createRadialGradient(0, 0, r * 0.25, 0, 0, r);
      bubble.addColorStop(0, tint + "04");
      bubble.addColorStop(0.82, tint + "17");
      bubble.addColorStop(1, tint + "96");
      c.beginPath();
      c.ellipse(0, 0, r, size * 0.51, 0, 0, Math.PI * 2);
      c.lineWidth = 1.4;
      c.strokeStyle = tint + "ba";
      c.fillStyle = bubble;
      if (f.retreat || f.disabled) c.setLineDash([6, 4]);
      c.fill();
      c.stroke();
      c.restore();
    }
    if (g.detail > 0.5 && unit.hp < P.shipHp * 0.44 && !reduced) {
      const phase = ((time + slot * 121) % 710) / 710;
      flash(
        c,
        { x: x - size * 0.29 * Math.cos(gun.angle), y: y - size * 0.29 * Math.sin(gun.angle) },
        size * (0.21 + 0.08 * Math.sin(phase * 6.28)),
        "#ff7635",
      );
    }
    if (!aim || f.retreat || f.disabled) continue;
    const phase = (time + slot * 191 + f.id * 263) % (salvo ? 625 : 1180);
    fire(c, gun, aim, reduced ? 0.68 : phase / (salvo ? 373 : 602), color, salvo, g.detail);
  }
}
