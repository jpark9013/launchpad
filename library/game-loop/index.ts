/** The most time one frame may count for, in seconds. The game slows down rather than falling ever further behind. */
const LONGEST = 0.1;
/** Quality is judged on the average frame over this many seconds. */
const WINDOW = 2;
/** Average frame times, as parts of the one aimed for. The gap between them keeps a borderline scene where it is. */
const SLOW = 60 / 48;
const FAST = 60 / 55;
const CHANGE = 0.25;
/** Below this, detail is worth more than going past 60 frames a second. */
const PLAIN = 0.5;
/** Fast windows in a row before detail goes up. Doubles, up to the most, each time going up turns out too much. */
const WAIT = 2;
const MOST_WAIT = 32;

export interface Timing {
  /** Steps to run in this frame. */
  steps: number;
  /** How far time is from the last step to the next, from 0 to 1. */
  alpha: number;
  /** Quality, from 0 to 1. */
  level: number;
  /** Seconds and frames measured in this window. */
  time: number;
  frames: number;
  /** Fast windows in a row, how many it takes to go up, and whether the last change was up. */
  fast: number;
  wait: number;
  raised: boolean;
}
export const START: Timing = { steps: 0, alpha: 0, level: 1, time: 0, frames: 0, fast: 0, wait: WAIT, raised: false };

/** The timing after one more frame that took this many seconds. Only arithmetic, so it runs without a browser. */
export function advance(t: Timing, seconds: number, hz: number, fps = 60): Timing {
  const passed = Math.min(seconds, LONGEST);
  const due = t.alpha + passed * hz;
  const steps = Math.floor(due + 1e-6); // rounding mustn't cost a step
  const next = { ...t, steps, alpha: Math.max(0, due - steps), time: t.time + passed, frames: t.frames + 1 };
  if (next.time < WINDOW) return next;

  const aim = 1 / (t.level > PLAIN ? fps : Math.min(fps, 60)), average = next.time / next.frames;
  next.time = next.frames = 0;
  next.fast = average < aim * FAST ? t.fast + 1 : 0;
  if (average > aim * SLOW && t.level > 0) {
    next.level = t.level - CHANGE;
    if (t.raised) next.wait = Math.min(t.wait * 2, MOST_WAIT);
    next.raised = false;
  } else if (next.fast >= t.wait) {
    next.fast = 0;
    next.raised = t.level < 1;
    if (next.raised) next.level = t.level + CHANGE;
    else next.wait = WAIT; // full detail has held, so what failed before is over
  }
  return next;
}

export interface Loop {
  /** Moves the game on by a fixed time. Physics and rules go here. */
  step: (seconds: number) => void;
  /** Draws one frame. Blend moving things from their previous step to their latest by alpha; seconds is the time since the last frame. */
  draw: (alpha: number, seconds: number) => void;
  /** Steps per second. */
  hz?: number;
  /** Frames a second to give up detail for. Pass what screenRate() measured: a 120 Hz screen should get 120, not 60. */
  fps?: number;
  /** Called when detail should change. It starts at 1; at 0, draw as little as you can (pixel ratio, shadows, particles, distance). */
  onQuality?: (level: number) => void;
}

/** How many frames a second this screen can show, up to 144. Measure it before anything heavy is drawn. Answers 60 when it can't tell, as in a hidden tab. */
export function screenRate(): Promise<number> {
  return new Promise((done) => {
    const gaps: number[] = [];
    let last = 0;
    const late = setTimeout(() => done(60), 1500);
    const frame = (now: number) => {
      if (last) gaps.push(now - last);
      last = now;
      if (gaps.length < 24) return void requestAnimationFrame(frame);
      clearTimeout(late);
      done(Math.max(60, Math.min(144, Math.round(1000 / gaps.sort((a, b) => a - b)[8]))));
    };
    requestAnimationFrame(frame);
  });
}

/** Call it in the browser, inside an effect, and return what it gives you: that stops the loop for good. */
export function startLoop({ step, draw, hz = 60, fps = 60, onQuality }: Loop): () => void {
  let timing = START;
  let last: number | null = null;
  let request = 0; // 0 while stopped

  const frame = (now: number) => {
    request = requestAnimationFrame(frame);
    const seconds = last === null ? 0 : (now - last) / 1000;
    last = now;
    const { level } = timing;
    timing = advance(timing, seconds, hz, fps);
    if (timing.level !== level) onQuality?.(timing.level);
    // A callback may stop the loop and free what the next one would use.
    for (let i = 0; i < timing.steps && request; i++) step(1 / hz);
    if (request) draw(timing.alpha, Math.min(seconds, LONGEST));
  };
  const pause = () => {
    cancelAnimationFrame(request);
    request = 0;
    last = null; // time away doesn't count
  };
  const follow = () => {
    if (document.hidden) pause();
    else if (!request) request = requestAnimationFrame(frame);
  };
  document.addEventListener("visibilitychange", follow);
  follow();
  return () => {
    document.removeEventListener("visibilitychange", follow);
    pause();
  };
}
