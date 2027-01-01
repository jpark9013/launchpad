/** What a performance display shows. Times are in milliseconds. */
export interface Reading {
  /** Frames a second over the time measured. */
  fps: number;
  /** Frames a second in the slowest hundredth of them: what's felt as stutter. */
  low: number;
  /** The average time the page itself was busy with one frame. */
  work: number;
  /** Frames a second that work would leave time for, whatever the screen shows. The graphics card may still allow fewer. */
  could: number;
}
/** What an engine can add about one frame, such as renderer.info in three.js. */
export interface Drawn { calls?: number; triangles?: number; /** Detail, from 0 to 1. */ detail?: number; /** Pixels drawn. */ width?: number; height?: number }

const mean = (list: number[]) => list.reduce((sum, v) => sum + v, 0) / (list.length || 1);

/** From the time between frames and the time spent on each. Only arithmetic, so it runs without a browser. */
export function readingOf(frames: number[], work: number[]): Reading {
  const rate = (ms: number) => (ms > 0 ? 1000 / ms : 0), slowest = [...frames].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(frames.length / 100)));
  return { fps: rate(mean(frames)), low: rate(mean(slowest)), work: mean(work), could: rate(mean(work)) };
}

/** Frames remembered: five seconds of them on a 120 Hz screen. */
const KEEP = 600;
/** A longer gap than this, in milliseconds, is time away from the game and not a frame. */
const AWAY = 1000;

/**
 * Times the frames of any loop: three.js, Phaser or a plain canvas. Switched off it does nothing, and switched on it only writes two numbers a frame into a list that never grows.
 * Call begin() before anything else in a frame and end() after the last thing. What the browser and the graphics card do afterwards isn't in it.
 */
export class PerfMeter {
  private gaps: Float32Array;
  private work: Float32Array;
  /** Where the next frame goes, and how many there are. */
  private next = 0;
  private held = 0;
  /** When this frame began, and the one before. */
  private start: number | null = null;
  private last: number | null = null;
  private running = false;

  constructor(keep = KEEP) { this.gaps = new Float32Array(keep); this.work = new Float32Array(keep); }

  get on() { return this.running; }
  set on(on: boolean) { if (on !== this.running) { this.running = on; this.clear(); } }
  /** Forgets everything, for after a pause. */
  clear() { this.next = this.held = 0; this.start = this.last = null; }

  /** A second call in the same frame counts for nothing, so call it from whatever might come first. */
  begin(now = performance.now()) { if (this.running && this.start === null) this.start = now; }
  end(now = performance.now()) {
    if (this.start === null) return;
    const gap = this.last === null ? Infinity : this.start - this.last;
    this.last = this.start;
    if (gap <= AWAY) {
      this.gaps[this.next] = gap;
      this.work[this.next] = now - this.start;
      this.next = (this.next + 1) % this.gaps.length;
      this.held = Math.min(this.held + 1, this.gaps.length);
    }
    this.start = null;
  }
  /** What the last few seconds were like. It sorts, so ask about twice a second and not in every frame. */
  read(milliseconds = 4000): Reading {
    const frames: number[] = [], work: number[] = [];
    for (let i = 1, sum = 0; i <= this.held && sum < milliseconds; i++) {
      const at = (this.next - i + this.gaps.length) % this.gaps.length;
      sum += this.gaps[at];
      frames.push(this.gaps[at]);
      work.push(this.work[at]);
    }
    return readingOf(frames, work);
  }
}
