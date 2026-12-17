// Halny: the game loop, input, HUD and cards. The physics lives in src/sim (pure), the drawing in render.ts.
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800-italic.css';
import './style.css';
import { Sound } from './audio.ts';
import { type Box, type Mark, Renderer } from './render.ts';
import { type Cup, createCup, type JumpRecord, order2, PLAYER, standing, total } from './sim/cup.ts';
import { getHill, HILL_SPECS, type Hill, type HillId, juryGate, sAtX } from './sim/hill.ts';
import { CUE_TIME, createJump, DT, type JumpOpts, type JumpResult, jumpResult, type JumpState, step } from './sim/jump.ts';
import { makeRng } from './sim/rng.ts';
import { gatePoints, scoreJump, windPoints } from './sim/scoring.ts';
import { hillSave, loadSave, storeSave } from './storage.ts';

const GOLD = '#ffd23f';
const TEAL = '#19c3a6';
const RED = '#e8243c';
const SNOW = '#f3f6fd';

const root = document.querySelector<HTMLElement>('#app');
if (root === null) throw new Error('Missing #app in index.html');
const app: HTMLElement = root;

app.innerHTML = `
  <canvas id="stage" aria-label="Ski jumping hill. Press space, click or tap to jump."></canvas>
  <div id="hud">
    <header id="plate">
      <h1>Halny</h1>
      <p id="hill-line"></p>
      <p id="round-line"></p>
    </header>
    <div id="wind" role="status">
      <svg id="wind-arrow" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 9h40V2l20 10-20 10v-7H2z"/></svg>
      <p><b id="wind-val">0.0</b> m/s <span id="wind-dir">calm</span></p>
      <p id="wind-comp"></p>
    </div>
    <p id="chase"></p>
    <div id="readout"><b id="big"></b><span id="unit"></span><p id="small"></p></div>
    <p id="prompt" aria-live="polite"></p>
    <nav id="tools" aria-label="Game options"></nav>
  </div>
  <section id="card" hidden></section>
`;

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

const canvas = el<HTMLCanvasElement>('stage');
const hillLine = el('hill-line');
const roundLine = el('round-line');
const windBox = el('wind');
const windVal = el('wind-val');
const windDir = el('wind-dir');
const windComp = el('wind-comp');
const chase = el('chase');
const big = el('big');
const unit = el('unit');
const small = el('small');
const promptEl = el('prompt');
const tools = el('tools');
const card = el('card');

const renderer = new Renderer(canvas);
const sound = new Sound();
const save = loadSave();
sound.muted = save.muted;

type Mode = 'cup' | 'practice';
type Screen = 'jump' | 'result' | 'final';

let mode: Mode = 'cup';
let hill: Hill = getHill('normal');
let cup: Cup | null = null;
let round = 0;
let st: JumpState = createJump(hill, { windBase: 0, gust: 0, windSeed: 1, gateOffset: 0, assist: false, windowScale: 1 });
let screen: Screen = 'jump';
let crowd = 0.12;
let marks: Mark[] = [];
let lastRecord: JumpRecord | null = null;
let touch = window.matchMedia('(pointer: coarse)').matches;
let hold = false;
let acc = 0;
let last = performance.now();
let cardAt = 0;
let primary: (() => void) | null = null;
let timers: number[] = [];
let passedK = false;
let warnedEarly = false;
let assist = false;
let guide = false;
let paused = false;
let chaseText = '';
/** Row of the final table whose score sheet is open. */
let openRow: number | null = null;
/** What is holding the button down right now: the space bar, and each pointer by its id. */
const held = new Set<string>();
const queue: { t: number; down: boolean }[] = [];
const practiceRng = makeRng((Date.now() ^ 0x5f3759df) >>> 0);

