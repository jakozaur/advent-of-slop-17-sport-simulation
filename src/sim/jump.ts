// One jump from gate to outrun. Pure and deterministic: fixed timestep, no DOM, no clock.
// The same code flies the player, the computer jumpers and the headless tuning script.
import { BAND_HALF, bandOf, DEG, G, type Hill, inrunAccel, inrunPoint, sAtX, surfaceAtS } from './hill.ts';

export const DT = 1 / 240;

const MASS = 70;
const RHO = 1.15;
const K_AERO = (0.5 * RHO) / MASS;
/** Scale on the wind tunnel lift and drag areas. See README: the tunnel numbers alone fall short on the flying hill. */
export const AERO = { lift: 1, drag: 0.9 };

/** Speed of the leg push at the edge, perpendicular to the table, for a perfectly timed takeoff. */
export const PUSH = 2.9;
/** How early a takeoff press is still taken, seconds before the edge. */
export const TAKEOFF_REACH = 0.45;
const SIGMA_EARLY = 0.13;
const SIGMA_LATE = 0.09;
const LATE_WINDOW = 0.22;

/** The first jump flies itself, this many degrees above the best angle. */
const ASSIST_OVER = 5;
/** Guided jumps (the first ones flown by hand) cannot leave the band by more than this, degrees. */
export const GUIDE_MARGIN = 3;
const LEAN_RATE = 24 * DEG;
const DRIFT_RATE = 7 * DEG;
const BOOST_RATE = 45 * DEG;
const BOOST_TIME = 0.4;
/** Wind blows along the hill: a headwind also rises with the slope. */
const WIND_RISE = 20 * DEG;

/** Seconds before touchdown at which the lean locks and a press means "land". */
export const ZONE_TIME = 1.0;
/** Seconds before touchdown at which the landing is announced. The lean still works until the zone. */
export const CUE_TIME = 1.6;
const ZONE_GRACE = 0.1;
/** Middle of the telemark window, seconds before touchdown. */
export const TELEMARK_TIME = 0.15;

export type Phase = 'gate' | 'inrun' | 'flight' | 'outrun' | 'done';
export type LandingKind = 'telemark' | 'shaky' | 'twofoot' | 'hand' | 'fall';
export type JumpEvent = 'start' | 'early' | 'takeoff' | 'zone' | 'prep' | 'touchdown' | 'crash' | 'stop';

export interface JumpOpts {
  /** Mean wind of this jump, m/s, positive is headwind. */
  windBase: number;
  gust: number;
  windSeed: number;
  /** Metres of inrun added to the reference gate (negative is a lower gate). */
  gateOffset: number;
  /** Flies the lean for the jumper. */
  assist: boolean;
  /** Widens the timing windows, for a first jump. */
  windowScale: number;
  /** Stops the lean just outside the band, for the first jumps flown by hand. */
  guide?: boolean;
}

export interface Input {
  /** True in the step the button went down. */
  press: boolean;
  hold: boolean;
}

export interface Landing {
  s: number;
  dist: number;
  kind: LandingKind;
  /** Speed into the slope, m/s. */
  vn: number;
  /** Seconds before touchdown of the landing press, -1 for none. */
  tau: number;
  /** Deduction for the landing itself, before any touch or fall. */
  ded: number;
  /** The button was down at touchdown. */
  held: boolean;
}

