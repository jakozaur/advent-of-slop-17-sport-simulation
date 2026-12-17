// Headless tuning table: node scripts/tune.ts
// Flies pilots of several skill levels on every hill and prints distances, so the physics can be tuned
// without a browser.
import { makePilot, flyJump, RIVALS, rivalPilot, type PilotSkill } from '../src/sim/ai.ts';
import { DEG, HILL_SPECS, buildHill, juryGate, surfaceAtS, type Hill } from '../src/sim/hill.ts';
import type { JumpOpts } from '../src/sim/jump.ts';
import { createCup, standing, PLAYER } from '../src/sim/cup.ts';
import { makeRng } from '../src/sim/rng.ts';
import { scoreJump } from '../src/sim/scoring.ts';

const calm = (over: Partial<JumpOpts> = {}): JumpOpts => ({
  windBase: 0,
  gust: 0,
  windSeed: 1,
  gateOffset: 0,
  assist: false,
  windowScale: 1,
  ...over,
});

const levels: Record<string, { sk: PilotSkill; opts?: Partial<JumpOpts> }> = {
  perfect: { sk: { takeoffErr: 0, flight: 'track', aoaBias: 0, react: 0.01, noise: 0, landTau: 0.15 } },
  great: { sk: { takeoffErr: 0.02, flight: 'track', aoaBias: 1, react: 0.12, noise: 1, landTau: 0.17 } },
  good: { sk: { takeoffErr: 0.04, flight: 'track', aoaBias: 2.5, react: 0.2, noise: 2, landTau: 0.25 } },
  decent: { sk: { takeoffErr: 0.065, flight: 'track', aoaBias: -4, react: 0.3, noise: 3, landTau: 0.35 } },
  'first (assist)': {
    sk: { takeoffErr: 0.07, flight: 'never', aoaBias: 0, react: 1, noise: 0, landTau: 0.5 },
    opts: { assist: true, windowScale: 1.4 },
  },
  // The second and third jump of a new player: a clumsy lean, with and without the stops of a guided jump.
  'clumsy (guided)': {
    sk: { takeoffErr: 0.07, flight: 'track', aoaBias: 7, react: 0.5, noise: 6, landTau: 0.4 },
    opts: { guide: true, windowScale: 1.4 },
  },
  'clumsy (free)': {
    sk: { takeoffErr: 0.07, flight: 'track', aoaBias: 7, react: 0.5, noise: 6, landTau: 0.4 },
    opts: { windowScale: 1.4 },
  },
  'sloppy (no lean)': { sk: { takeoffErr: 0.1, flight: 'never', aoaBias: 0, react: 1, noise: 0, landTau: 0.6 } },
  'sloppy (dive)': { sk: { takeoffErr: 0.1, flight: 'always', aoaBias: 0, react: 1, noise: 0, landTau: 0.6 } },
  'late 80 ms': { sk: { takeoffErr: -0.08, flight: 'track', aoaBias: 2, react: 0.2, noise: 2, landTau: 0.25 } },
  'early 200 ms': { sk: { takeoffErr: 0.2, flight: 'track', aoaBias: 2, react: 0.2, noise: 2, landTau: 0.25 } },
  'no takeoff': { sk: { takeoffErr: NaN, flight: 'track', aoaBias: 2, react: 0.2, noise: 2, landTau: 0.25 } },
  'no landing': { sk: { takeoffErr: 0.03, flight: 'track', aoaBias: 1, react: 0.15, noise: 1, landTau: NaN } },
};

const f = (v: number, d = 1, w = 7): string => v.toFixed(d).padStart(w);

function describe(hill: Hill): void {
  const s = hill.spec;
  const at = (d: number) => surfaceAtS(hill, d);
  console.log(
    `\n== ${s.name} K${s.k} HS${s.hs} == gate ${hill.gateU.toFixed(1)} m of inrun, knoll to P ${hill.sP.toFixed(1)} m, ` +
      `slope P ${(at(hill.sP).ang / DEG).toFixed(1)} K ${(at(s.k).ang / DEG).toFixed(1)} HS ${(at(s.hs).ang / DEG).toFixed(1)} deg, ` +
      `K at n ${hill.kx.toFixed(1)} h ${(-hill.ky).toFixed(1)} (h/n ${(-hill.ky / hill.kx).toFixed(3)}), flat from ${hill.sU.toFixed(0)} m`,
  );
}

