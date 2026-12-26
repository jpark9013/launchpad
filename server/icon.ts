import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isInside, real } from "./platform.ts";

const TYPES: Record<string, string> = { ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".jpg": "image/jpeg", ".webp": "image/webp" };
const PLACES = ["", "web", "client", "frontend", "apps/web"].flatMap((root) => ["app/icon", "src/app/icon", "public/icon", "public/favicon", "public/logo", "app/favicon", "src/app/favicon", "favicon", "icon"].map((p) => path.posix.join(root, p)));

/** The icon an app brings along: what its page names, or a file where frameworks look for one. */
export function iconOf(dir: string): { data: Buffer; type: string } | null {
  const named = ["index.html", "web/index.html", "apps/web/index.html"].flatMap((page) => {
    const file = path.join(dir, page);
    if (!existsSync(file) || statSync(file).size > 1e6) return [];
    const link = /<link\b[^>]*\brel=["'](?:shortcut )?icon["'][^>]*>/i.exec(readFileSync(file, "utf8"))?.[0] ?? "";
    const href = /\bhref=["']\/?(?!\/|https?:|data:)([^"'?#]+)/i.exec(link)?.[1];
    return href ? [path.join(path.dirname(page), "public", href), path.join(path.dirname(page), href)] : [];
  });
  for (const p of [...named, ...PLACES.flatMap((p) => Object.keys(TYPES).map((e) => p + e))]) {
    const type = TYPES[path.extname(p).toLowerCase()];
    const file = path.join(dir, p);
    if (!type || !existsSync(file)) continue;
    const at = real(file); // a link may point anywhere
    if (!isInside(at, real(dir)) || !statSync(at).isFile() || statSync(at).size > 500_000) continue;
    return { data: readFileSync(at), type };
  }
  return null;
}
