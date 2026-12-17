// Hill geometry. Pure: no DOM. Origin is the takeoff edge, x forward, y up, metres.
// The shape follows the FIS construction norm in outline: a straight inrun at gamma, a curve of radius r1,
// a straight table at alpha, then a knoll, a landing arc through K and HS, and a transition to a flat outrun.
// Distance is the arc length along the landing profile from the foot of the table.

export const G = 9.81;
export const DEG = Math.PI / 180;

export type HillId = 'normal' | 'large' | 'flying';

export interface HillSpec {
  id: HillId;
  name: string;
  kind: string;
  k: number;
  hs: number;
  /** Inrun straight angle, degrees. */
  gamma: number;
  /** Table angle (downhill), degrees. */
  alpha: number;
  tableLen: number;
  /** Height of the table edge above the knoll. */
  tableHeight: number;
  r1: number;
  /** Slope at K, degrees. */
  betaK: number;
  /** Height to length ratio of the K point seen from the edge. */
  hn: number;
  /** Radius of the landing arc from P through K to HS. */
  rL: number;
  /** Radius of the transition after HS. */
  r2: number;
  /** Speed at the edge from the reference gate, m/s. */
  v0: number;
  kPoints: number;
  metreValue: number;
  /** Wind compensation, points per m/s of head and tail wind. Calibrated against this simulation. */
  windHead: number;
  windTail: number;
  /** Gate compensation, points per metre of inrun. Calibrated against this simulation. */
  gateFactor: number;
  /** Largest mean wind of a cup, m/s. */
  windRange: number;
  gust: number;
  /** Landing impact (speed into the slope, m/s) a telemark, a two-footed landing and anybody can take. */
  vnTele: number;
  vnSafe: number;
  vnMax: number;
  /** Scale of the timing windows: below 1 is tighter. */
  windows: number;
  /** Middle of the gold band: the angle of attack that carries furthest on this hill, degrees. Found with scripts/tune.ts. */
  aoaMid: number;
  /** Metres of inrun the jury takes off per m/s of mean headwind, to keep the best near the hill size. */
  gatePerWind: number;
  record: number;
  recordBy: string;
}

export const HILL_SPECS: readonly HillSpec[] = [
  {
    id: 'normal',
    name: 'Wilcza Turnia',
    kind: 'Normal hill',
    k: 90,
    hs: 100,
    gamma: 34.5,
    alpha: 10.5,
    tableLen: 6.4,
    tableHeight: 2.4,
    r1: 90,
    betaK: 34.8,
    hn: 0.55,
    rL: 290,
    r2: 105,
    v0: 23.8,
    kPoints: 60,
    metreValue: 2.0,
    windHead: 6.6,
    windTail: 8.1,
    gateFactor: 4.8,
    windRange: 1.1,
    gust: 0.25,
    vnTele: 6.3,
    vnSafe: 7.4,
    vnMax: 8.3,
    windows: 1.1,
    aoaMid: 32,
    gatePerWind: 1.5,
    record: 104.0,
    recordBy: 'A. Rautakorpi',
  },
  {
    id: 'large',
    name: 'Kruczy Wierch',
    kind: 'Large hill',
    k: 125,
    hs: 138,
    gamma: 35,
    alpha: 11.5,
    tableLen: 6.8,
    tableHeight: 3.1,
    r1: 105,
    betaK: 33.8,
    hn: 0.58,
    rL: 340,
    r2: 125,
    v0: 26.1,
    kPoints: 60,
    metreValue: 1.8,
    windHead: 7.9,
    windTail: 10.2,
    gateFactor: 4.6,
    windRange: 1.6,
    gust: 0.35,
    vnTele: 6.7,
    vnSafe: 7.9,
    vnMax: 8.9,
    windows: 1.0,
    aoaMid: 31,
    gatePerWind: 1.9,
    record: 143.5,
    recordBy: 'L. Hohlfirst',
  },
  {
    id: 'flying',
    name: 'Halny Gigant',
    kind: 'Flying hill',
    k: 200,
    hs: 240,
    gamma: 35,
    alpha: 11.25,
    tableLen: 8,
    tableHeight: 3.0,
    r1: 130,
    betaK: 33.2,
    hn: 0.6,
    rL: 480,
    r2: 150,
    v0: 29.9,
    kPoints: 120,
    metreValue: 1.2,
    windHead: 7.6,
    windTail: 10.1,
    gateFactor: 3.4,
    windRange: 2.2,
    gust: 0.5,
    vnTele: 7.8,
    vnSafe: 9.0,
    vnMax: 9.9,
    windows: 0.85,
    aoaMid: 29,
    gatePerWind: 2.6,
    record: 247.0,
    recordBy: 'E. Stormyr',
  },
];

