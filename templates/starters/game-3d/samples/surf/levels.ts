import type { Level } from "./course.ts";

/** In playing order. Each one brings a move in a place that asks for nothing else, and asks for it again later together with the others. */
export const LEVELS: Level[] = [
  { id: "first-slope", name: "First Slope", about: "Broad ramps and short flights. Hold toward the ramp and look along it.", tier: "easy", light: "day", paint: [0xe8edf0, 0xff7a2f, 0x2f6f8f], par: 26, beats: [
    { do: "rest", long: 16 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 70, side: 1, wide: 9 }, { do: "fly", time: 0.7 },
    { do: "rest" }, { do: "fly", time: 1.25 }, { do: "ramp", long: 56, side: -1, wide: 9 }, { do: "fly", time: 0.5 }, { do: "ramp", long: 60, side: -1, turn: -25, wide: 9 }, { do: "fly", time: 0.7 },
    { do: "rest" }, { do: "fly", time: 1.25 }, { do: "ramp", long: 60, side: 1, turn: 30, wide: 9 }, { do: "fly", time: 0.6 }, { do: "ramp", long: 60, side: 1, turn: 20, wide: 8.5 }, { do: "fly", time: 0.8 }, { do: "rest", long: 30 },
  ] },
  { id: "stepping-stones", name: "Stepping Stones", about: "Hold jump and never stop. Swing from side to side to go faster.", tier: "normal", light: "morning", paint: [0xf3e3c3, 0xd9483b, 0x5b7f4a], par: 30, beats: [
    { do: "rest", long: 16 }, { do: "stones", count: 8, pace: 6.4, size: 2.8 },
    { do: "rest", long: 16 }, { do: "stones", count: 10, pace: 8.5, size: 2.5, turn: 50 },
    { do: "rest", long: 16 }, { do: "stones", count: 12, pace: 10, size: 2.3, turn: -80 },
    { do: "rest", long: 16 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 64, side: -1 }, { do: "fly", time: 0.8 }, { do: "rest", long: 30 },
  ] },
  { id: "switchback", name: "Switchback", about: "The ramps bend, and then they change sides.", tier: "normal", light: "sunset", paint: [0xf0c9a0, 0x7a2e5d, 0x3d4f7c], par: 40, beats: [
    { do: "rest", long: 16 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 64, side: 1, turn: -55, wide: 6.5 }, { do: "fly", time: 0.7 }, { do: "ramp", long: 64, side: 1, turn: -40, wide: 6.5 }, { do: "fly", time: 0.9 },
    { do: "rest" }, { do: "fly", time: 1.25 }, { do: "ramp", long: 60, side: 1, wide: 6.5 }, { do: "fly", time: 0.9, shift: 2 }, { do: "ramp", long: 60, side: -1, turn: 35, wide: 6.5 }, { do: "fly", time: 0.9, shift: 2 }, { do: "ramp", long: 60, side: 1, turn: -35, wide: 6.5 }, { do: "fly", time: 0.9 },
    { do: "rest" }, { do: "fly", time: 1.25 }, { do: "ramp", long: 70, side: -1, turn: 60, wide: 6 }, { do: "fly", time: 0.9, shift: 3 }, { do: "ramp", long: 50, side: -1, turn: -25, wide: 6 }, { do: "fly", time: 1, shift: 2 }, { do: "ramp", long: 60, side: 1, turn: -60, wide: 6 }, { do: "fly", time: 1 }, { do: "rest", long: 30 },
  ] },
  { id: "crosswind", name: "Crosswind", about: "Landings lie off to one side, and the gates want speed.", tier: "hard", light: "overcast", paint: [0xcfd8dc, 0x0f8b8d, 0x46555e], par: 52, beats: [
    { do: "rest", long: 16 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 60, side: 1, turn: -30, wide: 5.6 }, { do: "fly", time: 1.1, shift: 7 }, { do: "ramp", long: 50, side: -1, turn: 20, wide: 5.2, leave: 4 }, { do: "fly", time: 1.3, shift: 6 }, { do: "ramp", long: 60, side: 1, turn: -45, wide: 5.2 }, { do: "fly", time: 1.1 },
    { do: "rest", long: 20 }, { do: "stones", count: 12, pace: 10.5, size: 2.3, turn: 100 },
    { do: "rest", long: 16 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 66, side: -1, turn: 70, wide: 5.2, gate: 21 }, { do: "fly", time: 1.1, shift: 8 }, { do: "ramp", long: 44, side: -1, turn: -30, wide: 5, leave: 5 }, { do: "fly", time: 1.4, shift: 6 }, { do: "ramp", long: 56, side: 1, turn: -60, wide: 5, gate: 27 }, { do: "fly", time: 1.2, shift: 5 }, { do: "ramp", long: 50, side: 1, turn: 25, wide: 5 }, { do: "fly", time: 1.1 }, { do: "rest", long: 30 },
  ] },
  { id: "needle", name: "Needle", about: "Narrow, steep, and no two ramps alike. Read the next one before you leave this one.", tier: "hard", light: "night", paint: [0x6f83b6, 0xffc53d, 0x2b3558], par: 62, beats: [
    { do: "rest", long: 16 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 54, side: -1, turn: 45, wide: 4.2, steep: 55 }, { do: "fly", time: 1.2, shift: 9 }, { do: "ramp", long: 40, side: 1, turn: 25, wide: 4, steep: 55, leave: 6 }, { do: "fly", time: 1.5, shift: 8 }, { do: "ramp", long: 50, side: -1, turn: 60, wide: 4, steep: 56 }, { do: "fly", time: 1.1 },
    { do: "rest", long: 20 }, { do: "stones", count: 14, pace: 13, size: 1.7, turn: -140 },
    { do: "rest", long: 16 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 60, side: 1, turn: -75, wide: 4, steep: 55, gate: 21 }, { do: "fly", time: 1.3, shift: 9 }, { do: "ramp", long: 36, side: -1, turn: -25, wide: 3.8, steep: 56, leave: 7 }, { do: "fly", time: 1.6, shift: 9 }, { do: "ramp", long: 44, side: 1, turn: 30, wide: 3.8, steep: 56, leave: 3, gate: 27 }, { do: "fly", time: 1.3, shift: 7 }, { do: "ramp", long: 60, side: -1, turn: 80, wide: 3.8, steep: 55 }, { do: "fly", time: 1.2 }, { do: "rest", long: 30 },
  ] },
  { id: "long-way-down", name: "The Long Way Down", about: "Everything, in three stretches with no rest in them. Most runs end early.", tier: "extreme", light: "sunset", paint: [0x6a6f92, 0xff5a5f, 0x4d5a80], par: 100, beats: [
    { do: "rest", long: 16 }, { do: "stones", count: 16, pace: 14, size: 1.6, turn: 170 },
    { do: "rest", long: 20 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 48, side: 1, turn: 35, wide: 3.5, steep: 56, gate: 17 }, { do: "fly", time: 1.4, shift: 11 }, { do: "ramp", long: 36, side: -1, turn: -35, wide: 3.3, steep: 57, leave: 8 }, { do: "fly", time: 1.5, shift: 11 }, { do: "ramp", long: 40, side: 1, turn: 40, wide: 3.3, steep: 57, leave: 4, gate: 22 }, { do: "fly", time: 1.5, shift: 11 }, { do: "ramp", long: 44, side: -1, turn: -45, wide: 3.2, steep: 57 }, { do: "fly", time: 1.3, shift: 9 }, { do: "ramp", long: 50, side: -1, turn: 85, wide: 3.2, steep: 56 }, { do: "fly", time: 1.2 },
    { do: "rest", long: 20 }, { do: "fly", time: 1.25 }, { do: "ramp", long: 50, side: -1, turn: -40, wide: 3.3, steep: 57, gate: 17 }, { do: "fly", time: 1.5, shift: 12 }, { do: "ramp", long: 30, side: 1, turn: 30, wide: 3.2, steep: 57, leave: 9 }, { do: "fly", time: 1.4, shift: 9 }, { do: "ramp", long: 36, side: -1, turn: -35, wide: 3.1, steep: 58, leave: 5, gate: 24 }, { do: "fly", time: 1.6, shift: 12 }, { do: "ramp", long: 36, side: 1, turn: 40, wide: 3.1, steep: 58, leave: 5 }, { do: "fly", time: 1.6, shift: 11 }, { do: "ramp", long: 50, side: 1, turn: -90, wide: 3.1, steep: 57 }, { do: "fly", time: 1.3 }, { do: "rest", long: 30 },
  ] },
];
