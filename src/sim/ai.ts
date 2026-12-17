// Computer jumpers. They fly the same simulation as the player, through a pilot with human sized errors.
import { bandOf, type Hill, sAtX } from './hill.ts';
import { createJump, type Input, type JumpOpts, type JumpResult, jumpResult, type JumpState, step } from './jump.ts';
import type { Rng } from './rng.ts';

export interface PilotSkill {
  /** Seconds before (positive) or after (negative) the edge of the takeoff press. NaN never pushes. */
  takeoffErr: number;
  /** How the lean is flown. */
  flight: 'track' | 'never' | 'always';
  /** Degrees off the middle of the band that the pilot aims for. */
  aoaBias: number;
  /** Seconds between corrections. */
  react: number;
  /** Degrees of misjudgement at each correction. */
  noise: number;
  /** Seconds before touchdown of the landing press. NaN never lands. */
  landTau: number;
}

export type Pilot = (st: JumpState) => Input;

export function makePilot(sk: PilotSkill, rng: Rng): Pilot {
  let hold = false;
  let nextLook = 0;
  let pushed = false;
  let landed = false;
  return (st) => {
    let press = false;
    if (st.phase === 'gate') {
      press = st.t > 0.3;
    } else if (st.phase === 'inrun') {
      if (!pushed && sk.takeoffErr >= 0 && st.u / Math.max(st.v, 1) <= Math.max(sk.takeoffErr, 0.005)) {
        press = true;
        pushed = true;
      }
    } else if (st.phase === 'flight') {
      if (!pushed && sk.takeoffErr < 0 && st.tFlight >= -sk.takeoffErr) {
        press = true;
        pushed = true;
      }
      if (st.zone) {
        if (!landed && !Number.isNaN(sk.landTau)) {
          const spec = st.hill.spec;
          // Past the hill size a sensible jumper puts both feet down early.
          const far = sAtX(st.hill, st.x) > spec.hs - 4;
          const tau = far ? Math.max(sk.landTau, 0.55 * spec.windows) : sk.landTau;
          if (st.tau <= tau && st.tFlight - st.zoneT >= 0.11) {
            press = true;
            landed = true;
          }
        }
      } else if (sk.flight === 'never') {
        hold = false;
      } else if (sk.flight === 'always') {
        hold = st.tFlight > 0.5;
      } else if (st.tFlight >= nextLook) {
        nextLook = st.tFlight + sk.react;
        hold = st.aoa > bandOf(st.hill.spec).mid + sk.aoaBias + sk.noise * rng.gauss();
      }
    }
    return { press, hold: press || hold };
  };
}

export function flyJump(hill: Hill, opts: JumpOpts, pilot: Pilot): JumpResult {
  const st = createJump(hill, opts);
  for (let i = 0; i < 240 * 40 && st.phase !== 'outrun' && st.phase !== 'done'; i++) {
    step(st, pilot(st));
    st.events.length = 0;
  }
  return jumpResult(st);
}

export interface Rival {
  name: string;
  nat: string;
  /** 0 is a nervous junior, 1 is the best in the world. */
  skill: number;
}

// Invented names. None of them is a real jumper.
export const RIVALS: readonly Rival[] = [
  { name: 'Aapo Rautakorpi', nat: 'FIN', skill: 0.9 },
  { name: 'Leander Hohlfirst', nat: 'AUT', skill: 0.83 },
  { name: 'Eirik Stormyr', nat: 'NOR', skill: 0.76 },
  { name: 'Tymon Brzask', nat: 'POL', skill: 0.69 },
  { name: 'Ryota Kamishiro', nat: 'JPN', skill: 0.62 },
  { name: 'Zan Podgrivec', nat: 'SLO', skill: 0.55 },
  { name: 'Jonas Windgassen', nat: 'GER', skill: 0.47 },
  { name: 'Kacper Szron', nat: 'POL', skill: 0.39 },
  { name: 'Ville Hankikoski', nat: 'FIN', skill: 0.31 },
  { name: 'Matteo Valbruna', nat: 'ITA', skill: 0.22 },
  { name: 'Odin Fjellheim', nat: 'NOR', skill: 0.13 },
];

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** One jump's worth of errors for a rival: the better he is, the smaller they are. */
export function rivalPilot(skill: number, rng: Rng): PilotSkill {
  const form = Math.min(1, Math.max(0, skill + rng.gauss() * 0.08));
  // Now and then a landing is missed outright: about one jump in 35 for the weakest, one in 250 for the best.
  const botched = rng.next() < mix(0.03, 0.004, form);
  return {
    takeoffErr: Math.min(0.13, Math.max(-0.08, 0.012 + rng.gauss() * mix(0.09, 0.016, form))),
    flight: 'track',
    aoaBias: rng.gauss() * mix(7, 0.8, form),
    react: mix(0.32, 0.1, form),
    noise: mix(3.5, 0.8, form),
    landTau: botched ? Number.NaN : 0.15 + Math.abs(rng.gauss()) * mix(0.28, 0.04, form),
  };
}
