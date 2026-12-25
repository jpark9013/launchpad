/**
 * The lines of a long deploy log that say what went wrong, so a model reads a page rather than
 * a build's whole output: whatever looks like trouble with the line after it, then the end.
 */
const TROUBLE = /\b(error|err!|fail(ed|ure|s)?|fatal|panic|exception|traceback|warning|cannot|can't|unable|denied|refused|missing|not found|not listening|timed? ?out|timeout|killed|oom|out of memory|unhealthy|exit(ed)? (code|with)|crash\w*|unhandled|address already in use)\b/i;
const NOISE = /npm warn|deprecat|funding|^\s*(at .*node_modules)|vulnerabilit/i;

export function evidence(log: string, limit = 6000): string {
  // eslint-disable-next-line no-control-regex
  const lines = log.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split(/\r?\n|\r/).map((l) => l.trimEnd()).filter((l) => l.trim());
  const keep = new Set<number>();
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    // The same crash a hundred times, with a new time on each, is one piece of evidence.
    const same = l.replace(/\d+/g, "0");
    if (!TROUBLE.test(l) || NOISE.test(l) || seen.has(same)) return;
    seen.add(same);
    for (let j = i; j <= i + 2 && j < lines.length; j++) keep.add(j);
  });
  const end = Math.max(0, lines.length - 25);
  const marked = [...keep].filter((i) => i < end).sort((a, b) => a - b).map((i) => lines[i].slice(0, 400)).join("\n");
  const last = lines.slice(end).map((l) => l.slice(0, 400)).join("\n").slice(-limit / 2);
  return [marked.slice(-(limit - last.length)), last].filter(Boolean).join("\n[...]\n");
}
