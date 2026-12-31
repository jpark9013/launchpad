/**
 * Levels are drawn with letters, one for each square of 2.3 metres, so a new one takes a minute to make.
 *   . road      , pavement   # low wall     H high wall    x crates    d dumpster    b bush    s streetlight
 *   > or v      a car, lying that way over two squares     P the player     E an enemy
 * The buildings round the edge stand there by themselves.
 */
export const CELL = 2.3;
export interface Level { id: string; name: string; about: string; light: "morning" | "sunset" | "night"; waves: number[]; map: string[] }

export const LEVELS: Level[] = [
  { id: "corner", name: "Quiet Corner", about: "Four guards and plenty to hide behind.", light: "morning", waves: [2, 2], map: [
    ",,,,,,,,,,,,,,,,",
    ",E,,,#,,,,#,,,E,",
    ",,b,,,,xx,,,,b,,",
    "................",
    "...>....H...>...",
    "........H.......",
    ".#..............",
    ".....v....#..x..",
    "..x.......#.....",
    "................",
    "...H...##...>...",
    "...H............",
    ",,,,,,,,,,,,,,,,",
    ",,b,,#,,,,#,,b,,",
    ",E,,,,,P,,,,,,E,",
    ",,,,,,,,,,,,,,,,",
  ] },
  { id: "market", name: "Market Street", about: "They come from both ends, and they go round you.", light: "sunset", waves: [2, 3, 3], map: [
    ",,,,,,,,,,,,,,,,,,",
    ",E,,,,x,,,,x,,,,E,",
    ",,#,,,,,,,,,,,,#,,",
    "..................",
    "..>....H..H....>..",
    ".......H..H.......",
    "..#............#..",
    "..#...x.##.x...#..",
    "..................",
    "...v..........v...",
    "......x.##.x......",
    "..H............H..",
    "..H....>..>....H..",
    "..................",
    ",,#,,,,,,,,,,,,#,,",
    ",,,,,,d,,,,d,,,,,,",
    ",E,,b,,,,P,,,b,,E,",
    ",,,,,,,,,,,,,,,,,,",
  ] },
  { id: "blackout", name: "Blackout", about: "Night, long lines of fire and nobody to help.", light: "night", waves: [3, 4, 4], map: [
    ",,,,,,,,,,,,,,,,,,,,",
    ",E,,s,,,,E,,,,s,,,E,",
    ",,,,,#,,,,,,,,#,,,,,",
    "....................",
    "..>.....x..H.....>..",
    "...........H........",
    ".#....H..........#..",
    ".#....H....x........",
    ".........##......v..",
    "...v................",
    "............##......",
    "......x.........H...",
    ".#..............H...",
    ".#....>....x.....#..",
    "....................",
    ",,,,,#,,,,,,,#,,,,,,",
    ",,s,,,,,,,,,,,,,s,,,",
    ",E,,,,d,,P,,d,,,,,E,",
    ",,,,,,,,,,,,,,,,,,,,",
  ] },
];

export interface Thing { kind: "low" | "high" | "crates" | "dumpster" | "bush" | "light" | "car"; x: number; z: number; turn: number; /** Whole sizes of what's solid; null can be walked through. */ solid: { x: number; y: number; z: number } | null }
export interface Plan { wide: number; deep: number; things: Thing[]; player: { x: number; z: number }; enemies: { x: number; z: number }[]; paved: { x: number; z: number }[]; /** Which squares someone can't stand in. */ blocked: boolean[]; columns: number }

export function read(level: Level): Plan {
  const rows = level.map.length, columns = level.map[0].length;
  const at = (c: number, r: number) => ({ x: (c - (columns - 1) / 2) * CELL, z: (r - (rows - 1) / 2) * CELL });
  const plan: Plan = { wide: columns * CELL, deep: rows * CELL, things: [], player: at(0, 0), enemies: [], paved: [], blocked: Array(rows * columns).fill(false), columns };
  level.map.forEach((row, r) => [...row].forEach((letter, c) => {
    const p = at(c, r), put = (t: Omit<Thing, "x" | "z">, more: [number, number][] = []) => {
      const off = more.length ? { x: (more[0][0] * CELL) / 2, z: (more[0][1] * CELL) / 2 } : { x: 0, z: 0 };
      plan.things.push({ ...t, x: p.x + off.x, z: p.z + off.z });
      if (t.solid) for (const [x, y] of [[0, 0], ...more]) plan.blocked[(r + y) * columns + c + x] = true;
    };
    const same = (dc: number, dr: number) => level.map[r + dr]?.[c + dc] === letter;
    if (letter === ",") plan.paved.push(p);
    if ("sbd#PE".includes(letter) && [row[c - 1], row[c + 1]].includes(",")) plan.paved.push(p);
    if (letter === "P") plan.player = p;
    if (letter === "E") plan.enemies.push(p);
    const upright = (same(0, 1) || same(0, -1)) && !same(1, 0) && !same(-1, 0);
    if (letter === "#") put({ kind: "low", turn: upright ? Math.PI / 2 : 0, solid: upright ? { x: 0.8, y: 1.05, z: CELL } : { x: CELL, y: 1.05, z: 0.8 } });
    if (letter === "H") put({ kind: "high", turn: upright ? Math.PI / 2 : 0, solid: upright ? { x: 0.8, y: 2.7, z: CELL } : { x: CELL, y: 2.7, z: 0.8 } });
    if (letter === "x") put({ kind: "crates", turn: ((r * 7 + c * 3) % 4) * 0.2 - 0.3, solid: { x: 1.7, y: 1.5, z: 1.7 } });
    if (letter === "d") put({ kind: "dumpster", turn: 0, solid: { x: 2.2, y: 1.3, z: 1.4 } });
    if (letter === "b") put({ kind: "bush", turn: r + c, solid: null });
    if (letter === "s") put({ kind: "light", turn: c < columns / 2 ? 0 : Math.PI, solid: { x: 0.25, y: 4.6, z: 0.25 } });
    if (letter === ">") put({ kind: "car", turn: Math.PI / 2, solid: { x: 4.3, y: 1.5, z: 1.9 } }, [[1, 0]]);
    if (letter === "v") put({ kind: "car", turn: 0, solid: { x: 1.9, y: 1.5, z: 4.3 } }, [[0, 1]]);
  }));
  return plan;
}
