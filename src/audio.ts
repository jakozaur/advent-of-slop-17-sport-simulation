// All sound is synthesized with WebAudio: filtered noise for wind, skis and crowd, a few oscillators for
// bells and stings. Nothing plays before the first user gesture.
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private wind: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private track: GainNode | null = null;
  private crowd: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private nextBell = 0;
  muted = false;

  /** Call from a user gesture. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.8;
      master.connect(ctx.destination);
      this.master = master;
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;
      const loop = (): AudioBufferSourceNode => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.start(0, Math.random() * 1.5);
        return src;
      };
      const wf = ctx.createBiquadFilter();
      wf.type = 'bandpass';
      wf.frequency.value = 300;
      wf.Q.value = 0.7;
      const wg = ctx.createGain();
      wg.gain.value = 0;
      loop().connect(wf).connect(wg).connect(master);
      this.wind = { gain: wg, filter: wf };
      const tf = ctx.createBiquadFilter();
      tf.type = 'highpass';
      tf.frequency.value = 3500;
      const tg = ctx.createGain();
      tg.gain.value = 0;
      loop().connect(tf).connect(tg).connect(master);
      this.track = tg;
      const cf = ctx.createBiquadFilter();
      cf.type = 'bandpass';
      cf.frequency.value = 850;
      cf.Q.value = 0.5;
      const cf2 = ctx.createBiquadFilter();
      cf2.type = 'lowpass';
      cf2.frequency.value = 2400;
      const cg = ctx.createGain();
      cg.gain.value = 0;
      loop().connect(cf).connect(cf2).connect(cg).connect(master);
      this.crowd = cg;
    } catch {
      this.ctx = null;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.02);
  }

  /** Per frame: air speed in m/s, whether the skis are in the track, crowd level 0 to 1. */
  update(airSpeed: number, onTrack: boolean, crowd: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.wind || !this.track || !this.crowd) return;
    const t = ctx.currentTime;
    const k = Math.min(1, airSpeed / 34);
    this.wind.gain.gain.setTargetAtTime(0.03 + k * k * 0.5, t, 0.08);
    this.wind.filter.frequency.setTargetAtTime(220 + k * 1300, t, 0.08);
    this.track.gain.setTargetAtTime(onTrack ? k * 0.1 : 0, t, 0.04);
    const wobble = 0.8 + 0.2 * Math.sin(t * 2.1) * Math.sin(t * 0.7);
    this.crowd.gain.setTargetAtTime((0.035 + crowd * 0.42) * wobble, t, 0.12);
    if (crowd > 0.3 && t > this.nextBell) {
      this.nextBell = t + 0.12 + Math.random() * (0.9 - crowd * 0.6);
      this.bell(0.05 + crowd * 0.08);
    }
  }

  private env(freq: number, type: OscillatorType, dur: number, vol: number, slideTo = freq, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo !== freq) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private burst(dur: number, vol: number, freq: number, q = 0.8, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  private bell(vol: number): void {
    const f = 620 + Math.random() * 260;
    this.env(f, 'square', 0.16, vol * 0.5);
    this.env(f * 1.48, 'square', 0.12, vol * 0.35);
  }

  click(): void {
    this.env(520, 'triangle', 0.07, 0.12, 700);
  }
  start(): void {
    this.burst(0.25, 0.2, 1800, 1);
    this.env(180, 'sine', 0.2, 0.2, 90);
  }
  takeoff(q: number): void {
    this.burst(0.3, 0.18 + q * 0.2, 900 + q * 900, 0.9);
    this.env(140 + q * 120, 'triangle', 0.22, 0.2 + q * 0.15, 320 + q * 380);
  }
  tick(): void {
    this.env(880, 'sine', 0.05, 0.08);
  }
  land(clean: boolean): void {
    this.env(120, 'sine', 0.3, 0.55, 42);
    this.burst(0.5, 0.3, clean ? 2200 : 1200, 0.6);
  }
  crash(): void {
    this.env(150, 'sawtooth', 0.5, 0.35, 38);
    this.burst(0.9, 0.5, 700, 0.5);
    this.burst(0.25, 0.4, 2600, 1.2, 0.18);
    this.burst(0.3, 0.35, 1500, 1.2, 0.42);
  }
  blip(i: number): void {
    this.env(440 + i * 70, 'triangle', 0.12, 0.14);
  }
  total(): void {
    this.env(523, 'triangle', 0.18, 0.16);
    this.env(784, 'triangle', 0.3, 0.16, 784, 0.1);
  }
  sting(): void {
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.env(f, 'square', 0.28, 0.1, f, i * 0.09));
  }
}