for (const spec of HILL_SPECS) {
  const hill = buildHill(spec);
  describe(hill);
  console.log('level              dist   pts  style  land      vn  speed  time  maxH  band%   q');
  for (const [name, lv] of Object.entries(levels)) {
    const r = flyJump(hill, calm(lv.opts), makePilot(lv.sk, makeRng(7)));
    const sc = scoreJump(spec, r, makeRng(3));
    console.log(
      `${name.padEnd(17)}${f(r.dist)}${f(sc.total, 1, 6)}${f(sc.stylePts, 1, 7)}  ${r.kind.padEnd(8)}${f(r.vn, 1, 5)}` +
        `${f(r.edgeSpeed * 3.6, 1, 7)}${f(r.flightTime, 2, 6)}${f(r.maxHeight, 1, 6)}${f(r.bandShare * 100, 0, 6)}${f(r.q, 2, 6)}`,
    );
  }
  // Best constant angle of attack, to place the band.
  let line = 'target aoa -> dist:';
  for (let a = 24; a <= 44; a += 2) {
    const r = flyJump(hill, calm(), makePilot({ takeoffErr: 0, flight: 'track', aoaBias: a - spec.aoaMid, react: 0.01, noise: 0, landTau: 0.15 }, makeRng(1)));
    line += ` ${a}:${r.dist.toFixed(1)}`;
  }
  console.log(line);
  let ql = 'takeoff ms -> dist:';
  for (const ms of [-120, -80, -50, -30, 0, 30, 50, 80, 120, 180]) {
    const r = flyJump(hill, calm(), makePilot({ ...levels.perfect!.sk, takeoffErr: ms === 0 ? 0 : ms / 1000 }, makeRng(1)));
    ql += ` ${ms}:${r.dist.toFixed(1)}`;
  }
  console.log(ql + '  (negative is late)');
  let ll = 'landing press s -> dist/kind/ded:';
  for (const tau of [0.03, 0.08, 0.15, 0.3, 0.5, 0.75]) {
    const r = flyJump(hill, calm(), makePilot({ ...levels.great!.sk, landTau: tau }, makeRng(1)));
    ll += ` ${tau}:${r.dist.toFixed(1)}/${r.kind}/${r.landDed.toFixed(1)}`;
  }
  console.log(ll);
  // Wind and gate sensitivity of a great jump.
  const great = levels.perfect!.sk;
  const base = flyJump(hill, calm(), makePilot(great, makeRng(7))).s;
  let wl = 'wind m/s -> metres:';
  for (const w of [-2, -1, 1, 2]) {
    const d = flyJump(hill, calm({ windBase: w }), makePilot(great, makeRng(7))).s;
    wl += ` ${w}:${(d - base).toFixed(1)} (${((d - base) / w).toFixed(1)}/ms, ${(((d - base) / w) * spec.metreValue).toFixed(1)} pts)`;
  }
  console.log(wl);
  let gl = 'gate m -> metres:';
  for (const g of [-2, -1, 1, 2]) {
    const d = flyJump(hill, calm({ gateOffset: g }), makePilot(great, makeRng(7))).s;
    gl += ` ${g}:${(d - base).toFixed(1)} (${(((d - base) / g) * spec.metreValue).toFixed(1)} pts/m)`;
  }
  console.log(gl);
  // Landing impact along the hill.
  let vl = 'impact vn by distance (gate raised):';
  for (const g of [0, 2, 4, 6, 8, 10]) {
    const r = flyJump(hill, calm({ gateOffset: g }), makePilot(levels.perfect!.sk, makeRng(7)));
    vl += ` ${r.dist.toFixed(1)}:${r.vn.toFixed(1)}(${r.kind})`;
  }
  console.log(vl);
  // The field: 100 cups of rivals in the cup's wind and gate, one jump each.
  const rng = makeRng(99);
  const rows = RIVALS.map((rv) => ({ name: rv.name, d: [] as number[], p: [] as number[], falls: 0 }));
  for (let c = 0; c < 100; c++) {
    const windCup = rng.range(-spec.windRange, spec.windRange);
    RIVALS.forEach((rv, i) => {
      const row = rows[i]!;
      const opts = calm({ gateOffset: juryGate(spec, windCup), windBase: windCup + rng.gauss() * 0.3, gust: spec.gust, windSeed: rng.int(100000) });
      const r = flyJump(hill, opts, makePilot(rivalPilot(rv.skill, rng), rng));
      const sc = scoreJump(spec, r, rng);
      row.d.push(r.dist);
      row.p.push(sc.total);
      if (r.kind === 'fall') row.falls++;
    });
  }
  const q = (a: number[], p: number): number => [...a].sort((x, y) => x - y)[Math.floor(p * (a.length - 1))] ?? 0;
  console.log('rival               skill  d10    d50    d90   dmax   p10    p50    p90  falls  >HS');
  rows.forEach((row, i) => {
    console.log(
      `${row.name.padEnd(19)}${f(RIVALS[i]!.skill, 2, 5)}${f(q(row.d, 0.1))}${f(q(row.d, 0.5))}${f(q(row.d, 0.9))}${f(Math.max(...row.d))}` +
        `${f(q(row.p, 0.1))}${f(q(row.p, 0.5))}${f(q(row.p, 0.9))}${f(row.falls, 0, 5)}${f(row.d.filter((d) => d > spec.hs).length, 0, 6)}`,
    );
  });
}