const text = (node: HTMLElement, value: string): void => {
  if (node.textContent !== value) node.textContent = value;
};
const m1 = (v: number): string => v.toFixed(1);
const m2 = (v: number): string => v.toFixed(2);
/** One decimal with a real minus sign, for numbers that can go below zero. */
const num = (v: number): string => (v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
const signed = (v: number): string => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
const round2 = (v: number): number => Math.round(v * 100) / 100;
const shortName = (name: string): string => name.replace(/^(\S)\S*\s+/, '$1. ');
const stoodUp = (r: JumpResult): boolean => r.kind !== 'fall' && r.kind !== 'hand';
const ordinal = (n: number): string => {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};
const act = (): string => (touch ? 'Tap' : 'Press space or click');
const gateNumber = (offset: number): number => 15 + Math.round(offset * 2);

function clearTimers(): void {
  timers.forEach((t) => window.clearTimeout(t));
  timers = [];
}
function later(ms: number, fn: () => void): void {
  timers.push(window.setTimeout(fn, ms));
}

// ---------- Session flow ----------

function newCup(id: HillId): void {
  hill = getHill(id);
  mode = 'cup';
  cup = createCup(hill, (Math.random() * 2 ** 31) >>> 0, 'You');
  round = 0;
  startJump();
}

function startPractice(id: HillId): void {
  hill = getHill(id);
  mode = 'practice';
  cup = null;
  round = 0;
  startJump();
}

function startJump(): void {
  clearTimers();
  const spec = hill.spec;
  // The very first jump flies the lean itself, the next two have stops just outside the band, and the first
  // two have wider timing windows.
  assist = save.jumps === 0;
  guide = save.jumps === 1 || save.jumps === 2;
  const windowScale = save.jumps < 2 ? 1.4 : 1;
  let opts: JumpOpts;
  if (cup) {
    opts = {
      windBase: cup.playerWind[round] ?? 0,
      gust: spec.gust,
      windSeed: cup.playerSeed[round] ?? 1,
      gateOffset: cup.gate,
      assist,
      windowScale,
      guide,
    };
  } else {
    const windMean = practiceRng.range(-spec.windRange, spec.windRange);
    opts = {
      windBase: windMean,
      gust: spec.gust,
      windSeed: practiceRng.int(100000),
      gateOffset: juryGate(spec, windMean),
      assist,
      windowScale,
      guide,
    };
  }
  st = createJump(hill, opts);
  screen = 'jump';
  queue.length = 0;
  held.clear();
  hold = false;
  paused = false;
  acc = 0;
  passedK = false;
  warnedEarly = false;
  lastRecord = null;
  crowd = 0.12;
  card.hidden = true;
  card.innerHTML = '';
  primary = null;
  renderer.reset();
  buildMarks();
  text(hillLine, `${spec.name}  K${spec.k}  HS${spec.hs}`);
  const gate = `gate ${gateNumber(opts.gateOffset)}`;
  text(roundLine, cup ? `Round ${round + 1} of 2, ${gate}` : `Practice, ${gate}`);
  renderTools();
}

/**
 * Rivals set hill records too. `done` says how many rounds of each rival have been jumped by now; a jump
 * counts when it was stood without a hand in the snow.
 */
function fieldRecords(c: Cup, done: (id: number) => number): void {
  const hs = hillSave(save, hill.spec.id);
  let changed = false;
  for (const e of c.entries) {
    if (e.id === PLAYER) continue;
    for (let r = 0; r < done(e.id); r++) {
      const j = e.jumps[r];
      if (j && stoodUp(j.result) && j.score.dist > Math.max(hill.spec.record, hs.record)) {
        hs.record = j.score.dist;
        hs.recordBy = shortName(e.name);
        changed = true;
      }
    }
  }
  if (changed) storeSave(save);
}

function buildMarks(): void {
  const spec = hill.spec;
  const hs = hillSave(save, hill.spec.id);
  marks = [];
  chaseText = '';
  if (cup) {
    const me = cup.entries[PLAYER];
    const n = cup.entries.length;
    if (round === 0) {
      const before = cup.order1.slice(0, cup.order1.indexOf(PLAYER));
      const went = new Set(before);
      fieldRecords(cup, (id) => (went.has(id) ? 1 : 0));
      let best: JumpRecord | null = null;
      let who = '';
      for (const id of before) {
        const e = cup.entries[id];
        const j = e?.jumps[0];
        if (e && j && (!best || j.score.total > best.score.total)) {
          best = j;
          who = e.name;
        }
      }
      if (best) {
        marks.push({ s: best.score.dist, label: `Leader ${m1(best.score.dist)}`, color: TEAL });
        chaseText = `Leader: ${who}, ${m1(best.score.dist)} m, ${m1(best.score.total)} pts`;
      }
    } else if (me) {
      const order = order2(cup);
      const before = order.slice(0, order.indexOf(PLAYER));
      const went = new Set(before);
      fieldRecords(cup, (id) => (went.has(id) ? 2 : 1));
      let lead = 0;
      for (const id of before) {
        const e = cup.entries[id];
        if (e) lead = Math.max(lead, total(e, 2));
      }
      // Round two runs from the last place of round one to the first, so "the lead" is over those who went.
      const turn = `Worst goes first: you jump ${ordinal(before.length + 1)} of ${n}`;
      if (before.length > 0) {
        // Assumes three 18s from the judges and no wind points: a guide, not a promise.
        const need = lead - total(me, 1) + 0.1;
        const dist = Math.ceil((spec.k + (need - 54 - spec.kPoints - gatePoints(spec, cup.gate)) / spec.metreValue) * 2) / 2;
        if (dist <= spec.k * 0.5) {
          chaseText = `${turn}. Any clean jump leads for now`;
        } else {
          chaseText = `${turn}. To lead for now: about ${m1(dist)} m`;
          if (dist < spec.hs * 1.08) marks.push({ s: dist, label: `To lead ${m1(dist)}`, color: TEAL });
        }
      } else {
        chaseText = `${turn}, the rest follow`;
      }
    }
  }
  const record = Math.max(spec.record, hs.record);
  marks.push({ s: record, label: `Record ${m1(record)}`, color: SNOW });
  if (hs.pb > 0 && Math.abs(hs.pb - record) > 0.01) marks.push({ s: hs.pb, label: `Your best ${m1(hs.pb)}`, color: GOLD });
  if (!chaseText) chaseText = `Hill record: ${m1(record)} m, ${recordHolder()}`;
}

function recordHolder(): string {
  const hs = hillSave(save, hill.spec.id);
  if (hs.record <= hill.spec.record) return hill.spec.recordBy;
  // Saves from before rivals could take the record have no name: then it was the player's.
  return hs.recordBy === undefined || hs.recordBy === 'You' ? 'yours' : hs.recordBy;
}

// The toolbar is built once and then only updated, so a click keeps the keyboard focus on its button.
tools.innerHTML = `
  <div class="group" role="group" aria-label="Hill">${HILL_SPECS.map(
    (s) => `<button type="button" data-hill="${s.id}" title="${s.name}, ${s.kind.toLowerCase()}">HS${s.hs}</button>`,
  ).join('')}</div>
  <div class="group" role="group" aria-label="Mode">
    <button type="button" data-mode="cup">Cup</button>
    <button type="button" data-mode="practice">Practice</button>
  </div>
  <button type="button" id="mute" title="Sound (M)"></button>
`;

function renderTools(): void {
  tools.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
    if (btn.dataset.hill) btn.setAttribute('aria-pressed', String(btn.dataset.hill === hill.spec.id));
    else if (btn.dataset.mode) btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
    else {
      btn.setAttribute('aria-pressed', String(!save.muted));
      text(btn, save.muted ? 'Sound off' : 'Sound on');
    }
  });
}