export interface JumpState {
  hill: Hill;
  opts: JumpOpts;
  phase: Phase;
  /** Seconds since the jumper sat on the bar. */
  t: number;
  u: number;
  v: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Pitch of the skis against the horizon, radians. */
  pitch: number;
  pitchRate: number;
  aoa: number;
  tFlight: number;
  takeoffPressed: boolean;
  takeoffResolved: boolean;
  /** Seconds before (positive) or after (negative) the edge of the takeoff press. */
  takeoffOffset: number;
  /** Seconds before the edge of the last press that came too early to count, 0 for none. */
  earlyBy: number;
  q: number;
  edgeSpeed: number;
  /** Predicted seconds to touchdown; 9 when far. */
  tau: number;
  zone: boolean;
  zoneT: number;
  aoaLock: number;
  prepT: number;
  prepTau: number;
  /** A press in the first moment of the zone, taken as lean and not as the landing. */
  graceTap: boolean;
  /** Seconds after touchdown of the first press on the snow, -1 for none. */
  lateBy: number;
  wind: number;
  windSum: number;
  windN: number;
  devSum: number;
  bandN: number;
  overN: number;
  aoaN: number;
  maxHeight: number;
  height: number;
  landing: Landing | null;
  outS: number;
  outV: number;
  tOut: number;
  events: JumpEvent[];
  stepN: number;
  p1: number;
  p2: number;
}

export function createJump(hill: Hill, opts: JumpOpts): JumpState {
  const u = hill.gateU + opts.gateOffset;
  const p = inrunPoint(hill.spec, u);
  return {
    hill,
    opts,
    phase: 'gate',
    t: 0,
    u,
    v: 0,
    x: p.x,
    y: p.y,
    vx: 0,
    vy: 0,
    pitch: -p.ang,
    pitchRate: 0,
    aoa: 0,
    tFlight: 0,
    takeoffPressed: false,
    takeoffResolved: false,
    takeoffOffset: 0,
    earlyBy: 0,
    q: 0,
    edgeSpeed: 0,
    tau: 9,
    zone: false,
    zoneT: 0,
    aoaLock: 0,
    prepT: -1,
    prepTau: -1,
    graceTap: false,
    lateBy: -1,
    wind: 0,
    windSum: 0,
    windN: 0,
    devSum: 0,
    bandN: 0,
    overN: 0,
    aoaN: 0,
    maxHeight: 0,
    height: 0,
    landing: null,
    outS: 0,
    outV: 0,
    tOut: 0,
    events: [],
    stepN: 0,
    p1: (opts.windSeed % 628) / 100,
    p2: ((opts.windSeed * 7) % 628) / 100,
  };
}

export function windAt(st: JumpState, t: number): number {
  return st.opts.windBase + st.opts.gust * (0.6 * Math.sin(0.8 * t + st.p1) + 0.4 * Math.sin(1.9 * t + st.p2));
}

/** Lift and drag areas in square metres against angle of attack in degrees (Mueller, Platzer, Schmoelzer 1996). */
export function liftArea(a: number): number {
  return Math.max(0, -0.43903 + 0.060743 * a - 7.192e-4 * a * a);
}
export function dragArea(a: number): number {
  return Math.max(0.03, -0.032061 + 0.01232 * a + 2.283e-4 * a * a);
}

export function takeoffQuality(offset: number, windows: number): number {
  const s = (offset >= 0 ? SIGMA_EARLY : SIGMA_LATE) * windows;
  return Math.exp(-((offset / s) ** 2));
}

function windows(st: JumpState): number {
  return st.hill.spec.windows * st.opts.windowScale;
}

function smooth(x: number): number {
  const c = Math.min(Math.max(x, 0), 1);
  return c * c * (3 - 2 * c);
}

function push(st: JumpState): void {
  const al = st.hill.spec.alpha * DEG;
  st.q = takeoffQuality(st.takeoffOffset, windows(st));
  st.vx += PUSH * st.q * Math.sin(al);
  st.vy += PUSH * st.q * Math.cos(al);
  st.takeoffResolved = true;
  st.events.push('takeoff');
}

interface Accel {
  ax: number;
  ay: number;
  airAng: number;
}

