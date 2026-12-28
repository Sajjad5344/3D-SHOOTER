/** Tiny procedural sound engine (WebAudio, no assets) */
class Sound {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  volume = 0.6;

  private get ac() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      const b = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = b;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  private noise(dur: number, freq: number, vol: number, delay = 0) {
    const a = this.ac;
    const t = a.currentTime + delay;
    const s = a.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = a.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(100, t + dur);
    const g = a.createGain();
    g.gain.setValueAtTime(Math.max(0.0001, vol * this.volume), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(a.destination);
    s.start(t, Math.random() * 0.5, dur);
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = "square", delay = 0, to?: number) {
    const a = this.ac;
    const t = a.currentTime + delay;
    const o = a.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = a.createGain();
    g.gain.setValueAtTime(Math.max(0.0001, vol * this.volume), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t);
    o.stop(t + dur);
  }

  shot(cat: string, dist = 0) {
    const v = 1 / (1 + dist * 0.08);
    if (cat === "knife") return this.noise(0.12, 5000, 0.25 * v);
    if (cat === "pistol") { this.noise(0.18, 4000, 0.6 * v); this.tone(160, 0.1, 0.3 * v, "triangle", 0, 50); return; }
    if (cat === "smg") { this.noise(0.12, 3500, 0.45 * v); this.tone(140, 0.07, 0.2 * v, "triangle", 0, 60); return; }
    if (cat === "rifle") { this.noise(0.22, 3000, 0.65 * v); this.tone(120, 0.12, 0.4 * v, "triangle", 0, 40); return; }
    this.noise(0.7, 2500, 0.9 * v);
    this.tone(90, 0.3, 0.6 * v, "sine", 0, 30);
  }
  reload() { this.tone(900, 0.04, 0.12); this.tone(600, 0.05, 0.14, "square", 0.25); this.tone(1200, 0.04, 0.12, "square", 0.5); }
  empty() { this.tone(1500, 0.03, 0.1); }
  hit(head: boolean) { this.tone(head ? 1800 : 900, head ? 0.12 : 0.05, 0.15, "triangle"); }
  hurt() { this.tone(200, 0.15, 0.3, "sawtooth", 0, 80); }
  buy() { this.tone(700, 0.08, 0.15, "triangle"); this.tone(1100, 0.12, 0.15, "triangle", 0.08); }
  deny() { this.tone(180, 0.15, 0.15); }
  kill() { this.tone(520, 0.08, 0.2, "triangle"); this.tone(780, 0.14, 0.2, "triangle", 0.07); }
  wave() { [330, 440, 660].forEach((f, i) => this.tone(f, 0.25, 0.2, "sawtooth", i * 0.18)); }
  explosion(dist = 0) { const v = 1 / (1 + dist * 0.05); this.noise(1.1, 1500, 1.1 * v); this.tone(70, 0.6, 0.7 * v, "sine", 0, 25); }
  step() { this.noise(0.07, 700, 0.12); }
  click() { this.tone(660, 0.04, 0.1, "triangle"); }
}

export const sound = new Sound();