tools.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest('button');
  if (!btn) return;
  sound.unlock();
  sound.click();
  const id = btn.dataset.hill as HillId | undefined;
  const md = btn.dataset.mode as Mode | undefined;
  if (id) {
    if (mode === 'cup') newCup(id);
    else startPractice(id);
  } else if (md) {
    if (md === 'cup') newCup(hill.spec.id);
    else startPractice(hill.spec.id);
  } else if (btn.id === 'mute') {
    toggleMute();
  }
});

function toggleMute(): void {
  save.muted = !save.muted;
  sound.setMuted(save.muted);
  storeSave(save);
  renderTools();
}

function restart(): void {
  sound.click();
  if (mode === 'cup') newCup(hill.spec.id);
  else startJump();
}

// ---------- Jump events ----------

function takeoffWords(r: { jumped: boolean; offset: number; q: number; earlyBy: number }): { title: string; detail: string } {
  if (!r.jumped && r.earlyBy > 0) return { title: 'Tapped too early', detail: `${r.earlyBy.toFixed(1)} s before the edge, so no push` };
  if (!r.jumped) return { title: 'No push', detail: 'you rolled off the table' };
  const ms = Math.round(Math.abs(r.offset) * 1000);
  const side = r.offset >= 0 ? 'early' : 'late';
  const title = r.q >= 0.97 ? 'Perfect takeoff' : r.q >= 0.88 ? 'Good takeoff' : r.offset >= 0 ? 'Too early' : 'Too late';
  return { title, detail: ms < 4 ? 'dead on the edge' : `${ms} ms ${side}` };
}

function handleEvents(): void {
  for (const ev of st.events) {
    if (ev === 'start') {
      sound.start();
    } else if (ev === 'early') {
      if (!warnedEarly) {
        warnedEarly = true;
        renderer.float('Not yet: jump at the edge', st.x, st.y, SNOW);
      }
    } else if (ev === 'takeoff') {
      const w = takeoffWords({ jumped: true, offset: st.takeoffOffset, q: st.q, earlyBy: 0 });
      sound.takeoff(st.q);
      // Rides with the jumper: pinned to the table it slid away under the plates of the HUD.
      renderer.float(`${w.title}, ${w.detail}`, 0, 0, st.q >= 0.88 ? GOLD : SNOW, true);
      renderer.spray(0, 0, st.vx * 0.3, 2, 14, 3);
      if (st.q >= 0.97) renderer.pulse(GOLD);
    } else if (ev === 'zone' || ev === 'prep') {
      sound.tick();
    } else if (ev === 'touchdown' || ev === 'crash') {
      const land = st.landing;
      if (!land) continue;
      const spec = hill.spec;
      if (ev === 'crash') {
        sound.crash();
        renderer.crash(st);
        renderer.spray(st.x, st.y, st.vx, 4, 90, 9);
        renderer.thump(1.6);
        renderer.float(land.tau < 0 ? 'Crash! No landing' : 'Crash!', st.x, st.y, RED);
        crowd = 0.75;
      } else {
        const clean = land.kind === 'telemark' && land.ded < 0.6;
        sound.land(clean);
        renderer.spray(st.x, st.y, st.vx, 2, 36, 5);
        renderer.thump(0.5 + Math.min(0.7, land.vn / 12));
        const word =
          land.kind === 'telemark'
            ? land.ded < 0.3
              ? 'Telemark!'
              : 'Telemark'
            : land.kind === 'shaky'
              ? 'Late, shaky landing'
              : land.kind === 'hand'
                ? 'Hand down'
                : 'Two feet';
        renderer.float(`${word}  ${m1(land.dist)} m`, st.x, st.y, clean ? GOLD : SNOW);
        const far = (land.dist - spec.k) / (spec.hs - spec.k);
        crowd = Math.max(crowd, Math.min(1, 0.35 + Math.max(0, far) * 0.7));
        if (far > 0.6 && clean) renderer.pulse(GOLD);
      }
    }
  }
  st.events.length = 0;
}

function finishJump(): void {
  const spec = hill.spec;
  const result = jumpResult(st);
  const score = scoreJump(spec, result, cup ? cup.rng : practiceRng);
  const rec: JumpRecord = { result, score };
  lastRecord = rec;
  const hs = hillSave(save, spec.id);
  // A best or a record has to be stood, without a hand in the snow, and has to be worth points.
  const stood = stoodUp(result) && score.total > 0;
  const oldRecord = Math.max(spec.record, hs.record);
  const isPb = stood && result.dist > hs.pb;
  const isRecord = stood && result.dist > oldRecord;
  const beyond = !stoodUp(result) && result.dist > oldRecord;
  const firstEver = save.jumps === 0;
  save.jumps++;
  if (isPb) hs.pb = result.dist;
  if (isRecord) {
    hs.record = result.dist;
    hs.recordBy = 'You';
  }
  if (score.total > hs.pbPts) hs.pbPts = score.total;
  let rankLine = '';
  if (cup) {
    const me = cup.entries[PLAYER];
    if (me) me.jumps[round] = rec;
    if (round === 0) {
      const rows = standing(cup, () => 1);
      const mine = rows.find((r) => r.entry.id === PLAYER);
      const turn = order2(cup).indexOf(PLAYER) + 1;
      rankLine = `${ordinal(mine?.rank ?? 0)} of ${rows.length} after round 1. Round 2 runs worst first: you jump ${ordinal(turn)}`;
    } else {
      const order = order2(cup);
      const before = new Set(order.slice(0, order.indexOf(PLAYER) + 1));
      const rows = standing(cup, (id) => (before.has(id) ? 2 : 0));
      const mine = rows.find((r) => r.entry.id === PLAYER);
      const left = order.length - before.size;
      rankLine = left > 0 ? `${ordinal(mine?.rank ?? 0)} for now, ${left} still to jump` : `${ordinal(mine?.rank ?? 0)} of ${rows.length}, final`;
    }
  }
  storeSave(save);
  screen = 'result';
  showResult(rec, { isPb, isRecord, beyond, rankLine, firstEver, guided: guide });
  if (isRecord) later(1500, () => sound.sting());
}