function flightAccel(st: JumpState, vx: number, vy: number, aoa: number, tF: number, out: Accel): void {
  const w = st.wind;
  const vax = vx + w * Math.cos(WIND_RISE);
  const vay = vy - w * Math.sin(WIND_RISE);
  const sp = Math.hypot(vax, vay);
  const r = smooth(tF / (0.45 + 0.5 * (1 - st.q)));
  let L = 0.15 + (AERO.lift * liftArea(aoa) - 0.15) * r;
  let D = 0.2 + (AERO.drag * dragArea(aoa) - 0.2) * r;
  if (st.prepT >= 0) {
    const p = Math.min(1, (tF - st.prepT) / 0.25);
    L *= 1 - 0.3 * p;
    D *= 1 + 0.5 * p;
  }
  const k = K_AERO * sp;
  out.ax = k * (-L * vay - D * vax);
  out.ay = -G + k * (L * vax - D * vay);
  out.airAng = Math.atan2(vay, vax);
}

const acc: Accel = { ax: 0, ay: 0, airAng: 0 };
/** The touchdown forecast looks this many 1/60 s steps ahead (past CUE_TIME) and is renewed every TAU_EVERY steps. */
const TAU_STEPS = 102;
const TAU_EVERY = 4;

/** Seconds until the jumper meets the snow if he keeps this angle of attack. */
function predictTau(st: JumpState): number {
  const h = 1 / 60;
  let x = st.x;
  let y = st.y;
  let vx = st.vx;
  let vy = st.vy;
  for (let i = 1; i <= TAU_STEPS; i++) {
    flightAccel(st, vx, vy, st.aoa, st.tFlight + i * h, acc);
    vx += acc.ax * h;
    vy += acc.ay * h;
    const nx = x + vx * h;
    const ny = y + vy * h;
    const sy = surfaceAtS(st.hill, sAtX(st.hill, nx)).y;
    if (ny <= sy) {
      const py = surfaceAtS(st.hill, sAtX(st.hill, x)).y;
      const a = y - py;
      const b = sy - ny;
      return (i - 1 + a / Math.max(a + b, 1e-6)) * h;
    }
    x = nx;
    y = ny;
  }
  return 9;
}

/** Deduction for the landing by the time of the press before touchdown, and what the landing is. */
export function landingByTau(tau: number, windowScale: number): { kind: LandingKind; ded: number } {
  if (tau < 0) return { kind: 'fall', ded: 3 };
  const t = tau / windowScale;
  const lerp = (a: number, b: number, t0: number, t1: number): number => a + ((b - a) * (t - t0)) / (t1 - t0);
  if (t < 0.05) return { kind: 'shaky', ded: lerp(3, 1.5, 0, 0.05) };
  if (t < 0.09) return { kind: 'telemark', ded: lerp(1.5, 0, 0.05, 0.09) };
  if (t <= 0.21) return { kind: 'telemark', ded: 0 };
  if (t <= 0.3) return { kind: 'telemark', ded: lerp(0, 0.5, 0.21, 0.3) };
  if (t <= 0.45) return { kind: 'telemark', ded: lerp(0.5, 1.5, 0.3, 0.45) };
  return { kind: 'twofoot', ded: Math.min(3, lerp(2, 3, 0.45, 0.8)) };
}

function touchDown(st: JumpState, held: boolean): void {
  const hill = st.hill;
  const spec = hill.spec;
  const s = sAtX(hill, st.x);
  const sp = surfaceAtS(hill, s);
  const vn = -(st.vx * Math.sin(sp.ang) + st.vy * Math.cos(sp.ang));
  const vt = st.vx * Math.cos(sp.ang) - st.vy * Math.sin(sp.ang);
  const timed = landingByTau(st.prepTau, windows(st));
  let kind = timed.kind;
  let ded = timed.ded;
  if (kind !== 'fall') {
    if (vn > spec.vnMax) kind = 'fall';
    else if (vn > spec.vnSafe) kind = kind === 'twofoot' ? 'hand' : 'fall';
    else if (vn > spec.vnTele && kind !== 'twofoot') {
      kind = 'hand';
      ded = Math.max(ded, 2);
    }
  }
  if (kind === 'fall') ded = 3;
  st.landing = { s, dist: Math.round(s * 2) / 2, kind, vn, tau: st.prepTau, ded, held };
  st.phase = 'outrun';
  st.outS = s;
  st.outV = vt;
  st.tOut = 0;
  st.x = sp.x;
  st.y = sp.y;
  st.height = 0;
  st.events.push(kind === 'fall' ? 'crash' : 'touchdown');
}

