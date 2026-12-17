// Canvas drawing: a flat, screen printed dusk. Everything is drawn from the simulation state each frame.
import { bandOf, DEG, type Hill, inrunPoint, sAtX, surfaceAtS } from './sim/hill.ts';
import { CUE_TIME, GUIDE_MARGIN, type JumpState, TELEMARK_TIME, ZONE_TIME } from './sim/jump.ts';

export const INK = '#141b3c';
const SKY = ['#1d2550', '#33346f', '#6a4685', '#b85a80', '#ee8a68', '#fbc884'];
const SUN = '#ffe7ad';
const RANGE = ['#7a5a96', '#4f4585', '#2c3266'];
const SNOW = '#f3f6fd';
const STRATA = ['#dde5f7', '#c5d0ee', '#adbbe3', '#97a7d6'];
const SPRUCE = ['#16303f', '#1f4250'];
const SUIT = '#ff4b2e';
const GOLD = '#ffd23f';
const TEAL = '#19c3a6';
const RED = '#e8243c';

export interface Mark {
  s: number;
  label: string;
  color: string;
}

export interface FloatText {
  text: string;
  x: number;
  y: number;
  age: number;
  color: string;
  /** Rides above the jumper instead of staying at a place on the hill. */
  follow: boolean;
}

/** A box of the HUD, in CSS pixels, that drawn feedback has to stay clear of. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
}

interface Flake {
  x: number;
  y: number;
  z: number;
}

interface Pose {
  shin: number;
  thigh: number;
  torso: number;
  arm: number;
  arm2: number;
  /** How far the back foot trails, metres (telemark). */
  split: number;
}

const POSES = {
  gate: { shin: 82, thigh: 172, torso: 78, arm: 250, arm2: 250, split: 0 },
  crouch: { shin: 52, thigh: 158, torso: 14, arm: 188, arm2: 188, split: 0 },
  extend: { shin: 62, thigh: 70, torso: 36, arm: 205, arm2: 205, split: 0 },
  flight: { shin: 27, thigh: 23, torso: 15, arm: 197, arm2: 197, split: 0 },
  prep: { shin: 58, thigh: 96, torso: 62, arm: 215, arm2: 150, split: 0.15 },
  telemark: { shin: 72, thigh: 118, torso: 84, arm: 172, arm2: 8, split: 0.62 },
  twofoot: { shin: 58, thigh: 138, torso: 52, arm: 235, arm2: 235, split: 0 },
  hand: { shin: 50, thigh: 150, torso: 30, arm: 285, arm2: 285, split: 0 },
  ride: { shin: 80, thigh: 100, torso: 84, arm: 250, arm2: 250, split: 0 },
  cheer: { shin: 84, thigh: 96, torso: 90, arm: 62, arm2: 118, split: 0 },
  fall: { shin: 30, thigh: 150, torso: 10, arm: 120, arm2: 300, split: 0.3 },
} satisfies Record<string, Pose>;

export interface Scene {
  hill: Hill;
  st: JumpState;
  marks: Mark[];
  /** 0 to 1: how loud the crowd is. */
  crowd: number;
  /** The jump is good enough to raise the arms in the outrun. */
  happy: boolean;
  judging: boolean;
  assist: boolean;
  /** One of the first jumps flown by hand: the gauge calls out what to do. */
  novice: boolean;
}