interface CoachRow {
  label: string;
  value: string;
  hint: string;
  ok: boolean;
}

function coach(r: JumpResult, firstEver: boolean, guided: boolean): CoachRow[] {
  const t = takeoffWords({ jumped: r.jumped, offset: r.takeoffOffset, q: r.q, earlyBy: r.earlyBy });
  const rows: CoachRow[] = [];
  const again = touch ? 'Tap' : 'Press';
  let hint = '';
  if (!r.jumped && r.earlyBy > 0) hint = `Wait for the white ring to close on the gold one at the end of the table, then ${again.toLowerCase()} once.`;
  else if (!r.jumped) hint = `${again} once more as the jumper reaches the gold end of the table.`;
  else if (r.q < 0.88) hint = r.takeoffOffset >= 0 ? 'Wait until the white ring closes on the gold one.' : 'Go a touch sooner: the push has to land on the edge.';
  rows.push({ label: 'Takeoff', value: `${t.title}, ${t.detail}`, hint, ok: r.q >= 0.88 });
  const share = Math.round(r.bandShare * 100);
  if (r.flightTime < 1.6) {
    rows.push({ label: 'Flight', value: 'Too short to judge', hint: '', ok: false });
  } else if (firstEver) {
    rows.push({
      label: 'Flight',
      value: 'Flown for you',
      hint: 'From now on the lean is yours: hold to lean forward, let go to ease back, and keep the needle in the gold band. The next two jumps have stops just outside the band.',
      ok: false,
    });
  } else {
    const ok = share >= 75;
    const over = r.overShare > 0.5 * (1 - r.bandShare);
    rows.push({
      label: 'Flight',
      value: `${share}% in the gold band`,
      hint:
        (ok ? '' : over ? 'The skis rose above the band and braked you: hold longer.' : 'You dived under the band and lost lift: let go sooner.') +
        (guided && !ok ? ' The stops kept you close this time; from the fourth jump they are gone.' : ''),
      ok,
    });
  }
  let value: string;
  let lh = '';
  let ok = false;
  if (r.kind === 'telemark') {
    ok = r.landDed < 0.6;
    value = ok ? 'Clean telemark' : 'Telemark, set early';
    lh = ok ? '' : 'Land later, as the rings meet, for full marks.';
  } else if (r.kind === 'shaky') {
    value = 'Late, shaky telemark';
    lh = 'A touch sooner: the press came on the snow.';
  } else if (r.kind === 'twofoot') {
    value = 'Two feet, no telemark';
    ok = r.vn > hill.spec.vnTele;
    lh = ok ? 'The right call this far down the hill.' : 'Safe, but every judge takes 2 to 3 points. Land as the rings meet.';
  } else if (r.kind === 'hand') {
    value = 'Hand in the snow';
    lh = 'Past the hill size the slope flattens: land early, on two feet.';
  } else {
    value = 'Fall';
    if (r.tau >= 0) {
      lh = 'Too far down the hill for anyone to stand. Fly a little shorter.';
    } else if (r.held) {
      value = 'Fall, still holding';
      lh = `You held the lean down into the snow. Let go when the rings appear, then ${again.toLowerCase()} once as they meet.`;
    } else if (r.lateBy >= 0 && r.lateBy < 1) {
      value = `Fall, ${Math.max(1, Math.round(r.lateBy * 1000))} ms too late`;
      lh = `Your ${touch ? 'tap' : 'press'} came after touchdown. Go as the rings meet, just above the snow.`;
    } else if (r.graceTap) {
      value = 'Fall, no landing';
      lh = `Your last ${touch ? 'tap' : 'press'} came as the rings appeared and still counted as lean. ${again} once more as they meet.`;
    } else {
      value = 'Fall, no landing';
      lh = `You did not ${again.toLowerCase()} to land. ${again} once more as the rings meet above the snow.`;
    }
  }
  rows.push({ label: 'Landing', value, hint: lh, ok });
  return rows;
}

function refreshCue(): void {
  const body = card.querySelector<HTMLElement>('.body');
  card.classList.toggle('more', body !== null && body.scrollHeight - body.scrollTop - body.clientHeight > 6);
}

/** The whole score of one jump in words, for the final table: every number that went into the points. */
function sheet(label: string, j: JumpRecord): string {
  const { score: s, result: r } = j;
  const t = takeoffWords({ jumped: r.jumped, offset: r.takeoffOffset, q: r.q, earlyBy: r.earlyBy });
  const kept = s.judges.map((m, i) => (i === s.dropHi || i === s.dropLo ? `<s>${m1(m)}</s>` : m1(m))).join(' ');
  const land = { telemark: 'telemark', shaky: 'shaky telemark', twofoot: 'two feet', hand: 'hand down', fall: 'fall' }[r.kind];
  const wind = Math.abs(s.windAvg) < 0.005 ? 'calm' : `${m2(Math.abs(s.windAvg))} m/s ${s.windAvg > 0 ? 'head' : 'tail'}`;
  return `<p><b>${label}: ${m1(s.dist)} m, ${m1(s.total)} pts.</b> Distance ${num(s.distPts)}, judges ${kept} = ${m1(s.stylePts)}, wind ${wind} ${signed(s.windPts)}, gate ${signed(s.gatePts)}. ${t.title}, ${t.detail}; ${Math.round(r.bandShare * 100)}% in the band; ${land}.</p>`;
}

