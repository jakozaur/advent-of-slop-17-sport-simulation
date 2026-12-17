// A cup: two rounds on one hill against the rivals. Pure. The rivals' jumps are flown up front from the seed,
// the player's are added as he makes them.
import { flyJump, makePilot, RIVALS, rivalPilot } from './ai.ts';
import { type Hill, juryGate } from './hill.ts';
import type { JumpOpts, JumpResult } from './jump.ts';
import { makeRng, type Rng } from './rng.ts';
import { type Score, scoreJump } from './scoring.ts';

export interface JumpRecord {
  result: JumpResult;
  score: Score;
}

export interface Entry {
  /** 0 is the player. */
  id: number;
  name: string;
  nat: string;
  jumps: (JumpRecord | null)[];
}

export interface Cup {
  hill: Hill;
  seed: number;
  windMean: number;
  /** Metres of inrun against the reference gate. */
  gate: number;
  entries: Entry[];
  /** Ids in the order of the first round. */
  order1: number[];
  rng: Rng;
  playerWind: [number, number];
  playerSeed: [number, number];
}

export const PLAYER = 0;

function jumpWind(cup: { windMean: number; hill: Hill }, rng: Rng): number {
  return cup.windMean + rng.gauss() * 0.22 * cup.hill.spec.windRange;
}

export function createCup(hill: Hill, seed: number, playerName: string): Cup {
  const rng = makeRng(seed);
  const spec = hill.spec;
  const windMean = rng.range(-spec.windRange, spec.windRange);
  const gate = juryGate(spec, windMean);
  const base = { windMean, hill };
  const entries: Entry[] = [{ id: PLAYER, name: playerName, nat: 'YOU', jumps: [null, null] }];
  RIVALS.forEach((rv, i) => {
    const jumps: JumpRecord[] = [];
    for (let round = 0; round < 2; round++) {
      const opts: JumpOpts = {
        windBase: jumpWind(base, rng),
        gust: spec.gust,
        windSeed: rng.int(100000),
        gateOffset: gate,
        assist: false,
        windowScale: 1,
      };
      const result = flyJump(hill, opts, makePilot(rivalPilot(rv.skill, rng), rng));
      jumps.push({ result, score: scoreJump(spec, result, rng) });
    }
    entries.push({ id: i + 1, name: rv.name, nat: rv.nat, jumps });
  });
  // Start order of round one: shuffled, with the player in the second half so there is a mark to chase.
  const ids = entries.map((e) => e.id).filter((id) => id !== PLAYER);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const a = ids[i] ?? 0;
    ids[i] = ids[j] ?? 0;
    ids[j] = a;
  }
  ids.splice(6 + rng.int(ids.length - 5), 0, PLAYER);
  return {
    hill,
    seed,
    windMean,
    gate,
    entries,
    order1: ids,
    rng,
    playerWind: [jumpWind(base, rng), jumpWind(base, rng)],
    playerSeed: [rng.int(100000), rng.int(100000)],
  };
}

export function total(e: Entry, rounds: number): number {
  let sum = 0;
  for (let i = 0; i < rounds; i++) sum += e.jumps[i]?.score.total ?? 0;
  return Math.round(sum * 10) / 10;
}

/** Ids in the order of round two: the reverse of the standing after round one, so the leader jumps last. */
export function order2(cup: Cup): number[] {
  return [...cup.entries].sort((a, b) => total(a, 1) - total(b, 1) || b.id - a.id).map((e) => e.id);
}

export interface Row {
  entry: Entry;
  rank: number;
  total: number;
}

/**
 * Standing over the jumps that count: `done` says, per entry id, how many rounds of his are in.
 * Entries with no jump in are left out.
 */
export function standing(cup: Cup, done: (id: number) => number): Row[] {
  const rows = cup.entries
    .filter((e) => done(e.id) > 0)
    .map((e) => ({ entry: e, rank: 0, total: total(e, done(e.id)) }))
    .sort((a, b) => b.total - a.total);
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.total === r.total ? prev.rank : i + 1;
  });
  return rows;
}
