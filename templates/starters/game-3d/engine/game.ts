import type * as THREE from "three";
import type { ComponentType } from "react";
import type { Art } from "./art";
import type { Effects } from "./effects";
import type { Controls, Input } from "./input";
import type { Physics } from "./physics";
import type { Settings } from "./save";
import type { Sound } from "./sound";
import type { Stage } from "./stage";

export type Difficulty = "easy" | "normal" | "hard";
export interface Result {
  won: boolean;
  title: string;
  /** "Time", "1:02.4" */
  lines: [string, string][];
  /** Said big when a best was beaten. */
  record?: string;
}
/** Everything a level gets to work with. */
export interface Kit<H> {
  stage: Stage; physics: Physics; input: Input; sound: Sound; art: Art; effects: Effects;
  /** Put the level in here. It's emptied and freed when the level ends. */
  root: THREE.Group;
  /** Follows the settings screen while the game runs. */
  settings: Readonly<Settings>;
  /** Changes what's on the screen over the game. Cheap to call every step: it only draws when something is different. */
  show(part: Partial<H>): void;
  finish(result: Result): void;
}
export interface Running {
  /** Rules, physics and opponents, always the same length of time. */
  step(seconds: number): void;
  /** Places what moves between its last two steps, and the camera. */
  draw(alpha: number, seconds: number): void;
  /** Where the action is: shadows are sharpest there, and the menu looks at it. */
  centre: THREE.Vector3;
  /** What the camera circles behind the menu, from how far and how high. Left out, it goes round `centre`. */
  tour?: { at: THREE.Vector3; far: number; high: number };
  dispose?(): void;
}
export interface Game<H extends object> {
  /** One line under the name. */
  tagline: string;
  controls: Controls;
  /** What to say about each control on touch when the label isn't enough. */
  tips: string[];
  levels: { id: string; name: string; about: string }[];
  /** Every level can be played from the start, instead of one after the other. */
  open?: boolean;
  /** One more thing to choose in the menu: a car, a character, a mode. start() gets its number. */
  pick?: { label: string; options: { name: string; about: string }[] };
  models: string[];
  sounds: string[];
  first: H;
  Hud: ComponentType<{ hud: H; device: "keys" | "touch" | "pad" }>;
  start(kit: Kit<H>, level: number, difficulty: Difficulty, pick: number): Running;
}