export function step(st: JumpState, inp: Input): void {
  const hill = st.hill;
  const spec = hill.spec;
  st.t += DT;
  st.stepN++;
  st.wind = windAt(st, st.t);

  if (st.phase === 'gate') {
    if (inp.press) {
      st.phase = 'inrun';
      st.v = 0.5;
      st.events.push('start');
    }
    return;
  }

  if (st.phase === 'inrun') {
    if (inp.press && !st.takeoffPressed) {
      const toEdge = st.u / Math.max(st.v, 1);
      if (toEdge <= TAKEOFF_REACH) {
        st.takeoffPressed = true;
        st.takeoffOffset = toEdge;
      } else {
        st.earlyBy = toEdge;
        st.events.push('early');
      }
    }
    const p = inrunPoint(spec, st.u);
    st.v += inrunAccel(p, st.v) * DT;
    st.u -= st.v * DT;
    if (st.u > 0) {
      const q = inrunPoint(spec, st.u);
      st.x = q.x;
      st.y = q.y;
      st.pitch = -q.ang;
      return;
    }
    const al = spec.alpha * DEG;
    st.phase = 'flight';
    st.tFlight = 0;
    st.edgeSpeed = st.v;
    st.x = 0;
    st.y = 0;
    st.vx = st.v * Math.cos(al);
    st.vy = -st.v * Math.sin(al);
    if (st.takeoffPressed) push(st);
    st.pitch = Math.atan2(st.vy, st.vx) + 10 * DEG;
    st.pitchRate = 0;
    return;
  }

  if (st.phase === 'flight') {
    st.tFlight += DT;
    const tF = st.tFlight;
    if (!st.takeoffResolved) {
      if (inp.press && tF <= LATE_WINDOW * windows(st)) {
        st.takeoffPressed = true;
        st.takeoffOffset = -tF;
        push(st);
      } else if (tF > LATE_WINDOW * windows(st)) {
        st.takeoffResolved = true;
      }
    }
    flightAccel(st, st.vx, st.vy, st.aoa, tF, acc);
    if (st.zone) {
      st.pitch = acc.airAng + st.aoaLock * DEG;
    } else {
      const band = bandOf(spec);
      let hold = st.opts.assist ? st.aoa > band.mid + ASSIST_OVER : inp.hold;
      if (st.opts.guide && !st.opts.assist && tF > 0.5) {
        // Soft stops: past the margin the lean is taken out of the jumper's hands until it is back.
        if (st.aoa > band.hi + GUIDE_MARGIN) hold = true;
        else if (st.aoa < band.lo - GUIDE_MARGIN) hold = false;
      }
      const target = hold ? -LEAN_RATE : DRIFT_RATE;
      st.pitchRate += ((target - st.pitchRate) * DT) / 0.08;
      const boost = BOOST_RATE * Math.max(0, 1 - tF / BOOST_TIME);
      st.pitch += (st.pitchRate + boost) * DT;
      const a = (st.pitch - acc.airAng) / DEG;
      if (a < 2) st.pitch = acc.airAng + 2 * DEG;
      if (a > 65) st.pitch = acc.airAng + 65 * DEG;
    }
    st.aoa = (st.pitch - acc.airAng) / DEG;
    flightAccel(st, st.vx, st.vy, st.aoa, tF, acc);
    st.vx += acc.ax * DT;
    st.vy += acc.ay * DT;
    st.x += st.vx * DT;
    st.y += st.vy * DT;
    st.windSum += st.wind;
    st.windN++;
    if (tF > 0.8 && !st.zone) {
      const dev = Math.abs(st.aoa - spec.aoaMid) - BAND_HALF;
      st.aoaN++;
      if (dev <= 0) st.bandN++;
      else {
        st.devSum += dev;
        if (st.aoa > spec.aoaMid) st.overN++;
      }
    }
    const ground = surfaceAtS(hill, sAtX(hill, st.x)).y;
    st.height = st.y - ground;
    if (st.height > st.maxHeight) st.maxHeight = st.height;
    if (st.height <= 0) {
      touchDown(st, inp.hold);
      return;
    }
    if (st.stepN % TAU_EVERY === 0) st.tau = predictTau(st);
    else if (st.tau < 9) st.tau = Math.max(0, st.tau - DT);
    if (!st.zone && tF > 0.5 && st.tau <= ZONE_TIME) {
      st.zone = true;
      st.zoneT = tF;
      st.aoaLock = st.aoa;
      st.events.push('zone');
    } else if (st.zone && st.prepT < 0 && inp.press) {
      if (tF - st.zoneT >= ZONE_GRACE) {
        st.prepT = tF;
        st.prepTau = st.tau;
        st.events.push('prep');
      } else {
        st.graceTap = true;
      }
    }
    return;
  }

  if (st.phase === 'outrun') {
    const land = st.landing;
    if (inp.press && st.lateBy < 0) st.lateBy = st.tOut;
    st.tOut += DT;
    const sp = surfaceAtS(hill, st.outS);
    const fell = land !== null && land.kind === 'fall';
    const brake = fell ? 8 : st.outS > spec.hs + 15 ? 6 : 0.6;
    st.outV = Math.max(0, st.outV + (G * Math.sin(sp.ang) - brake - 0.0015 * st.outV * st.outV) * DT);
    st.outS = Math.min(st.outS + st.outV * DT, hill.sEnd - 3);
    const np = surfaceAtS(hill, st.outS);
    st.x = np.x;
    st.y = np.y;
    st.vx = st.outV * Math.cos(np.ang);
    st.vy = -st.outV * Math.sin(np.ang);
    st.pitch = -np.ang;
    if (st.outV < 0.4 || st.tOut > 9 || st.outS >= hill.sEnd - 3.5) {
      st.phase = 'done';
      st.events.push('stop');
    }
  }
}