// Where a human of each level would finish: 300 cups per hill, the proxy flies both rounds in the cup's
// own wind and gate, and is ranked against the eleven rivals.
console.log('\n== Cup placings of human proxies (300 cups a hill): median rank, share of wins, share of podiums ==');
for (const spec of HILL_SPECS) {
  const hill = buildHill(spec);
  const names = ['first (assist)', 'decent', 'good', 'great', 'perfect'];
  const ranks: Record<string, number[]> = {};
  const winner: number[] = [];
  for (const n of names) ranks[n] = [];
  for (let c = 0; c < 300; c++) {
    const cup = createCup(hill, 1000 + c, 'You');
    const rng = makeRng(5000 + c);
    for (const n of names) {
      const lv = levels[n]!;
      const me = cup.entries[PLAYER]!;
      for (let r = 0; r < 2; r++) {
        const opts = calm({ ...lv.opts, windBase: cup.playerWind[r]!, gust: spec.gust, windSeed: cup.playerSeed[r]!, gateOffset: cup.gate });
        // A human is not a metronome: jitter the takeoff of each proxy a little.
        const sk = { ...lv.sk, takeoffErr: n === 'perfect' ? 0 : lv.sk.takeoffErr + rng.gauss() * 0.012 };
        const result = flyJump(hill, opts, makePilot(sk, rng));
        me.jumps[r] = { result, score: scoreJump(spec, result, rng) };
      }
      const rows = standing(cup, () => 2);
      ranks[n]!.push(rows.find((x) => x.entry.id === PLAYER)!.rank);
      if (n === 'perfect') winner.push(Math.max(...rows.filter((x) => x.entry.id !== PLAYER).map((x) => x.total)));
    }
  }
  const med = (a: number[]): number => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
  let line = `${spec.name.padEnd(14)}`;
  for (const n of names) {
    const a = ranks[n]!;
    line += ` | ${n}: rank ${med(a)}, wins ${((a.filter((x) => x === 1).length / a.length) * 100).toFixed(0)}%, podium ${((a.filter((x) => x <= 3).length / a.length) * 100).toFixed(0)}%`;
  }
  console.log(line + ` | best rival total: median ${med(winner).toFixed(1)}`);
}
