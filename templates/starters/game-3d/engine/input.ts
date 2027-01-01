import { lockPointer } from "@/common/pointer-lock";

/** Something the player can do, and every way to do it. The help, the touch buttons and the controls screen are all made from this. */
export interface Action {
  id: string;
  label: string;
  /** KeyboardEvent.code, the first of which is shown to the player: "Space", "KeyR", "ShiftLeft". */
  keys: string[];
  /** 0 is the left mouse button and 2 the right. */
  mouse?: 0 | 2;
  /** Standard gamepad buttons: 0 A, 1 B, 2 X, 3 Y, 4 and 5 shoulders, 6 and 7 triggers. Leave it out for a shortcut only a keyboard has. */
  pad?: number[];
  /** A touch button: "main" is the big one under the thumb. Leave it out for what touch does by itself. */
  touch?: "main" | "side";
}
export interface Controls {
  actions: Action[];
  /** What the left stick, WASD and the arrow keys do, in the player's words. */
  move: string;
  /** Whether the mouse, right stick and a drag on the right half look around. */
  look: boolean;
  /** The left stick climbs and dives, so the player gets to choose which way is up. */
  tilt?: boolean;
}
export type Device = "keys" | "touch" | "pad";

const DEAD = 0.14;
const dead = (v: number) => (Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD));

/** One place that knows what the player wants, whichever device they hold. Read it in step(). */
export class Input {
  /** -1 to 1, right and forward positive. */
  move = { x: 0, y: 0 };
  device: Device;
  /** How far one step looks, in radians for each unit. Set from the settings. */
  sensitivity = 1;
  invert = false;
  enabled = false;

  private keys = new Set<string>();
  private down = new Set<string>();
  private touched = new Set<string>();
  private padded = new Set<string>();
  private fresh = new Set<string>();
  private turn = { x: 0, y: 0 };
  private stick = { x: 0, y: 0 };
  private stop = new AbortController();
  private dragging: number | null = null;