export interface JumpResult {
  dist: number;
  s: number;
  kind: LandingKind;
  landDed: number;
  vn: number;
  tau: number;
  /** The button was down at touchdown. */
  held: boolean;
  /** Seconds after touchdown of the first press on the snow, -1 for none. */
  lateBy: number;
  /** A press in the first moment of the zone was taken as lean. */
  graceTap: boolean;
  /** False when the jumper never pushed. */
  jumped: boolean;
  /** Seconds before the edge of a press that came too early to count, 0 for none. */
  earlyBy: number;
  takeoffOffset: number;
  q: number;
  /** Mean degrees outside the band. */
  aoaDev: number;
  /** Share of the flight inside the band, 0 to 1. */
  bandShare: number;
  /** Share of the flight with the skis above the band (too steep into the wind). */
  overShare: number;
  windAvg: number;
  gateOffset: number;
  edgeSpeed: number;
  flightTime: number;
  maxHeight: number;
}

export function jumpResult(st: JumpState): JumpResult {
  const l = st.landing;
  if (!l) throw new Error('jumpResult: the jumper has not landed');
  return {
    dist: l.dist,
    s: l.s,
    kind: l.kind,
    landDed: l.ded,
    vn: l.vn,
    tau: l.tau,
    held: l.held,
    lateBy: st.lateBy,
    graceTap: st.graceTap,
    jumped: st.takeoffPressed,
    earlyBy: st.earlyBy,
    takeoffOffset: st.takeoffOffset,
    q: st.q,
    aoaDev: st.aoaN > 0 ? st.devSum / st.aoaN : 0,
    bandShare: st.aoaN > 0 ? st.bandN / st.aoaN : 1,
    overShare: st.aoaN > 0 ? st.overN / st.aoaN : 0,
    windAvg: st.windN > 0 ? st.windSum / st.windN : 0,
    gateOffset: st.opts.gateOffset,
    edgeSpeed: st.edgeSpeed,
    flightTime: st.tFlight,
    maxHeight: st.maxHeight,
  };
}