function showResult(
  rec: JumpRecord,
  x: { isPb: boolean; isRecord: boolean; beyond: boolean; rankLine: string; firstEver: boolean; guided: boolean },
): void {
  const { score, result } = rec;
  const spec = hill.spec;
  const judges = score.judges
    .map((m, i) => {
      const dropped = i === score.dropHi || i === score.dropLo;
      return `<li class="${dropped ? 'dropped' : ''}" style="--i:${i}">${m1(m)}</li>`;
    })
    .join('');
  const factor = score.windAvg > 0 ? spec.windHead : spec.windTail;
  const windWord = Math.abs(score.windAvg) < 0.005 ? 'calm' : `${m2(Math.abs(score.windAvg))} m/s ${score.windAvg > 0 ? 'head' : 'tail'}`;
  const rows = coach(result, x.firstEver, x.guided)
    .map((r) => `<div class="row ${r.ok ? 'ok' : 'fix'}"><dt>${r.label}</dt><dd><b>${r.value}</b>${r.hint ? `<span>${r.hint}</span>` : ''}</dd></div>`)
    .join('');
  const tag = x.isRecord
    ? '<em class="tag record">New hill record</em>'
    : x.isPb
      ? '<em class="tag">Personal best</em>'
      : x.beyond
        ? '<em class="tag miss">Past the record, not stood</em>'
        : '';
  const floored = score.distPts + score.stylePts + score.windPts + score.gatePts < 0;
  let nextLabel = 'Jump again';
  let next: () => void = startJump;
  if (cup && round === 0) {
    nextLabel = 'Round 2';
    next = () => {
      round = 1;
      startJump();
    };
  } else if (cup) {
    nextLabel = 'Final standings';
    next = showFinal;
  }
  card.className = 'result';
  card.innerHTML = `
    <div class="head">
      <p class="dist"><b>${m1(score.dist)}</b> m ${tag}</p>
      <p class="rank">${x.rankLine || `${spec.name}, practice`}</p>
    </div>
    <div class="body">
      <ol class="judges" aria-label="Judges' marks, highest and lowest dropped">${judges}</ol>
      <dl class="sum">
        <div><dt>Distance</dt><dd>${num(score.distPts)}</dd></div>
        <div><dt>Style</dt><dd>${m1(score.stylePts)}</dd></div>
        <div title="${m2(Math.abs(score.windAvg))} m/s times ${m1(factor)} points"><dt>Wind <i>${windWord}</i></dt><dd>${signed(score.windPts)}</dd></div>
        <div><dt>Gate <i>${gateNumber(result.gateOffset)}</i></dt><dd>${signed(score.gatePts)}</dd></div>
        <div class="total"><dt>Points${floored ? ' <i>never below 0</i>' : ''}</dt><dd>${m1(score.total)}</dd></div>
      </dl>
      <dl class="coach">${rows}</dl>
      <p class="shareline"></p>
      <div class="cue" aria-hidden="true"></div>
    </div>
    <div class="actions">
      <button type="button" class="primary" data-act="next">${nextLabel}<kbd>space</kbd></button>
      ${cup ? '<button type="button" class="quiet" data-act="restart">Restart cup<kbd>R</kbd></button>' : '<button type="button" data-act="share">Copy result</button>'}
    </div>
  `;
  card.hidden = false;
  refreshCue();
  cardAt = performance.now();
  primary = next;
  score.judges.forEach((_, i) => later(350 + i * 170, () => sound.blip(i)));
  later(350 + 5 * 170 + 150, () => sound.total());
}

function shareText(): string {
  const spec = hill.spec;
  const url = location.href.split('#')[0] ?? '';
  if (cup) {
    const me = cup.entries[PLAYER];
    const rows = standing(cup, () => 2);
    const mine = rows.find((r) => r.entry.id === PLAYER);
    const d = (me?.jumps ?? [])
      .map((j) => (j ? `${m1(j.score.dist)} m` : ''))
      .filter(Boolean)
      .join(' + ');
    return `Halny, ${spec.name} HS${spec.hs}: ${d}, ${m1(mine?.total ?? 0)} pts, ${ordinal(mine?.rank ?? 0)} of ${rows.length}. Can you beat that? ${url}`;
  }
  const j = lastRecord;
  return `Halny, ${spec.name} HS${spec.hs}: ${m1(j?.score.dist ?? 0)} m, ${m1(j?.score.total ?? 0)} pts. Can you beat that? ${url}`;
}

async function copyShare(btn: HTMLButtonElement): Promise<void> {
  const value = shareText();
  // Show the line first: if the clipboard is blocked, it can still be selected and copied by hand.
  const out = card.querySelector<HTMLElement>('.shareline');
  if (out) out.textContent = value;
  let ok = false;
  try {
    await navigator.clipboard.writeText(value);
    ok = true;
  } catch {
    // Clipboard API blocked (insecure origin or no permission): fall back to a selection copy.
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
  }
  btn.textContent = ok ? 'Copied' : 'Copy failed: select the line above';
}