function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function ridge(x: number, seed: number): number {
  return (
    0.5 * Math.sin(x * 0.011 + seed) +
    0.28 * Math.sin(x * 0.027 + seed * 2.3) +
    0.14 * Math.sin(x * 0.061 + seed * 5.1) +
    0.08 * Math.abs(Math.sin(x * 0.13 + seed * 7.7))
  );
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  private dpr = 1;
  private scale = 16;
  private zoom = 1;
  private camX = 0;
  private camY = 0;
  private camVX = 0;
  private camVY = 0;
  private snap = true;
  private pose: Pose = { ...POSES.gate };
  private particles: Particle[] = [];
  private flakes: Flake[] = [];
  private floats: FloatText[] = [];
  private shake = 0;
  private time = 0;
  private tumble = 0;
  private skiFly: { x: number; y: number; vx: number; vy: number; a: number; va: number }[] = [];
  private trees: { s: number; h: number; tone: number; inrun: boolean }[] = [];
  private treesFor: Hill | null = null;
  private flash = 0;
  private flashColor = GOLD;
  private calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private wantHold = false;
  /** HUD boxes over the canvas, set by the page each frame. */
  private hud: Box[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available in this browser');
    this.ctx = ctx;
    this.resize();
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.scale = Math.min(24, Math.max(9, Math.sqrt(w * h) / 46));
    const n = Math.round(Math.min(110, (w * h) / 9000));
    this.flakes = [];
    for (let i = 0; i < n; i++) this.flakes.push({ x: Math.random() * w, y: Math.random() * h, z: 0.35 + Math.random() * 0.65 });
  }

  /** Start a new jump: the camera cuts instead of panning. */
  reset(): void {
    this.snap = true;
    this.particles.length = 0;
    this.floats.length = 0;
    this.skiFly.length = 0;
    this.tumble = 0;
    this.shake = 0;
    this.pose = { ...POSES.gate };
  }

  float(text: string, x: number, y: number, color = GOLD, follow = false): void {
    this.floats.push({ text, x, y, age: 0, color, follow });
  }

  setHud(boxes: Box[]): void {
    this.hud = boxes;
  }

  pulse(color: string): void {
    if (this.calm) return;
    this.flash = 1;
    this.flashColor = color;
  }

  spray(x: number, y: number, vx: number, vy: number, n: number, power: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI;
      const p = power * (0.3 + Math.random());
      this.particles.push({
        x,
        y: y + 0.1,
        vx: vx * (0.3 + Math.random() * 0.5) + Math.cos(a) * p,
        vy: vy * 0.2 + Math.sin(a) * p,
        life: 0,
        max: 0.5 + Math.random() * 0.9,
        size: 0.12 + Math.random() * 0.3,
        color: Math.random() < 0.3 ? '#dde5f7' : '#ffffff',
      });
    }
    if (this.particles.length > 500) this.particles.splice(0, this.particles.length - 500);
  }

  thump(amount: number): void {
    if (this.calm) return;
    this.shake = Math.max(this.shake, amount);
  }

  crash(st: JumpState): void {
    for (let i = 0; i < 2; i++) {
      this.skiFly.push({
        x: st.x,
        y: st.y + 0.3,
        vx: st.vx * (0.75 + i * 0.3),
        vy: 5 + i * 3,
        a: st.pitch,
        va: (i === 0 ? 7 : -9) + Math.random() * 3,
      });
    }
  }

  private X(x: number): number {
    return (x - this.camX) * this.scale * this.zoom + this.w * this.anchorX();
  }
  private Y(y: number): number {
    return (this.camY - y) * this.scale * this.zoom + this.h * 0.44;
  }
  private anchorX(): number {
    return this.w > this.h ? 0.36 : 0.4;
  }

  private buildTrees(hill: Hill): void {
    this.treesFor = hill;
    this.trees = [];
    let s = 6;
    let i = 0;
    while (s < hill.sEnd) {
      this.trees.push({ s, h: 7 + hash(i) * 8, tone: hash(i + 50) < 0.5 ? 0 : 1, inrun: false });
      s += 2.5 + hash(i + 99) * 6;
      i++;
    }
    let u = 4;
    while (u < hill.inrunLen + 40) {
      this.trees.push({ s: u, h: 8 + hash(i) * 9, tone: hash(i + 50) < 0.5 ? 0 : 1, inrun: true });
      u += 3 + hash(i + 99) * 6;
      i++;
    }
  }

  /** Ground under the inrun: the mountain the tower stands on. */
  private inrunGround(hill: Hill, u: number): { x: number; y: number } {
    const p = inrunPoint(hill.spec, u);
    return { x: p.x, y: p.y - hill.spec.tableHeight - u * 0.11 - 0.0009 * u * u };
  }

  draw(sc: Scene, dt: number): void {
    const { ctx, w, h } = this;
    const { hill, st } = sc;
    const spec = hill.spec;
    this.resize();
    if (this.treesFor !== hill) this.buildTrees(hill);
    this.time += dt;

    // Camera.
    const flying = st.phase === 'flight';
    const look = st.phase === 'gate' ? -1 : flying ? 9 : st.phase === 'inrun' ? 7 : 3;
    let tx = st.x + look;
    let ty = st.y - (flying ? 3.5 : st.phase === 'outrun' || st.phase === 'done' ? 0 : st.phase === 'gate' ? -2.5 : 2.5);
    const portrait = h > w;
    const zoomTarget = flying ? (portrait ? 0.86 : 0.9) : st.phase === 'gate' ? 1.05 : 1;
    if (st.phase === 'gate') {
      // Keep the start hut out from under the plates in the top left corner: lower the view if there is
      // room below, otherwise move it to the right.
      const Sg = this.scale * zoomTarget;
      let right = 0;
      let bottom = 0;
      for (const b of this.hud) {
        if (b.left < w * 0.3 && b.top < h * 0.5) {
          right = Math.max(right, b.right);
          bottom = Math.max(bottom, b.bottom);
        }
      }
      const gp = inrunPoint(spec, hill.inrunLen);
      const hutTop = gp.y + 5.4 - st.y;
      const hutLeft = st.x - (gp.x - 6.3);
      const jy = h * 0.44 + (ty - st.y) * Sg;
      const jx = w * this.anchorX() + (st.x - tx) * Sg;
      const needY = bottom + 10 + hutTop * Sg;
      const needX = right + 10 + hutLeft * Sg;
      if (needY > jy && needX > jx) {
        if (needY <= h * 0.62) ty += (needY - jy) / Sg;
        else tx -= (Math.min(needX, w * 0.72) - jx) / Sg;
      }
    }
    if (this.snap) {
      this.camX = tx;
      this.camY = ty;
      this.zoom = zoomTarget;
      this.camVX = 0;
      this.camVY = 0;
      this.snap = false;
    } else {
      const k = 1 - Math.exp(-dt * 9);
      const ox = this.camX;
      const oy = this.camY;
      this.camX += (tx - this.camX) * k;
      this.camY += (ty - this.camY) * k;
      if (dt > 0) {
        this.camVX = (this.camX - ox) / dt;
        this.camVY = (this.camY - oy) / dt;
      }
      this.zoom += (zoomTarget - this.zoom) * (1 - Math.exp(-dt * 2.2));
    }
    const S = this.scale * this.zoom;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    let shx = 0;
    let shy = 0;
    if (this.shake > 0.01) {
      shx = (Math.random() - 0.5) * this.shake * 14;
      shy = (Math.random() - 0.5) * this.shake * 14;
      this.shake *= Math.exp(-dt * 7);
    }

    // Sky: flat bands, lightest at the horizon.
    const horizon = h * 0.6 + this.camY * 0.035 * S * 0.5;
    const bandH = Math.max(h * 0.12, 60);
    ctx.fillStyle = SKY[0] ?? INK;
    ctx.fillRect(0, 0, w, h);
    for (let i = 1; i < SKY.length; i++) {
      ctx.fillStyle = SKY[i] ?? INK;
      const y0 = horizon - bandH * (SKY.length - i) * 0.78;
      ctx.fillRect(0, y0, w, h - y0);
    }
    // Sun, cut by two cloud bars.
    const sunX = w * 0.7 - this.camX * 0.6;
    const sunR = Math.min(w, h) * 0.13;
    ctx.fillStyle = SUN;
    ctx.beginPath();
    ctx.arc(sunX, horizon - sunR * 0.5, sunR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = SKY[5] ?? INK;
    ctx.fillRect(sunX - sunR * 1.6, horizon - sunR * 0.62, sunR * 2.9, sunR * 0.09);
    ctx.fillStyle = SKY[4] ?? INK;
    ctx.fillRect(sunX - sunR * 1.1, horizon - sunR * 1.02, sunR * 2.6, sunR * 0.07);

    // Mountain ranges with parallax.
    const pars = [0.04, 0.09, 0.17];
    for (let r = 0; r < 3; r++) {
      const par = pars[r] ?? 0;
      const base = horizon + r * h * 0.05 + this.camY * par * S * 0.55;
      const amp = h * (0.2 - r * 0.045);
      ctx.fillStyle = RANGE[r] ?? INK;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let px = 0; px <= w + 12; px += 12) {
        const wx = px + this.camX * par * S;
        let y = base - amp * (0.55 + ridge(wx * (1 + r * 0.35), 3 + r * 11));
        if (r === 2) y -= (((wx / 7) % 2) + 2) % 2 < 1 ? 5 : 0;
        ctx.lineTo(px, y);
      }
      ctx.lineTo(w, h);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(shx, shy);

    const x0 = this.camX - (w * this.anchorX()) / S - 4;
    const x1 = this.camX + (w * (1 - this.anchorX())) / S + 4;

    // Trees behind the hill.
    for (const t of this.trees) {
      let bx: number;
      let by: number;
      if (t.inrun) {
        const g = this.inrunGround(hill, t.s);
        bx = g.x;
        by = g.y;
      } else {
        const p = surfaceAtS(hill, t.s);
        bx = p.x;
        by = p.y;
      }
      if (bx < x0 - 6 || bx > x1 + 6) continue;
      this.spruce(this.X(bx), this.Y(by - 1), t.h * S, SPRUCE[t.tone] ?? INK);
    }

    // Judges' tower by the K point.
    const jp = surfaceAtS(hill, spec.k - 14);
    if (jp.x > x0 - 10 && jp.x < x1 + 10) {
      const jx = this.X(jp.x);
      const jy = this.Y(jp.y);
      ctx.fillStyle = INK;
      ctx.fillRect(jx - 0.4 * S, jy - 13 * S, 0.8 * S, 13 * S);
      ctx.fillRect(jx - 4.5 * S, jy - 17 * S, 9 * S, 4.2 * S);
      ctx.beginPath();
      ctx.moveTo(jx - 5.2 * S, jy - 17 * S);
      ctx.lineTo(jx + 5.2 * S, jy - 17 * S);
      ctx.lineTo(jx + 4 * S, jy - 18.3 * S);
      ctx.lineTo(jx - 4 * S, jy - 18.3 * S);
      ctx.fill();
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = sc.judging ? GOLD : '#3b4a8c';
        ctx.fillRect(jx + (-3.9 + i * 1.65) * S, jy - 16.2 * S, 1.2 * S, 1.5 * S);
      }
    }

    // Stand and crowd along the outrun.
    const standS0 = hill.sU - 26;
    const sp0 = surfaceAtS(hill, standS0);
    const spEnd = surfaceAtS(hill, hill.sEnd - 1);
    if (spEnd.x > x0 && sp0.x < x1) {
      const baseY = surfaceAtS(hill, hill.sU + 2).y;
      for (let row = 3; row >= 0; row--) {
        ctx.fillStyle = row % 2 === 0 ? '#232c5c' : INK;
        const yTop = baseY + 2.2 + row * 1.5;
        ctx.fillRect(this.X(sp0.x + row * 2), this.Y(yTop), (spEnd.x - sp0.x) * S, (yTop - baseY + 12) * S);
        const cols = ['#ff4b2e', '#ffd23f', '#f3f6fd', '#19c3a6', '#ff8fb1', '#8fb8ff'];
        for (let x = Math.max(sp0.x + row * 2 + 0.6, Math.floor(x0)); x < Math.min(spEnd.x, x1); x += 0.9) {
          const id = Math.floor(x / 0.9) * 7 + row * 131;
          if (hash(id) < 0.12) continue;
          const bob = sc.crowd * 0.35 * Math.abs(Math.sin(this.time * (5 + hash(id + 1) * 5) + hash(id + 2) * 6));
          ctx.fillStyle = cols[Math.floor(hash(id + 3) * cols.length)] ?? GOLD;
          const r = 0.3 * S;
          ctx.fillRect(this.X(x) - r, this.Y(yTop + 0.75 + bob) - r, r * 2, r * 2.4);
        }
      }
    }

    // Inrun tower: stilts, then the snow, then the track on top.
    const top = hill.inrunLen;
    ctx.strokeStyle = '#232c5c';
    ctx.lineWidth = Math.max(1.5, 0.45 * S);
    ctx.lineCap = 'butt';
    for (let u = 7; u < top; u += 8.5) {
      const p = inrunPoint(spec, u);
      if (p.x < x0 - 10 || p.x > x1 + 10) continue;
      const g = this.inrunGround(hill, u);
      const n = this.inrunGround(hill, u + 8.5);
      ctx.beginPath();
      ctx.moveTo(this.X(p.x), this.Y(p.y));
      ctx.lineTo(this.X(g.x), this.Y(g.y - 1));
      ctx.stroke();
      ctx.save();
      ctx.lineWidth = Math.max(1, 0.2 * S);
      ctx.beginPath();
      ctx.moveTo(this.X(p.x), this.Y(p.y - 1));
      ctx.lineTo(this.X(n.x), this.Y(n.y - 1));
      ctx.stroke();
      ctx.restore();
    }

    this.ground(hill, x0, x1);
    this.hillMarks(sc, x0, x1, S);

    // Track slab.
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.15 * S;
    ctx.beginPath();
    for (let u = 0; u <= top; u += 2) {
      const p = inrunPoint(spec, u);
      const nx = Math.sin(p.ang) * 0.62;
      const ny = Math.cos(p.ang) * 0.62;
      if (u === 0) ctx.moveTo(this.X(p.x - nx), this.Y(p.y - ny));
      else ctx.lineTo(this.X(p.x - nx), this.Y(p.y - ny));
    }
    ctx.stroke();
    ctx.strokeStyle = '#8fb8ff';
    ctx.lineWidth = Math.max(1, 0.14 * S);
    ctx.beginPath();
    for (let u = 0; u <= top; u += 2) {
      const p = inrunPoint(spec, u);
      if (u === 0) ctx.moveTo(this.X(p.x), this.Y(p.y));
      else ctx.lineTo(this.X(p.x), this.Y(p.y));
    }
    ctx.stroke();
    // Takeoff zone: the last metres of the table, in gold.
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = Math.max(2, 0.3 * S);
    const tz = inrunPoint(spec, 3.2);
    ctx.beginPath();
    ctx.moveTo(this.X(tz.x), this.Y(tz.y));
    ctx.lineTo(this.X(0), this.Y(0));
    ctx.stroke();
    // Start hut and bar.
    const gp = inrunPoint(spec, top);
    const bar = inrunPoint(spec, hill.gateU + st.opts.gateOffset);
    ctx.fillStyle = INK;
    ctx.fillRect(this.X(gp.x) - 5.5 * S, this.Y(gp.y) - 4.6 * S, 6.5 * S, 5.6 * S);
    ctx.fillStyle = GOLD;
    ctx.fillRect(this.X(gp.x) - 4.4 * S, this.Y(gp.y) - 3.5 * S, 1.6 * S, 1.6 * S);
    ctx.fillStyle = RED;
    ctx.fillRect(this.X(gp.x) - 6.2 * S, this.Y(gp.y) - 5.3 * S, 7.9 * S, 0.8 * S);
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = Math.max(2, 0.22 * S);
    ctx.beginPath();
    ctx.moveTo(this.X(bar.x) - 1.1 * S, this.Y(bar.y) - 0.75 * S);
    ctx.lineTo(this.X(bar.x) + 0.2 * S, this.Y(bar.y) - 0.75 * S);
    ctx.stroke();

    // Windsock at the table.
    this.windsock(this.X(-2.5), this.Y(0.5), S, st.wind);

    // Shadow on the snow.
    if (st.phase === 'flight') {
      const s = sAtX(hill, st.x);
      const g = surfaceAtS(hill, s);
      const k = Math.max(0.25, 1 - st.height / 14);
      ctx.save();
      ctx.translate(this.X(g.x), this.Y(g.y));
      ctx.rotate(g.ang);
      ctx.fillStyle = 'rgba(20,27,60,0.28)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 1.5 * S * k, 0.22 * S * k, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    this.wedge(sc, S);
    this.jumper(sc, S, dt);
    this.drawParticles(S, dt);
    this.rings(sc, S);

    // Floating feedback.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      if (!f) continue;
      f.age += dt;
      if (f.age > 1.6) {
        this.floats.splice(i, 1);
        continue;
      }
      const a = Math.min(1, (1.6 - f.age) * 2.5);
      let size = Math.max(20, Math.min(34, w * 0.045));
      ctx.font = `italic 800 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      let tw = ctx.measureText(f.text).width;
      if (tw > w - 24) {
        size *= (w - 24) / tw;
        ctx.font = `italic 800 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
        tw = w - 24;
      }
      // Whole on the screen, and never under a plate of the HUD.
      const fx = Math.min(w - tw / 2 - 10, Math.max(tw / 2 + 10, this.X(f.follow ? st.x : f.x)));
      let fy = this.Y(f.follow ? st.y : f.y) - (f.follow ? 96 : 58) - f.age * 26;
      for (const b of this.hud) {
        if (fx + tw / 2 > b.left - 6 && fx - tw / 2 < b.right + 6 && fy > b.top - 6 && fy - size < b.bottom + 6) {
          fy = b.top < h * 0.5 ? b.bottom + size + 8 : b.top - 10;
        }
      }
      ctx.globalAlpha = a;
      ctx.lineWidth = 5;
      ctx.strokeStyle = INK;
      ctx.strokeText(f.text, fx, fy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, fx, fy);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // Snow in the air: streaks by the speed of the camera, the nearest the fastest.
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineCap = 'round';
    const wv = -st.wind * 14;
    for (const f of this.flakes) {
      const vx = (-this.camVX * S * 0.55 + wv) * f.z;
      const vy = (this.camVY * S * 0.55 + 26) * f.z;
      f.x += vx * dt;
      f.y += vy * dt;
      if (f.x < -20) f.x += w + 40;
      else if (f.x > w + 20) f.x -= w + 40;
      if (f.y < -20) f.y += h + 40;
      else if (f.y > h + 20) f.y -= h + 40;
      const len = Math.min(0.05, 22 / (Math.hypot(vx, vy) + 1));
      ctx.lineWidth = 1 + f.z * 1.6;
      ctx.beginPath();
      ctx.moveTo(f.x, f.y);
      ctx.lineTo(f.x - vx * len - 0.01, f.y - vy * len);
      ctx.stroke();
    }

    if (this.flash > 0.01) {
      ctx.globalAlpha = this.flash * 0.22;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      this.flash *= Math.exp(-dt * 6);
    }
  }

  private spruce(x: number, y: number, hgt: number, color: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const top = y - hgt * (1 - i * 0.24);
      const bot = y - hgt * (0.52 - i * 0.26);
      const half = hgt * (0.13 + i * 0.065);
      ctx.moveTo(x, top);
      ctx.lineTo(x + half, bot);
      ctx.lineTo(x - half, bot);
    }
    ctx.fill();
  }

  private ground(hill: Hill, x0: number, x1: number): void {
    const ctx = this.ctx;
    const pts: number[] = [];
    // Mountain under the inrun, right to left is fine: collect left to right.
    for (let u = hill.inrunLen + 60; u >= 0; u -= 4) {
      const g = this.inrunGround(hill, u);
      if (g.x < x0 - 8 && u > 4) continue;
      pts.push(g.x, g.y);
    }
    const iEnd = hill.px.length - 1;
    for (let i = 0; i <= iEnd; i += 2) {
      const x = hill.px[i] ?? 0;
      if (x > x1 + 2) break;
      if (x < x0 - 2) continue;
      pts.push(x, hill.py[i] ?? 0);
    }
    const lastX = hill.px[iEnd] ?? 0;
    if (x1 > lastX) pts.push(x1 + 2, hill.py[iEnd] ?? 0);
    if (pts.length < 4) return;
    const offs = [0, 5, 13, 24, 38];
    const cols = [SNOW, ...STRATA];
    for (let layer = 0; layer < offs.length; layer++) {
      const off = offs[layer] ?? 0;
      ctx.fillStyle = cols[layer] ?? SNOW;
      ctx.beginPath();
      ctx.moveTo(this.X(pts[0] ?? 0), this.h + 40);
      for (let i = 0; i < pts.length; i += 2) ctx.lineTo(this.X(pts[i] ?? 0), this.Y((pts[i + 1] ?? 0) - off));
      ctx.lineTo(this.X(pts[pts.length - 2] ?? 0), this.h + 40);
      ctx.fill();
      if (this.Y((pts[pts.length - 1] ?? 0) - off) > this.h && this.Y((pts[1] ?? 0) - off) > this.h) break;
    }
  }

  private hillMarks(sc: Scene, x0: number, x1: number, S: number): void {
    const ctx = this.ctx;
    const hill = sc.hill;
    const spec = hill.spec;
    const fontPx = Math.max(10, Math.min(15, 0.8 * S));
    const from = Math.round((spec.k * 0.5) / 5) * 5;
    const to = Math.round((spec.hs * 1.06) / 5) * 5;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let d = from; d <= to; d += 5) {
      const p = surfaceAtS(hill, d);
      if (p.x < x0 || p.x > x1) continue;
      const isK = d === spec.k;
      const major = d % 10 === 0;
      const depth = isK ? 3 : major ? 1.4 : 0.8;
      ctx.save();
      ctx.translate(this.X(p.x), this.Y(p.y));
      ctx.rotate(p.ang);
      ctx.fillStyle = isK ? RED : d > spec.k ? '#5f72b8' : '#8c9bd0';
      ctx.fillRect(-0.09 * S, 0, Math.max(1.5, 0.18 * S), depth * S);
      if (major && !isK) {
        ctx.font = `700 ${fontPx}px "Barlow Condensed", "Arial Narrow", sans-serif`;
        ctx.fillStyle = '#5f72b8';
        ctx.fillText(String(d), 0, depth * S + 2);
      }
      ctx.restore();
    }
    // Poles first, labels after, so no pole runs through a neighbour's label.
    const flag = (s: number, label: string, color: string, tall: number, pass: number): void => {
      const p = surfaceAtS(hill, s);
      if (p.x < x0 || p.x > x1) return;
      const fx = this.X(p.x);
      const fy = this.Y(p.y);
      if (pass === 0) {
        ctx.fillStyle = INK;
        ctx.fillRect(fx - 1, fy - tall * S, 2, tall * S);
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(p.ang);
        ctx.fillStyle = color;
        ctx.fillRect(-0.12 * S, 0, Math.max(2, 0.24 * S), 2.4 * S);
        ctx.restore();
        return;
      }
      ctx.font = `700 ${Math.max(11, fontPx)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      const tw = ctx.measureText(label).width + 10;
      const th = Math.max(15, fontPx + 5);
      ctx.fillStyle = color;
      ctx.fillRect(fx + 1, fy - tall * S, tw, th);
      ctx.fillStyle = color === GOLD || color === TEAL || color === SNOW ? INK : '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, fx + 6, fy - tall * S + th / 2 + 1);
    };
    // Each flag is raised until its label is clear of the ones already planted.
    const lift = Math.max(1.2, 22 / S);
    const th = Math.max(15, fontPx + 5);
    const placed: Box[] = [];
    const talls: number[] = [];
    const all = [{ s: spec.k, label: `K ${spec.k}`, color: RED }, { s: spec.hs, label: `HS ${spec.hs}`, color: INK }, ...sc.marks];
    ctx.font = `700 ${Math.max(11, fontPx)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    for (const m of all) {
      const p = surfaceAtS(hill, m.s);
      const fx = this.X(p.x);
      const fy = this.Y(p.y);
      const tw = ctx.measureText(m.label).width + 10;
      let tall = 2.4;
      for (let tries = 0; tries < 8; tries++) {
        const top = fy - tall * S;
        if (!placed.some((b) => fx + 1 < b.right + 3 && fx + 1 + tw > b.left - 3 && top < b.bottom + 2 && top + th > b.top - 2)) break;
        tall += lift;
      }
      placed.push({ left: fx + 1, top: fy - tall * S, right: fx + 1 + tw, bottom: fy - tall * S + th });
      talls.push(tall);
    }
    for (let pass = 0; pass < 2; pass++) all.forEach((m, i) => flag(m.s, m.label, m.color, talls[i] ?? 2.4, pass));
  }

  private windsock(x: number, y: number, S: number, wind: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = INK;
    ctx.fillRect(x - 1, y - 6.5 * S, 2, 6.5 * S);
    const dir = wind >= 0 ? -1 : 1;
    const str = Math.min(1, Math.abs(wind) / 2.2);
    const len = 2.6 * S;
    const droop = (1 - str) * 1.3;
    const flap = Math.sin(this.time * (6 + str * 8)) * 0.12 * (0.3 + str);
    const a = droop + flap;
    const ex = x + dir * Math.cos(a) * len;
    const ey = y - 6.3 * S + Math.sin(a) * len;
    const stripes = [RED, '#ffffff', RED, '#ffffff'];
    for (let i = 0; i < 4; i++) {
      const t0 = i / 4;
      const t1 = (i + 1) / 4;
      const wd0 = 0.42 * S * (1 - t0 * 0.55);
      const wd1 = 0.42 * S * (1 - t1 * 0.55);
      const ax = x + (ex - x) * t0;
      const ay = y - 6.3 * S + (ey - (y - 6.3 * S)) * t0;
      const bx = x + (ex - x) * t1;
      const by = y - 6.3 * S + (ey - (y - 6.3 * S)) * t1;
      ctx.fillStyle = stripes[i] ?? RED;
      ctx.beginPath();
      ctx.moveTo(ax, ay - wd0);
      ctx.lineTo(bx, by - wd1);
      ctx.lineTo(bx, by + wd1);
      ctx.lineTo(ax, ay + wd0);
      ctx.fill();
    }
  }

  /**
   * The lean gauge: a gold band ahead of the jumper and a needle for the skis. The band sits where the skis
   * should point; the needle swings 2.6 times wider than the skis do, so small errors can be read.
   */
  private wedge(sc: Scene, S: number): void {
    const st = sc.st;
    if (st.phase !== 'flight' || st.zone || st.tFlight < 0.25) return;
    const ctx = this.ctx;
    const gain = 2.6;
    const band = bandOf(sc.hill.spec);
    const airAng = st.pitch - st.aoa * DEG;
    const mid = -(airAng + band.mid * DEG);
    const half = ((band.hi - band.lo) / 2) * gain * DEG;
    const span = 40 * DEG;
    const off = Math.max(-span, Math.min(span, (st.aoa - band.mid) * gain * DEG));
    const cx = this.X(st.x);
    const cy = this.Y(st.y);
    const inside = st.aoa >= band.lo && st.aoa <= band.hi;
    const r0 = Math.max(3.4 * S, 62);
    const r1 = r0 + Math.max(2.1 * S, 38);
    const fade = Math.min(1, (st.tFlight - 0.25) * 4) * (sc.assist ? 0.45 : 1);
    ctx.globalAlpha = fade * 0.5;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(cx, cy, r1 + 3, mid - span - 0.03, mid + span + 0.03);
    ctx.arc(cx, cy, r0 - 3, mid + span + 0.03, mid - span - 0.03, true);
    ctx.fill();
    ctx.globalAlpha = fade;
    ctx.fillStyle = inside ? GOLD : '#b89a3a';
    ctx.beginPath();
    ctx.arc(cx, cy, r1, mid - half, mid + half);
    ctx.arc(cx, cy, r0, mid + half, mid - half, true);
    ctx.fill();
    if (st.opts.guide && !sc.assist) {
      // The stops of a guided jump.
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      for (const sgn of [-1, 1]) {
        const a = mid + sgn * (half + GUIDE_MARGIN * gain * DEG);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (r0 - 2), cy + Math.sin(a) * (r0 - 2));
        ctx.lineTo(cx + Math.cos(a) * (r1 + 2), cy + Math.sin(a) * (r1 + 2));
        ctx.stroke();
      }
    }
    // Needle. Screen angles grow clockwise, so skis that point too high swing the needle up.
    const na = mid - off;
    const c = Math.cos(na);
    const sn = Math.sin(na);
    ctx.lineCap = 'round';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(cx + c * (r0 - 7), cy + sn * (r0 - 7));
    ctx.lineTo(cx + c * (r1 + 8), cy + sn * (r1 + 8));
    ctx.stroke();
    ctx.strokeStyle = inside ? '#ffffff' : RED;
    ctx.lineWidth = 4;
    ctx.stroke();
    if (!sc.assist && (!inside || sc.novice)) {
      // What to do with the button, said where the eyes are. On the first jumps it is always up and it pulses.
      // Inside the band the word only changes once the needle is a degree past the middle, so it does not flicker.
      if (st.aoa > band.mid + 1) this.wantHold = true;
      else if (st.aoa < band.mid - 1) this.wantHold = false;
      const want = inside ? this.wantHold : st.aoa > band.mid;
      const word = want ? 'HOLD' : 'LET GO';
      const wrong = !inside;
      const beat = sc.novice && wrong && !this.calm ? 1 + 0.12 * Math.sin(this.time * 14) : 1;
      const px = Math.max(sc.novice ? 24 : 19, Math.min(sc.novice ? 34 : 26, 1.3 * S)) * beat;
      ctx.font = `italic 800 ${px}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(word).width;
      const lx = Math.min(this.w - tw - 10, cx + Math.cos(mid) * (r1 + 14));
      const ly = cy + Math.sin(mid) * (r1 + 14);
      if (!wrong) ctx.globalAlpha = fade * 0.55;
      ctx.lineWidth = 6;
      ctx.strokeStyle = INK;
      ctx.strokeText(word, lx, ly);
      ctx.fillStyle = wrong ? (want ? GOLD : '#ffffff') : '#ffffff';
      ctx.fillText(word, lx, ly);
    }
    ctx.globalAlpha = 1;
  }

  private rings(sc: Scene, S: number): void {
    const st = sc.st;
    const ctx = this.ctx;
    let remain = -1;
    let span = 1;
    if (st.phase === 'inrun' && !st.takeoffPressed) {
      remain = st.u / Math.max(st.v, 1);
      span = 1.1;
    } else if (st.phase === 'flight' && st.zone && st.prepT < 0) {
      remain = st.tau - TELEMARK_TIME;
      span = ZONE_TIME - TELEMARK_TIME;
    }
    const cx = this.X(st.x);
    const cy = this.Y(st.y + 0.8);
    const base = Math.max(30, 2.2 * S);
    if (st.phase === 'flight' && !st.zone && st.tFlight > 0.5 && st.tau <= CUE_TIME) {
      // The landing is announced: the gold ring fades in before the white one starts to close.
      ctx.globalAlpha = Math.min(1, (CUE_TIME - st.tau) * 4) * 0.8;
      ctx.setLineDash([7, 7]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = GOLD;
      ctx.beginPath();
      ctx.arc(cx, cy, base, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      return;
    }
    if (remain < -0.2 || remain > span) return;
    const hot = Math.abs(remain) < 0.06;
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.arc(cx, cy, base, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = hot ? TEAL : GOLD;
    ctx.beginPath();
    ctx.arc(cx, cy, base, 0, Math.PI * 2);
    ctx.stroke();
    const r = base + Math.max(0, remain) * (st.phase === 'inrun' ? 130 : 150);
    ctx.lineWidth = 5;
    ctx.strokeStyle = hot ? TEAL : '#ffffff';
    ctx.globalAlpha = Math.min(1, (span - remain) * 5 + 0.15);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawParticles(S: number, dt: number): void {
    const ctx = this.ctx;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (!p) continue;
      p.life += dt;
      if (p.life > p.max) {
        this.particles[i] = this.particles[this.particles.length - 1] ?? p;
        this.particles.pop();
        continue;
      }
      p.vy -= 9 * dt;
      p.vx *= Math.exp(-dt * 1.5);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const k = 1 - p.life / p.max;
      const r = Math.max(1, p.size * S * (0.4 + k));
      ctx.fillStyle = p.color;
      ctx.fillRect(this.X(p.x) - r / 2, this.Y(p.y) - r / 2, r, r);
    }
    for (let i = this.skiFly.length - 1; i >= 0; i--) {
      const k = this.skiFly[i];
      if (!k) continue;
      k.vy -= 12 * dt;
      k.x += k.vx * dt;
      k.y += k.vy * dt;
      k.a += k.va * dt;
      k.vx *= Math.exp(-dt * 0.6);
      const sx = this.X(k.x);
      const sy = this.Y(k.y);
      if (sy > this.h + 80) {
        this.skiFly.splice(i, 1);
        continue;
      }
      this.ski(sx, sy, -k.a, S * 1.25, GOLD);
    }
  }

  private ski(x: number, y: number, ang: number, S: number, color: string): void {
    const ctx = this.ctx;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    ctx.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass === 0 ? INK : color;
      ctx.lineWidth = Math.max(pass === 0 ? 3.5 : 1.6, (pass === 0 ? 0.2 : 0.1) * S);
      ctx.beginPath();
      ctx.moveTo(x - c * 1.0 * S, y - s * 1.0 * S);
      ctx.lineTo(x + c * 1.45 * S, y + s * 1.45 * S);
      ctx.stroke();
    }
  }

  private jumper(sc: Scene, S0: number, dt: number): void {
    const st = sc.st;
    const ctx = this.ctx;
    // The figure is drawn a little larger than life so it reads on a phone.
    const S = S0 * 1.3;
    const land = st.landing;
    let target: Pose = POSES.crouch;
    let rate = 12;
    if (st.phase === 'gate') target = POSES.gate;
    else if (st.phase === 'inrun') target = st.takeoffPressed ? POSES.extend : POSES.crouch;
    else if (st.phase === 'flight') {
      if (st.prepT >= 0) target = POSES.prep;
      else if (st.tFlight < 0.16 && st.takeoffPressed) target = POSES.extend;
      else target = POSES.flight;
      rate = st.prepT >= 0 ? 14 : 9;
    } else if (land) {
      if (land.kind === 'fall') target = POSES.fall;
      else if (st.tOut > 1.1) target = sc.happy ? POSES.cheer : POSES.ride;
      else if (land.kind === 'telemark' || land.kind === 'shaky') target = POSES.telemark;
      else if (land.kind === 'hand') target = st.tOut < 0.7 ? POSES.hand : POSES.twofoot;
      else target = POSES.twofoot;
      rate = 16;
    }
    const k = 1 - Math.exp(-dt * rate);
    const p = this.pose;
    p.shin += (target.shin - p.shin) * k;
    p.thigh += (target.thigh - p.thigh) * k;
    p.torso += (target.torso - p.torso) * k;
    p.arm += (target.arm - p.arm) * k;
    p.arm2 += (target.arm2 - p.arm2) * k;
    p.split += (target.split - p.split) * k;

    let pitch = st.pitch;
    const fell = land !== null && land.kind === 'fall' && (st.phase === 'outrun' || st.phase === 'done');
    let lift = 0;
    if (fell) {
      this.tumble += dt * Math.min(11, st.outV * 0.45);
      pitch += this.tumble;
      lift = Math.abs(Math.sin(this.tumble)) * 0.9 + 0.35;
    } else {
      this.tumble = 0;
    }
    const fx = this.X(st.x);
    const fy = this.Y(st.y + lift) - 0.12 * S;
    const dir = (deg: number): [number, number] => {
      const a = pitch + deg * DEG;
      return [Math.cos(a), -Math.sin(a)];
    };
    const [sxDir, syDir] = dir(0);
    const limb = (x0: number, y0: number, deg: number, len: number): [number, number] => {
      const [cx, cy] = dir(deg);
      return [x0 + cx * len * S, y0 + cy * len * S];
    };
    const seg = (x0: number, y0: number, x1: number, y1: number, wd: number, color: string): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, wd * S);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    };
    ctx.lineCap = 'round';
    const flightV = st.phase === 'flight' && st.prepT < 0 ? Math.min(1, st.tFlight * 3) : 0;
    const bx = fx - sxDir * p.split * S;
    const by = fy - syDir * p.split * S;
    {
      // A pale rim under the whole figure, so it does not sink into the dark spruces behind it.
      const [k0x, k0y] = limb(fx, fy, p.shin, 0.46);
      const [h0x, h0y] = limb(k0x, k0y, p.thigh, 0.46);
      const [t0x, t0y] = limb(h0x, h0y, p.torso, 0.6);
      const [n0x, n0y] = limb(t0x, t0y, p.torso - 8, 0.2);
      const [a0x, a0y] = limb(t0x, t0y, p.arm, 0.55);
      const rim = 'rgba(255,246,224,0.9)';
      seg(fx, fy, k0x, k0y, 0.36, rim);
      seg(k0x, k0y, h0x, h0y, 0.39, rim);
      seg(h0x, h0y, t0x, t0y, 0.44, rim);
      seg(t0x, t0y, n0x, n0y, 0.52, rim);
      seg(t0x, t0y, a0x, a0y, 0.33, rim);
    }
    // Far leg and ski.
    if (!fell) this.ski(bx, by, -(pitch + flightV * 5 * DEG), S, '#e0a100');
    const hipFar = (() => {
      const [kx, ky] = limb(bx, by, p.shin - p.split * 35, 0.46);
      const h2 = limb(kx, ky, p.thigh - p.split * 40, 0.46);
      seg(bx, by, kx, ky, 0.2, INK);
      seg(kx, ky, h2[0], h2[1], 0.22, INK);
      seg(bx, by, kx, ky, 0.13, '#c93a22');
      seg(kx, ky, h2[0], h2[1], 0.15, '#c93a22');
      return h2;
    })();
    // Near leg.
    const [kx, ky] = limb(fx, fy, p.shin, 0.46);
    let [hx, hy] = limb(kx, ky, p.thigh, 0.46);
    if (p.split > 0.2) {
      hx = (hx + hipFar[0]) / 2;
      hy = (hy + hipFar[1]) / 2;
    }
    const [tx, ty] = limb(hx, hy, p.torso, 0.6);
    const [h2x, h2y] = limb(tx, ty, p.torso - 8, 0.2);
    // Far arm.
    const [a2x, a2y] = limb(tx, ty, p.arm2, 0.55);
    seg(tx, ty, a2x, a2y, 0.17, INK);
    seg(tx, ty, a2x, a2y, 0.1, '#c93a22');
    if (!fell) this.ski(fx, fy, -(pitch - flightV * 2 * DEG), S, GOLD);
    // Outline, then colour.
    seg(fx, fy, kx, ky, 0.22, INK);
    seg(kx, ky, hx, hy, 0.25, INK);
    seg(hx, hy, tx, ty, 0.3, INK);
    seg(fx, fy, kx, ky, 0.14, SUIT);
    seg(kx, ky, hx, hy, 0.17, SUIT);
    seg(hx, hy, tx, ty, 0.22, SUIT);
    const [ax, ay] = limb(tx, ty, p.arm, 0.55);
    seg(tx, ty, ax, ay, 0.19, INK);
    seg(tx, ty, ax, ay, 0.11, SUIT);
    // Head: helmet with goggles.
    const hr = Math.max(3, 0.19 * S);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(h2x, h2y, hr + 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(h2x, h2y, hr, 0, Math.PI * 2);
    ctx.fill();
    const [gx, gy] = dir(p.torso - 60);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(h2x + gx * hr * 0.45, h2y + gy * hr * 0.45, hr * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }
}
