import type * as THREE from "three";

export interface Play { volume?: number; /** 1 is as recorded. */ pitch?: number; /** How much the pitch may differ each time, so that a repeated sound doesn't grate. */ vary?: number; /** Where it comes from. Left out, it's right here. */ at?: { x: number; y: number; z: number } }
export interface Loop { volume(v: number): void; pitch(p: number): void; stop(): void }

/** Sounds live in public/sounds/<id>.m4a. Browsers allow sound only after a first tap or key, which the Play button is. */
export class Sound {
  private context: AudioContext | null = null;
  private main!: GainNode;
  private effects!: GainNode;
  private tune!: GainNode;
  private held = new Map<string, AudioBuffer>();
  private raw = new Map<string, ArrayBuffer>();
  private song: { stop(): void } | null = null;
  private level = { effects: 0.8, music: 0.5, muted: false };

  /** Can be done before the first tap. A sound that can't be loaded stays silent. */
  async load(ids: string[]) {
    await Promise.all([...new Set(ids)].map(async (id) => {
      if (this.raw.has(id) || this.held.has(id)) return;
      const r = await fetch(`/sounds/${id}.m4a`).catch(() => null);
      if (r?.ok) this.raw.set(id, await r.arrayBuffer());
      else console.warn(`There's no sound "${id}".`);
    }));
    if (this.context) await this.decode();
  }
  /** Call it from the tap that starts the game. */
  async start() {
    if (!this.context) {
      this.context = new AudioContext();
      const squeeze = this.context.createDynamicsCompressor();
      [this.main, this.effects, this.tune] = [0, 1, 2].map(() => this.context!.createGain());
      (this.effects.connect(this.main), this.tune.connect(this.main), this.main.connect(squeeze).connect(this.context.destination));
      this.set(this.level);
    }
    if (this.context.state !== "running") await this.context.resume().catch(() => {});
    if (!this.held.has("wind")) this.held.set("wind", wind(this.context));
    await this.decode();
  }
  set(level: { effects: number; music: number; muted: boolean }) {
    this.level = level;
    if (!this.context) return;
    const now = this.context.currentTime;
    this.main.gain.setTargetAtTime(level.muted ? 0 : 1, now, 0.02);
    this.effects.gain.setTargetAtTime(level.effects, now, 0.02);
    this.tune.gain.setTargetAtTime(level.music, now, 0.05);
  }
  /** Quiet while the game is paused or the tab is hidden. */
  pause() { void this.context?.suspend().catch(() => {}); }
  resume() { void this.context?.resume().catch(() => {}); }

