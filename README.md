# Halny

A one button ski jumping game for the browser, made for day 17 ("Sport simulation") of
[Advent of AI Slop](https://advent-of-slop.quesma.com). Halny is the warm fall wind of the Tatra mountains.

It is an original game inspired by the ski jumping games that filled Polish school computer rooms in the early
2000s. It is not a port of any of them: the name, the look, the three hills and the eleven rivals are invented, and
no real athlete or venue appears in it.

## How to play

One button does everything: space, the left mouse button, or a tap anywhere.

1. Press to leave the bar.
2. Press again at the gold end of the table, when the white ring closes on the gold one. Early or late costs metres.
3. In the air, hold to lean forward and let go to ease back. Keep the needle in the gold band: too steep brakes
   you, too flat loses lift.
4. Close to the snow the rings come back: a dashed ring 1.6 s before touchdown says let go, and 1 s before it the
   lean locks and the white ring starts to close. Press as they meet for a telemark; earlier is a safe landing on
   two feet; not at all, or with the button still held down from the lean, is a fall.

The first jump flies the lean for you, and the next two have stops just outside the band. `R` restarts, `M` mutes,
`P` or `Esc` pauses (so does leaving the tab), the buttons at the gate pick the hill (HS100, HS138, HS240) and the
mode: a two round cup against eleven rivals, or practice with instant retry. In the final table a click on a jumper
opens his score sheet. Personal bests, hill records (yours or a rival's) and the sound setting are kept in
`localStorage`.

## What is simulated

- Hill profiles are built from K, hill size, inrun and table angles, table height, slope at K and the height to
  length ratio, in the outline of the FIS construction norm. Distance is arc length along the landing slope.
- Inrun: gravity, track friction and drag in the tuck, from a gate the jury sets for the wind.
- Takeoff: a push of up to 2.9 m/s perpendicular to the table, scaled by timing.
- Flight: gravity plus lift and drag from the angle of attack, against the moving air, in 1/240 s steps. A press
  is filed under the time stamp of its event, so it lands in the step it happened in even when a slow frame delays
  the handler (checked with an 80 ms blocked main thread: the reported takeoff error followed the event stamp, not
  the 64 ms later handler). What a low frame rate still costs: the picture you react to is older, and a frame
  longer than 0.1 s is cut to 0.1 s, so there the timing is off. The gold band is centred on the angle that carries
  furthest on each hill: 32, 31 and 29 degrees.
- Landing: impact speed into the slope decides what can be stood. Past the hill size the slope flattens and only a
  two footed landing holds, then nothing does.
- Scoring: 60 points at K (120 on the flying hill), 2.0 / 1.8 / 1.2 points a metre, five judges with the highest
  and lowest dropped, wind and gate compensation. The wind is the average over the flight, rounded to 0.01 m/s
  before the factor, so the card can be checked by hand. Round two runs in reverse order of round one.
- Rivals fly the same simulation with human sized timing and steering errors, and now and then miss a landing.
- A personal best or a hill record has to be stood without a hand in the snow.

`node scripts/tune.ts` prints the tuning table: distances by skill level on each hill, wind and gate sensitivity,
the rivals' spread, and where a human of each level finishes in 300 simulated cups.

## Where it departs from the sources

- Drag is scaled to 0.9 of the wind tunnel polynomial. With the unscaled numbers the flying hill needed 113 km/h
  to reach its hill size; with 0.9 the three hills work at 86, 94 and 108 km/h, close to real speeds.
- Wind and gate factors are calibrated against this simulation, so that compensation is fair in the game, and
  are not the FIS values. Per m/s of head / tail wind: 6.6 / 8.1 points on the normal hill, 7.9 / 10.2 on the large
  one, 7.6 / 10.1 on the flying hill. FIS result sheets are reported to show larger factors, most of all on flying hills (not rechecked here).
- The gate changes only between cups, never during one, so gate points are the same for the whole field.
- The landing arc radii, the transition radii and the impact limits are my own choices; the norm's exact formulas
  were not available to me.
- The lean is one button, not a body model, and the gauge exaggerates the angle 2.6 times so it can be read.
- Judges also take up to 1.5 points for a jump far short of K, which the rules do not say but judges do.
- The aerodynamic polynomial coefficients were recalled, not checked against the paper (it is paywalled).

## Sources

No external data, pictures or sounds are loaded at run time. All sound is synthesized with WebAudio.

- Font: [Barlow Condensed](https://github.com/jpt/barlow) by Jeremy Tribby, SIL Open Font License, bundled through
  [Fontsource](https://fontsource.org/fonts/barlow-condensed).
- Hill geometry: [FIS ski jumping hill construction norm 2018](https://assets.fis-ski.com/f/252177/5ba64e29f2/construction-norm-2018-2.pdf);
  proportions of real normal, large and flying hills from the
  [Ski Jumping Hill Archive](http://www.skisprungschanzen.com/EN/Ski+Jumps/SLO-Slovenia/Planica/0476-Nordic+Center/).
- Lift and drag against angle of attack: polynomials attributed to Müller, Platzer and Schmölzer (J. Biomech.
  1996; see also [Nature 375, 1995](https://www.nature.com/articles/375455a0.pdf)), recalled and not rechecked.
  Takeoff push and flight position: [this conference paper](https://ojs.ub.uni-konstanz.de/cpa/article/view/2940/2787).
- Speeds, flight times and heights: Wikipedia on [ski jumping hills](https://en.wikipedia.org/wiki/Ski_jumping_hill)
  and [ski flying](https://en.wikipedia.org/wiki/Ski_flying).
- Scoring: [FIS judging guidelines 2024](https://assets.fis-ski.com/f/252177/x/727b866905/judgingguidelines-2024-09-26.pdf)
  and Wikipedia on [ski jumping](https://en.wikipedia.org/wiki/Ski_jumping); competition format from
  [NBC Olympics](https://www.nbcolympics.com/news/ski-jumping-101-competition-format).

## How it was made

- Model: Claude Fable 5.2 (`claude-fable-5-2`).
- Agent: Claude Code in T3 Code with a multi-agent workflow: research, build, held-out reviewers.
- Tokens: not recorded.

## Commands

```sh
pnpm install
pnpm dev             # http://localhost:5173/
pnpm build           # typecheck and build to dist/
node scripts/tune.ts # headless tuning table for the physics and the rivals
```

Details for agents: [AGENTS.md](AGENTS.md).