function showFinal(): void {
  const c = cup;
  if (!c) return;
  clearTimers();
  screen = 'final';
  openRow = null;
  const order = order2(c);
  const mineAt = order.indexOf(PLAYER);
  const jumped = new Set(order.slice(0, mineAt + 1));
  const waiting = order.slice(mineAt + 1);
  const spec = hill.spec;
  const hs = hillSave(save, spec.id);
  const idx = HILL_SPECS.findIndex((s) => s.id === spec.id);
  const nextHill = HILL_SPECS[(idx + 1) % HILL_SPECS.length] ?? spec;

  const draw = (justIn: number | null): void => {
    const rows = standing(c, (id) => (jumped.has(id) ? 2 : 1));
    const left = waiting.filter((id) => !jumped.has(id)).length;
    const finished = left === 0;
    const done = standing(c, (id) => (jumped.has(id) ? 2 : 0));
    const mine = done.find((r) => r.entry.id === PLAYER);
    const rank = mine?.rank ?? 0;
    const fell = (j: JumpRecord): string => (j.result.kind === 'fall' ? '<abbr title="fall">f</abbr>' : '');
    const body = rows
      .map((r) => {
        const e = r.entry;
        const isIn = jumped.has(e.id);
        const j1 = e.jumps[0];
        const j2 = e.jumps[1];
        const open = openRow === e.id;
        const cls = [e.id === PLAYER ? 'me' : '', isIn ? '' : 'wait', e.id === justIn ? 'in' : '', open ? 'open' : ''].filter(Boolean).join(' ');
        const place = done.find((d) => d.entry.id === e.id)?.rank;
        const row = `<tr class="${cls}" data-id="${e.id}" tabindex="0" aria-expanded="${open}"><td>${place ?? ''}</td><th scope="row">${e.name} <i>${e.nat}</i></th><td>${j1 ? m1(j1.score.dist) + fell(j1) : ''}</td><td>${isIn && j2 ? m1(j2.score.dist) + fell(j2) : '&hellip;'}</td><td>${m1(r.total)}</td></tr>`;
        if (!open) return row;
        return `${row}<tr class="sheet"><td colspan="5">${j1 ? sheet('Round 1', j1) : ''}${isIn && j2 ? sheet('Round 2', j2) : ''}</td></tr>`;
      })
      .join('');
    text(roundLine, finished ? `Final: ${ordinal(rank)} of ${done.length}` : `Round 2 of 2: ${left} still to jump`);
    const headline = finished
      ? rank === 1
        ? 'You win the cup'
        : rank <= 3
          ? `On the podium: ${ordinal(rank)} of ${done.length}`
          : `${ordinal(rank)} of ${done.length}`
      : `${ordinal(rank)} for now, ${left} to jump`;
    card.className = 'final';
    card.innerHTML = `
      <div class="head">
        <p class="place">${headline}</p>
        <p class="rank">${spec.name}, ${m1(mine?.total ?? 0)} points${finished && hs.cupBest > 0 ? `. Your best cup here: ${m1(hs.cupBest)}` : ''}</p>
      </div>
      <div class="body"><table>
        <thead><tr><th scope="col"></th><th scope="col">Jumper</th><th scope="col">1st m</th><th scope="col">2nd m</th><th scope="col">Points</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
      <p class="hint">${touch ? 'Tap' : 'Click'} a jumper for the full score sheet of both jumps.</p>
      <p class="shareline"></p>
      <div class="cue" aria-hidden="true"></div></div>
      <div class="actions">
        ${
          finished
            ? `<button type="button" class="primary" data-act="next">Next: ${nextHill.name}<kbd>space</kbd></button>
               <button type="button" data-act="restart">Again here<kbd>R</kbd></button>
               <button type="button" data-act="share">Copy result</button>`
            : '<button type="button" class="primary" data-act="next">Skip<kbd>space</kbd></button>'
        }
      </div>
    `;
    card.hidden = false;
    const row = card.querySelector(openRow !== null ? 'tr.sheet' : justIn === null ? 'tr.me' : 'tr.in');
    if (row) row.scrollIntoView({ block: 'center' });
    refreshCue();
  };
  redraw = () => draw(null);

  const finish = (justIn: number | null = null): void => {
    clearTimers();
    waiting.forEach((id) => jumped.add(id));
    fieldRecords(c, () => 2);
    const rows = standing(c, () => 2);
    const mine = rows.find((r) => r.entry.id === PLAYER);
    if (mine) {
      if (mine.rank === 1) {
        sound.sting();
        crowd = 1;
      } else if (mine.rank <= 3) {
        crowd = 0.8;
      }
      draw(justIn);
      if (mine.total > hs.cupBest) hs.cupBest = mine.total;
      if (hs.bestRank === 0 || mine.rank < hs.bestRank) hs.bestRank = mine.rank;
      storeSave(save);
    }
    primary = () => newCup(nextHill.id);
    cardAt = performance.now();
  };

  if (waiting.length === 0) {
    finish();
    return;
  }
  draw(null);
  primary = () => finish();
  cardAt = performance.now();
  waiting.forEach((id, i) => {
    later(700 + i * 800, () => {
      sound.blip(i % 5);
      if (i === waiting.length - 1) {
        finish(id);
      } else {
        jumped.add(id);
        draw(id);
      }
    });
  });
}

let redraw: (() => void) | null = null;

function toggleRow(tr: HTMLElement): void {
  const id = Number(tr.dataset.id);
  openRow = openRow === id ? null : id;
  if (redraw) redraw();
}

card.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement;
  const tr = target.closest<HTMLElement>('tr[data-id]');
  if (tr && screen === 'final') {
    sound.click();
    toggleRow(tr);
    return;
  }
  const btn = target.closest('button');
  if (!btn) return;
  sound.unlock();
  const a = btn.dataset.act;
  if (a === 'share') {
    void copyShare(btn);
    return;
  }
  sound.click();
  if (a === 'restart') {
    // Throwing a cup away mid way takes two taps: the button sits next to the one that goes on.
    if (screen === 'result' && btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = 'Restart? Tap again';
      later(3000, () => {
        btn.dataset.armed = '';
        btn.innerHTML = 'Restart cup<kbd>R</kbd>';
      });
      return;
    }
    restart();
  } else if (primary) primary();
});
// The body of a card scrolls on short screens: keep the "more below" cue honest.
card.addEventListener('scroll', refreshCue, true);