  play(id: string, o: Play = {}) { this.source(id, o, false); }
  /** Goes on until it's stopped: engines, rain. "wind" is made here and needs no file. */
  loop(id: string, o: Play = {}): Loop {
    const s = this.source(id, { vary: 0, ...o }, true), c = this.context;
    return {
      volume: (v) => s?.gain.gain.setTargetAtTime(v, c!.currentTime, 0.05),
      pitch: (p) => s?.node.playbackRate.setTargetAtTime(p, c!.currentTime, 0.04),
      stop: () => { if (s) (s.gain.gain.setTargetAtTime(0, c!.currentTime, 0.05), s.node.stop(c!.currentTime + 0.3)); },
    };
  }
  /** Where the player's ears are. Call it in draw(). */
  listen(camera: THREE.Camera) {
    const l = this.context?.listener, e = camera.matrixWorld.elements;
    if (!l) return;
    if (l.positionX) {
      (l.positionX.value = e[12], l.positionY.value = e[13], l.positionZ.value = e[14]);
      (l.forwardX.value = -e[8], l.forwardY.value = -e[9], l.forwardZ.value = -e[10]);
      (l.upX.value = e[4], l.upY.value = e[5], l.upZ.value = e[6]);
    } else (l.setPosition(e[12], e[13], e[14]), l.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]));
  }

  /** Quiet music made as it plays: chords, a bass and a few notes. Moods change with the level; stop it with music(null). */
  music(mood: keyof typeof MOODS | null) {
    this.song?.stop();
    this.song = null;
    const c = this.context;
    if (!mood || !c) return;
    const { chords, beat, bright, busy } = MOODS[mood], out = c.createGain();
    (out.gain.setValueAtTime(0, c.currentTime), out.gain.linearRampToValueAtTime(1, c.currentTime + 2), out.connect(this.tune));
    const note = (midi: number, at: number, long: number, volume: number, type: OscillatorType) => {
      const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
      (o.type = type, o.frequency.value = 440 * 2 ** ((midi - 69) / 12), o.detune.value = Math.random() * 8 - 4, f.type = "lowpass", f.frequency.value = bright);
      (g.gain.setValueAtTime(0, at), g.gain.linearRampToValueAtTime(volume, at + Math.min(0.4, long * 0.25)), g.gain.linearRampToValueAtTime(0, at + long));
      (o.connect(f).connect(g).connect(out), o.start(at), o.stop(at + long + 0.05));
    };
    let bar = 0, next = c.currentTime + 0.1;
    const write = () => {
      while (next < c.currentTime + 1.5) {
        const chord = chords[bar % chords.length], long = beat * 4;
        for (const n of chord) note(n, next, long * 1.05, 0.05, "triangle");
        for (const b of busy > 0.5 ? [0, 1.5, 2, 3.5] : [0, 2]) note(chord[0] - 24, next + b * beat, beat * 0.9, 0.13, "sine");
        for (let i = 0; i < 8; i++) if (Math.random() < busy * 0.6) note(chord[Math.floor(Math.random() * chord.length)] + 12, next + (i * beat) / 2, beat * 0.7, 0.028, "square");
        (bar++, (next += long));
      }
    };
    write();
    const timer = setInterval(() => c.state === "running" && write(), 400);
    this.song = { stop: () => { (clearInterval(timer), out.gain.cancelScheduledValues(c.currentTime), out.gain.setTargetAtTime(0, c.currentTime, 0.3), setTimeout(() => out.disconnect(), 2500)); } };
  }
  dispose() { (this.music(null), void this.context?.close().catch(() => {}), (this.context = null)); }

  private async decode() {
    const c = this.context!;
    await Promise.all([...this.raw].map(async ([id, data]) => {
      this.raw.delete(id);
      const b = await c.decodeAudioData(data).catch(() => null);
      if (b) this.held.set(id, b);
    }));
  }
  private source(id: string, { volume = 1, pitch = 1, vary = 0.07, at }: Play, loop: boolean) {
    const c = this.context, buffer = this.held.get(id);
    if (!c || !buffer || c.state !== "running" && !loop) return null;
    const node = c.createBufferSource(), gain = c.createGain();
    (node.buffer = buffer, node.loop = loop, node.playbackRate.value = pitch * (1 + (Math.random() * 2 - 1) * vary), gain.gain.value = volume);
    node.connect(gain);
    if (at) {
      const p = c.createPanner();
      (p.panningModel = "equalpower", p.distanceModel = "inverse", p.refDistance = 5, p.maxDistance = 120, p.positionX.value = at.x, p.positionY.value = at.y, p.positionZ.value = at.z);
      gain.connect(p).connect(this.effects);
    } else gain.connect(this.effects);
    node.start();
    return { node, gain };
  }
}
/** Two seconds of air rushing by, with an end that runs into its beginning. */
function wind(c: AudioContext) {
  const long = c.sampleRate * 2, over = c.sampleRate / 4, b = c.createBuffer(1, long, c.sampleRate), out = b.getChannelData(0);
  let low = 0;
  const raw = Float32Array.from({ length: long + over }, () => (low += (Math.random() * 2 - 1 - low) * 0.09) * 2.4);
  for (let i = 0; i < long; i++) out[i] = i < over ? (raw[i] * i + raw[long + i] * (over - i)) / over : raw[i];
  return b;
}
const MOODS = {
  calm: { chords: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65]], beat: 0.75, bright: 1100, busy: 0.35 },
  tense: { chords: [[57, 60, 64], [57, 60, 65], [55, 58, 62], [56, 59, 64]], beat: 0.46, bright: 900, busy: 0.7 },
  drive: { chords: [[57, 60, 64, 67], [53, 57, 60, 64], [60, 64, 67, 71], [55, 59, 62, 67]], beat: 0.42, bright: 1500, busy: 0.85 },
  dark: { chords: [[50, 53, 57], [50, 54, 57], [48, 51, 55], [49, 52, 56]], beat: 1.1, bright: 500, busy: 0.15 },
};
