import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { patterns } from "./patterns.ts";
import { vault } from "./vault.ts";

export interface Finding {
  file: string;
  line: number;
  what: string;
  /** "vault" = a value Launchpad stores; it can never be waved through. */
  kind: "vault" | "pattern";
  fingerprint: string;
}

/** Low-entropy settings such as "invite" would match ordinary code. */
const isSecretValue = (name: string, v: string) => v.length >= 12 && !["ACCESS_MODE", "BETTER_AUTH_URL", "SIGN_IN_URL", "SIGN_IN_WITH", "MAIL_URL"].includes(name);

export function scanFiles(root: string, files: string[]): Finding[] {
  const known = vault.everything().filter((s) => isSecretValue(s.name, s.value));
  const found: Finding[] = [];
  const add = (file: string, line: number, what: string, kind: Finding["kind"], match: string) =>
    found.push({ file, line, what, kind, fingerprint: createHash("sha256").update(`${file}\0${match}`).digest("hex").slice(0, 16) });

  for (const file of files) {
    const full = path.join(root, file);
    let stat;
    try {
      stat = lstatSync(full);
    } catch {
      continue; // deleted in this change
    }
    if (!stat.isFile()) continue;
    if (/(^|\/)\.env(\.|$)/i.test(file) && !/\.(example|sample|template)$/i.test(file)) {
      add(file, 0, "Environment file", "pattern", file);
      continue;
    }
    const buffer = readFileSync(full);
    // Exact values are searched in the raw bytes of every file, binaries included.
    for (const s of known) {
      const at = buffer.indexOf(s.value);
      if (at >= 0) {
        const line = buffer.subarray(0, at).toString("latin1").split("\n").length;
        add(file, line, s.scope === "provider" || s.scope === "mcp" ? `Your ${s.name}` : `Stored secret ${s.name}`, "vault", s.value);
      }
    }
    if (stat.size > 2_000_000 || buffer.subarray(0, 8000).includes(0)) continue;
    buffer.toString("utf8").split("\n").forEach((text, i) => {
      for (const [what, re] of patterns) {
        const m = re.exec(text);
        if (m) add(file, i + 1, what, "pattern", m[0]);
      }
    });
  }
  return found;
}

/** Strips stored values and key-shaped strings from anything shown, logged or sent to a model. */
export function redact(text: string): string {
  let out = text;
  for (const s of vault.everything()) if (isSecretValue(s.name, s.value)) out = out.replaceAll(s.value, `[${s.name}]`);
  for (const [what, re] of patterns) out = out.replace(new RegExp(re.source, re.flags + "g"), `[${what}]`);
  return out;
}

/** Names of stored secrets whose exact value appears in the text. */
export function scanText(text: string): string[] {
  return vault.everything().filter((s) => isSecretValue(s.name, s.value) && text.includes(s.value)).map((s) => `Stored secret ${s.name}`);
}