// ---------- Input ----------

/**
 * The time an input happened. The event's own stamp is taken when the browser receives the input, so it does
 * not move when a slow frame delays the handler. A stamp that is missing, in the future or stale (a synthetic
 * event, an old browser with another clock) is replaced by the time of the handler.
 */
function stamp(ev: Event): number {
  const now = performance.now();
  const t = ev.timeStamp;
  return t > 0 && t <= now && now - t < 500 ? t : now;
}

function down(src: string, ev: Event): void {
  if (paused) {
    resume();
    return;
  }
  if (screen !== 'jump' || held.has(src)) return;
  held.add(src);
  queue.push({ t: stamp(ev), down: true });
}
/** The lean ends when the last thing holding the button lets go, not the first. */
function up(src: string, ev: Event): void {
  if (held.delete(src) && held.size === 0) queue.push({ t: stamp(ev), down: false });
}
function releaseAll(): void {
  if (held.size === 0) return;
  held.clear();
  queue.push({ t: performance.now(), down: false });
}

function canPause(): boolean {
  return screen === 'jump' && (st.phase === 'inrun' || st.phase === 'flight');
}
function pause(): void {
  if (paused || !canPause()) return;
  paused = true;
  held.clear();
  hold = false;
  queue.length = 0;
}
function resume(): void {
  paused = false;
  acc = 0;
  last = performance.now();
}

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  touch = ev.pointerType === 'touch' || ev.pointerType === 'pen';
  ev.preventDefault();
  try {
    canvas.setPointerCapture(ev.pointerId);
  } catch {
    // The pointer is already gone: nothing to capture.
  }
  // A browser lets sound start on a mouse button going down, but for a finger only when it lifts.
  if (ev.pointerType === 'mouse') sound.unlock();
  down(`p${ev.pointerId}`, ev);
});
canvas.addEventListener('pointerup', (ev) => {
  sound.unlock();
  up(`p${ev.pointerId}`, ev);
});
canvas.addEventListener('pointercancel', (ev) => up(`p${ev.pointerId}`, ev));
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

window.addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const target = ev.target as HTMLElement | null;
  const onButton = target !== null && target.tagName === 'BUTTON';
  if (ev.code === 'Space' || ev.code === 'Enter') {
    if (target !== null && target.tagName === 'TR' && screen === 'final') {
      ev.preventDefault();
      if (!ev.repeat) toggleRow(target);
      return;
    }
    // Enter on a focused button is that button's own click.
    if (ev.code === 'Enter' && onButton) return;
    ev.preventDefault();
    if (ev.repeat) return;
    touch = false;
    sound.unlock();
    if (screen === 'jump') {
      if (ev.code === 'Space') down('key', ev);
      else if (paused) resume();
    } else if (primary && performance.now() - cardAt > 450) {
      sound.click();
      primary();
    }
  } else if (ev.code === 'KeyR') {
    sound.unlock();
    restart();
  } else if (ev.code === 'KeyM') {
    toggleMute();
  } else if (ev.code === 'KeyP' || ev.code === 'Escape') {
    if (paused) resume();
    else pause();
  }
});
window.addEventListener('keyup', (ev) => {
  if (ev.code === 'Space') {
    ev.preventDefault();
    up('key', ev);
  }
});
// Leaving the tab or the window in the middle of a jump stops the clock until the next press.
window.addEventListener('blur', () => {
  releaseAll();
  pause();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseAll();
    pause();
  }
});
window.addEventListener('resize', () => {
  renderer.resize();
  refreshCue();
});

// ---------- Frame ----------

const hudParts = [el('plate'), windBox, chase, el('readout'), promptEl];