  constructor(readonly controls: Controls, private surface: HTMLElement, private on: { pause: () => void; device: (d: Device) => void; /** F3, in the menus too. */ display: () => void }) {
    this.device = matchMedia("(pointer: coarse)").matches ? "touch" : "keys";
    const signal = this.stop.signal;
    addEventListener("keydown", (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey) return;
      if (e.code === "F3") return (e.preventDefault(), this.on.display());
      if (!this.enabled) return;
      if (e.code === "Escape" || e.code === "KeyP") return this.on.pause();
      const known = this.actionsFor((a) => a.keys.includes(e.code));
      if (known.length || /^(Arrow|Key[WASD]$)/.test(e.code)) (e.preventDefault(), this.use("keys"));
      this.keys.add(e.code);
      for (const a of known) this.press(a.id, this.down);
    }, { signal });
    addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
      for (const a of this.actionsFor((x) => x.keys.includes(e.code))) if (!a.keys.some((k) => this.keys.has(k))) this.down.delete(a.id);
    }, { signal });
    addEventListener("blur", () => this.clear(), { signal });
    surface.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
    surface.addEventListener("pointerdown", (e) => {
      if (!this.enabled || e.pointerType === "touch") return;
      this.use("keys");
      if (controls.look && !this.locked) (this.dragging = e.pointerId, void lockPointer(surface));
      for (const a of this.actionsFor((x) => x.mouse === e.button)) this.press(a.id, this.down);
    }, { signal });
    addEventListener("pointerup", (e) => {
      if (e.pointerType === "touch") return;
      this.dragging = null;
      for (const a of this.actionsFor((x) => x.mouse === e.button)) this.down.delete(a.id);
    }, { signal });
    // Where the browser won't capture the mouse, dragging looks around instead.
    addEventListener("pointermove", (e) => {
      if (this.enabled && e.pointerType !== "touch" && (this.locked || this.dragging === e.pointerId)) this.look(e.movementX * 0.0022, e.movementY * 0.0022);
    }, { signal });
    let was = false;
    document.addEventListener("pointerlockchange", () => {
      if (was && !this.locked && this.enabled) this.on.pause(); // Escape gives the mouse back, so the game stops too
      was = this.locked;
    }, { signal });
  }

  get locked() { return document.pointerLockElement === this.surface; }
  /** Call it from the click that starts or resumes the game. */
  capture() { if (this.controls.look && this.device === "keys") void lockPointer(this.surface); }
  release() { if (this.locked) document.exitPointerLock(); this.clear(); }

  held(id: string) { return this.down.has(id) || this.touched.has(id) || this.padded.has(id); }
  /** True in the one step after it was pressed. */
  pressed(id: string) { return this.fresh.has(id); }
  /** How far to look since the last step, in radians, right and up positive. */
  takeLook() {
    const { x, y } = this.turn;
    this.turn = { x: 0, y: 0 };
    return { x: x * this.sensitivity, y: -y * this.sensitivity * (this.invert ? -1 : 1) };
  }
  look(x: number, y: number) { (this.turn.x += x, this.turn.y += y); }

  /** What the touch controls call. */
  touchMove(x: number, y: number) { this.stick = { x, y: -y }; if (x || y) this.use("touch"); }
  touch(id: string, on: boolean) { if (on) (this.use("touch"), this.press(id, this.touched)); else this.touched.delete(id); }

  /** Before the steps of a frame. */
  poll(seconds: number) {
    const k = (...codes: string[]) => Number(codes.some((c) => this.keys.has(c)));
    let x = k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft") + this.stick.x, y = k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown") + this.stick.y;
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === "standard");
    if (pad) {
      const [lx, ly, rx, ry] = pad.axes.map(dead);
      if (lx || ly || rx || ry || pad.buttons.some((b) => b.pressed)) this.use("pad");
      (x += lx, y -= ly);
      if (this.controls.look) this.look(rx * Math.abs(rx) * 3.2 * seconds, ry * Math.abs(ry) * 2.2 * seconds);
      if (this.enabled && pad.buttons[9]?.pressed) this.on.pause();
      for (const a of this.controls.actions) {
        const on = a.pad?.some((b) => (pad.buttons[b]?.value ?? 0) > 0.3) ?? false;
        if (on && !this.padded.has(a.id)) this.press(a.id, this.padded);
        else if (!on) this.padded.delete(a.id);
      }
    }
    if (this.controls.tilt && this.invert) y = -y;
    const far = Math.max(1, Math.hypot(x, y));
    this.move = { x: x / far, y: y / far };
  }
  /** After each step. */
  settle() { this.fresh.clear(); }
  clear() {
    for (const s of [this.keys, this.down, this.touched, this.padded, this.fresh]) s.clear();
    this.stick = { x: 0, y: 0 };
    this.move = { x: 0, y: 0 };
    this.dragging = null;
  }
  dispose() { (this.release(), this.stop.abort()); }

  private actionsFor(is: (a: Action) => boolean) { return this.controls.actions.filter(is); }
  private press(id: string, on: Set<string>) { (on.add(id), this.fresh.add(id)); }
  private use(d: Device) { if (d !== this.device) (this.device = d, this.on.device(d)); }
}

const NAMES: Record<string, string> = { Space: "Space", ShiftLeft: "Shift", ShiftRight: "Shift", ControlLeft: "Ctrl", Enter: "Enter", Tab: "Tab" };
const PAD = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT"];
/** What to press for an action on the device in the player's hands: "Space", "left mouse", "A". */
export function promptFor(a: Action, device: Device) {
  if (device === "touch") return a.label;
  if (device === "pad") return PAD[a.pad?.[0] ?? 0] ?? "?";
  return a.mouse === 0 ? "Left mouse" : a.mouse === 2 ? "Right mouse" : (NAMES[a.keys[0]] ?? a.keys[0].replace(/^(Key|Digit)/, ""));
}