/** Half width of the gold band, degrees. */
export const BAND_HALF = 4;

/** The angle of attack band that the gauge shows on a hill, degrees. */
export function bandOf(spec: HillSpec): { lo: number; hi: number; mid: number } {
  return { lo: spec.aoaMid - BAND_HALF, hi: spec.aoaMid + BAND_HALF, mid: spec.aoaMid };
}

export interface Hill {
  spec: HillSpec;
  /** Path distance from the reference gate to the edge. */
  gateU: number;
  /** Length of the whole inrun track that is drawn. */
  inrunLen: number;
  /** Arc length where the knoll meets the landing arc. */
  sP: number;
  /** Arc length where the outrun becomes flat. */
  sU: number;
  sEnd: number;
  ds: number;
  px: Float64Array;
  py: Float64Array;
  pa: Float64Array;
  kx: number;
  ky: number;
}

export interface TrackPoint {
  x: number;
  y: number;
  /** Downhill angle of the track, radians. */
  ang: number;
  /** Radius of curvature, 0 where straight. */
  r: number;
}

/** A point on the inrun, u metres of track before the edge. */
export function inrunPoint(spec: HillSpec, u: number): TrackPoint {
  const al = spec.alpha * DEG;
  const ga = spec.gamma * DEG;
  const t = spec.tableLen;
  if (u <= t) return { x: -u * Math.cos(al), y: u * Math.sin(al), ang: al, r: 0 };
  const x1 = -t * Math.cos(al);
  const y1 = t * Math.sin(al);
  const arc = spec.r1 * (ga - al);
  if (u <= t + arc) {
    const phi = al + (u - t) / spec.r1;
    return {
      x: x1 - spec.r1 * (Math.sin(phi) - Math.sin(al)),
      y: y1 + spec.r1 * (Math.cos(al) - Math.cos(phi)),
      ang: phi,
      r: spec.r1,
    };
  }
  const x2 = x1 - spec.r1 * (Math.sin(ga) - Math.sin(al));
  const y2 = y1 + spec.r1 * (Math.cos(al) - Math.cos(ga));
  const d = u - t - arc;
  return { x: x2 - d * Math.cos(ga), y: y2 + d * Math.sin(ga), ang: ga, r: 0 };
}

/** Friction of the track (about 1.7 degrees) and drag area of the tuck over mass. */
export const TRACK_MU = 0.03;
export const TUCK_DRAG = (0.5 * 1.15 * 0.16) / 70;

/** Acceleration along the track at a point and a speed. */
export function inrunAccel(p: TrackPoint, v: number): number {
  const normal = G * Math.cos(p.ang) + (p.r > 0 ? (v * v) / p.r : 0);
  return G * Math.sin(p.ang) - TRACK_MU * normal - TUCK_DRAG * v * v;
}

/** Speed at the edge after sliding from rest u0 metres up the track. */
export function edgeSpeed(spec: HillSpec, u0: number): number {
  const dt = 1 / 240;
  let u = u0;
  let v = 0.5;
  while (u > 0) {
    v += inrunAccel(inrunPoint(spec, u), v) * dt;
    u -= v * dt;
  }
  return v;
}

function slopeAt(spec: HillSpec, sP: number, sU: number, s: number): number {
  const bK = spec.betaK * DEG;
  const bP = bK + (spec.k - sP) / spec.rL;
  if (s <= sP) {
    const b0 = bP / 6;
    const f = s / sP;
    return b0 + (bP - b0) * (1 - (1 - f) * (1 - f));
  }
  if (s <= spec.hs) return bK - (s - spec.k) / spec.rL;
  const bL = bK - (spec.hs - spec.k) / spec.rL;
  if (s <= sU) return bL * (1 - (s - spec.hs) / (sU - spec.hs));
  return 0;
}