function updateHud(): void {
  const spec = hill.spec;
  const again = touch ? 'Tap' : 'Press';
  if (st.landing) {
    // After touchdown the plate shows what is scored: the average over the flight, as on the result card.
    const w = round2(st.windN > 0 ? st.windSum / st.windN : 0);
    const calm = Math.abs(w) < 0.005;
    text(windVal, m2(Math.abs(w)));
    text(windDir, calm ? 'calm' : w > 0 ? 'headwind' : 'tailwind');
    const cls = calm ? '' : w > 0 ? 'head' : 'tail';
    if (windBox.className !== cls) windBox.className = cls;
    text(windComp, calm ? 'flight average: no points' : `flight average: ${signed(windPoints(spec, w))} pts`);
  } else {
    const w = st.wind;
    const calm = Math.abs(w) < 0.05;
    text(windVal, m1(Math.abs(w)));
    text(windDir, calm ? 'calm' : w > 0 ? 'headwind' : 'tailwind');
    const cls = calm ? '' : w > 0 ? 'head' : 'tail';
    if (windBox.className !== cls) windBox.className = cls;
    const pts = Math.abs(windPoints(spec, w));
    text(windComp, calm ? 'no compensation' : w > 0 ? `carries you: costs about ${m1(pts)} pts` : `presses you down: pays about ${m1(pts)} pts`);
  }

  let p = '';
  let b = '';
  let u = '';
  let s = '';
  if (st.phase === 'gate') {
    p = `${act()} to push off`;
  } else if (st.phase === 'inrun') {
    b = (st.v * 3.6).toFixed(0);
    u = 'km/h';
    if (!st.takeoffPressed) p = `${again} again at the gold edge, as the rings meet`;
  } else if (st.phase === 'flight') {
    b = m1(Math.floor(sAtX(hill, st.x) * 2) / 2);
    u = 'm';
    s = `${(Math.hypot(st.vx, st.vy) * 3.6).toFixed(0)} km/h, ${m1(Math.max(0, st.height))} m up`;
    if (st.zone) {
      if (st.prepT < 0) p = hold ? `Let go, then ${again.toLowerCase()} as the rings meet` : `${again} as the rings meet to land`;
    } else if (st.tFlight > 0.5 && st.tau <= CUE_TIME) {
      p = assist ? `Landing next: ${again.toLowerCase()} as the rings meet` : `Landing next: let go, then ${again.toLowerCase()} as the rings meet`;
    } else if (assist) {
      if (st.tFlight > 0.5) p = 'First jump: the lean flies itself. Get ready to land';
    } else if (save.jumps < 4 && st.tFlight > 0.3) {
      p = 'Hold to lean forward, let go to ease back: keep the needle in the gold band';
    }
  } else if (st.landing) {
    b = m1(st.landing.dist);
    u = 'm';
  }
  if (paused) p = `Paused. ${act()} to go on`;
  const playing = screen === 'jump';
  text(promptEl, playing ? p : '');
  text(big, playing ? b : '');
  text(unit, playing ? u : '');
  text(small, playing ? s : '');
  // The chase line is for the gate and the inrun. In the air it would sit on the jumper and the flags, and
  // after the landing it is out of date.
  text(chase, playing && (st.phase === 'gate' || st.phase === 'inrun') ? chaseText : '');
  const tag = `${screen}-${st.phase}`;
  if (app.dataset.state !== tag) app.dataset.state = tag;
  const boxes: Box[] = [];
  for (const part of hudParts) {
    const r = part.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) boxes.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  renderer.setHud(boxes);
}

function frame(now: number): void {
  const dtFrame = paused ? 0 : Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  acc += dtFrame;
  while (acc >= DT) {
    // Inputs carry the time stamp of their event, so a press lands in the physics step it happened in, not
    // at the next frame and not when a busy main thread got round to the handler. A frame longer than 0.1 s
    // is cut to 0.1 s, so there the link to the clock is lost.
    const stepEnd = now - (acc - DT) * 1000;
    let pressed = false;
    while (queue.length > 0 && (queue[0]?.t ?? Infinity) <= stepEnd) {
      const ev = queue.shift();
      if (!ev) break;
      if (ev.down) {
        pressed = true;
        hold = true;
      } else {
        hold = false;
      }
    }
    if (st.phase !== 'done') {
      step(st, { press: pressed, hold });
      handleEvents();
    }
    acc -= DT;
  }
  const spec = hill.spec;
  if (st.phase === 'flight') {
    if (!passedK && sAtX(hill, st.x) > spec.k) {
      passedK = true;
      crowd = Math.max(crowd, 0.6);
    }
    if (passedK) crowd = Math.min(1, crowd + dtFrame * 0.25);
  } else if (st.phase === 'outrun' && st.landing) {
    const fell = st.landing.kind === 'fall';
    if (st.outV > 3 && Math.random() < 0.6) renderer.spray(st.x, st.y, st.vx * 0.4, 1, fell ? 5 : 2, fell ? 4 : 2);
  } else if (st.phase === 'inrun' && st.v > 6 && Math.random() < 0.25) {
    renderer.spray(st.x, st.y, st.vx * 0.15, 0.3, 1, 0.7);
  }
  crowd += (0.12 - crowd) * (1 - Math.exp(-dtFrame * (screen === 'jump' ? 0.5 : 0.22)));
  if (screen === 'jump' && ((st.phase === 'outrun' && st.tOut > 1.5) || st.phase === 'done')) finishJump();

  const airSpeed = st.phase === 'flight' ? Math.hypot(st.vx, st.vy) : st.phase === 'inrun' ? st.v : st.phase === 'outrun' ? st.outV * 0.6 : 0;
  sound.update(paused ? 0 : airSpeed + Math.abs(st.wind) * 2, !paused && (st.phase === 'inrun' || st.phase === 'outrun'), crowd);
  updateHud();
  const land = st.landing;
  renderer.draw(
    {
      hill,
      st,
      marks,
      crowd,
      happy: land !== null && land.kind !== 'fall' && land.kind !== 'hand' && land.dist >= spec.k * 0.97,
      judging: screen !== 'jump',
      assist,
      novice: !assist && save.jumps < 4,
    },
    dtFrame,
  );
  requestAnimationFrame(frame);
}

// A tiny read only hook for automated play tests (Playwright). It exposes numbers that are already on
// screen plus the two timers a bot needs to time its presses. It cannot change the game.
declare global {
  interface Window {
    __game?: { snapshot(): Record<string, unknown> };
  }
}
window.__game = {
  snapshot: () => ({
    screen,
    mode,
    hill: hill.spec.id,
    round,
    phase: st.phase,
    toEdge: st.phase === 'inrun' ? st.u / Math.max(st.v, 1) : null,
    tau: st.tau,
    zone: st.zone,
    aoa: st.aoa,
    aoaMid: hill.spec.aoaMid,
    assist,
    guide,
    paused,
    hold,
    dist: st.landing ? st.landing.dist : sAtX(hill, Math.max(0, st.x)),
    kind: st.landing ? st.landing.kind : null,
    points: lastRecord ? lastRecord.score.total : null,
    jumps: save.jumps,
  }),
};

newCup('normal');
// Use the real font on the canvas once it is in, but never wait for it to start.
void document.fonts.load('700 16px "Barlow Condensed"');
requestAnimationFrame((t) => {
  last = t;
  frame(t);
});
