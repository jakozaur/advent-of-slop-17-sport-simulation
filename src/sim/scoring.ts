// FIS style scoring: distance points around K, five judges with the highest and lowest dropped,
// wind and gate compensation. Pure.
import type { HillSpec } from './hill.ts';
import type { JumpResult } from './jump.ts';
import type { Rng } from './rng.ts';

export interface Score {
  dist: number;
  distPts: number;
  flightDed: number;
  landDed: number;
  outrunDed: number;
  judges: number[];
  /** Indexes of the dropped highest and lowest marks. */
  dropHi: number;
  dropLo: number;
  stylePts: number;
  windAvg: number;
  windPts: number;
  gatePts: number;
  total: number;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round2 = (v: number): number => Math.round(v * 100) / 100;

export function distancePoints(spec: HillSpec, dist: number): number {
  return spec.kPoints + (dist - spec.k) * spec.metreValue;
}

export function windPoints(spec: HillSpec, windAvg: number): number {
  return round1(-windAvg * (windAvg > 0 ? spec.windHead : spec.windTail));
}

export function gatePoints(spec: HillSpec, gateOffset: number): number {
  return round1(-gateOffset * spec.gateFactor);
}

export function scoreJump(spec: HillSpec, r: JumpResult, rng: Rng): Score {
  // Flight: nobody is flawless (20s are rare), then unsteady angle, a weak takeoff, and (as judges do in practice) a jump well short of K.
  const short = Math.min(1.5, Math.max(0, ((spec.k - r.dist) / spec.k) * 5));
  const flightDed = Math.min(5, 0.6 + Math.min(2.5, r.aoaDev * 0.4) + (1 - r.q) * 1.0 + short);
  const landDed = r.landDed;
  const outrunDed = r.kind === 'fall' ? 7 : r.kind === 'hand' ? 3 : 0;
  const ded = flightDed + landDed + outrunDed;
  const judges: number[] = [];
  for (let i = 0; i < 5; i++) {
    const raw = 20 - ded + (rng.next() - 0.5) * 0.9;
    judges.push(Math.min(20, Math.max(0, Math.round(raw * 2) / 2)));
  }
  let dropHi = 0;
  let dropLo = 0;
  judges.forEach((m, i) => {
    if (m > (judges[dropHi] ?? 0)) dropHi = i;
    if (m <= (judges[dropLo] ?? 0)) dropLo = i;
  });
  if (dropHi === dropLo) dropLo = dropHi === 4 ? 3 : 4;
  const stylePts = judges.reduce((sum, m, i) => (i === dropHi || i === dropLo ? sum : sum + m), 0);
  const distPts = distancePoints(spec, r.dist);
  // The average is rounded to the two decimals that are shown, so the card can be checked by hand.
  const windAvg = round2(r.windAvg);
  const windPts = windPoints(spec, windAvg);
  const gatePts = gatePoints(spec, r.gateOffset);
  return {
    dist: r.dist,
    distPts: round1(distPts),
    flightDed,
    landDed,
    outrunDed,
    judges,
    dropHi,
    dropLo,
    stylePts,
    windAvg,
    windPts,
    gatePts,
    total: Math.max(0, round1(distPts + stylePts + windPts + gatePts)),
  };
}