function integrate(spec: HillSpec, sP: number, sU: number, sEnd: number, ds: number) {
  const n = Math.ceil(sEnd / ds) + 1;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const pa = new Float64Array(n);
  let x = 0;
  let y = -spec.tableHeight;
  for (let i = 0; i < n; i++) {
    const a = slopeAt(spec, sP, sU, i * ds);
    px[i] = x;
    py[i] = y;
    pa[i] = a;
    const am = slopeAt(spec, sP, sU, (i + 0.5) * ds);
    x += Math.cos(am) * ds;
    y -= Math.sin(am) * ds;
  }
  return { px, py, pa };
}

export function buildHill(spec: HillSpec): Hill {
  const ds = 0.25;
  const bL = spec.betaK * DEG - (spec.hs - spec.k) / spec.rL;
  const sU = spec.hs + bL * spec.r2;
  const sEnd = sU + 140;
  // Find the knoll length that puts K at the wanted height to length ratio.
  let lo = spec.k * 0.15;
  let hi = spec.k * 0.95;
  const ratio = (sP: number): number => {
    const p = integrate(spec, sP, sU, spec.k + 1, ds);
    const i = Math.round(spec.k / ds);
    return -(p.py[i] ?? 0) / (p.px[i] ?? 1);
  };
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    // A longer knoll is flatter on average, so the ratio falls.
    if (ratio(mid) > spec.hn) lo = mid;
    else hi = mid;
  }
  const sP = (lo + hi) / 2;
  const prof = integrate(spec, sP, sU, sEnd, ds);
  // Find the gate that gives the design speed at the edge.
  let glo = 30;
  let ghi = 220;
  for (let i = 0; i < 40; i++) {
    const mid = (glo + ghi) / 2;
    if (edgeSpeed(spec, mid) < spec.v0) glo = mid;
    else ghi = mid;
  }
  const gateU = (glo + ghi) / 2;
  const ik = Math.round(spec.k / ds);
  return {
    spec,
    gateU,
    inrunLen: gateU + 9,
    sP,
    sU,
    sEnd,
    ds,
    px: prof.px,
    py: prof.py,
    pa: prof.pa,
    kx: prof.px[ik] ?? 0,
    ky: prof.py[ik] ?? 0,
  };
}

/** Arc length of the landing profile above which the point x lies. */
export function sAtX(h: Hill, x: number): number {
  const px = h.px;
  const n = px.length;
  if (x <= 0) return 0;
  if (x >= (px[n - 1] ?? 0)) return (n - 1) * h.ds;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((px[mid] ?? 0) <= x) lo = mid;
    else hi = mid;
  }
  const x0 = px[lo] ?? 0;
  const x1 = px[hi] ?? x0 + 1;
  return (lo + (x - x0) / (x1 - x0)) * h.ds;
}

export interface SurfacePoint {
  x: number;
  y: number;
  /** Downhill slope angle, radians. */
  ang: number;
}

export function surfaceAtS(h: Hill, s: number): SurfacePoint {
  const f = Math.min(Math.max(s / h.ds, 0), h.px.length - 1.001);
  const i = Math.floor(f);
  const t = f - i;
  const x0 = h.px[i] ?? 0;
  const y0 = h.py[i] ?? 0;
  const a0 = h.pa[i] ?? 0;
  return {
    x: x0 + ((h.px[i + 1] ?? x0) - x0) * t,
    y: y0 + ((h.py[i + 1] ?? y0) - y0) * t,
    ang: a0 + ((h.pa[i + 1] ?? a0) - a0) * t,
  };
}

export function surfaceY(h: Hill, x: number): number {
  return surfaceAtS(h, sAtX(h, x)).y;
}

const cache = new Map<HillId, Hill>();
export function getHill(id: HillId): Hill {
  let h = cache.get(id);
  if (!h) {
    const spec = HILL_SPECS.find((s) => s.id === id);
    if (!spec) throw new Error(`Unknown hill: ${id}`);
    h = buildHill(spec);
    cache.set(id, h);
  }
  return h;
}

/** The gate the jury picks for a cup from its mean wind: metres of inrun against the reference gate, in half metre steps. */
export function juryGate(spec: HillSpec, windMean: number): number {
  return -Math.round(windMean * spec.gatePerWind * 2) / 2;
}
