import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { vault } from "./vault.ts";

export interface Finding {
  file: string;
  line: number;
  what: string;
  /** "vault" = a value Launchpad stores; it can never be waved through. */
  kind: "vault" | "pattern";
  fingerprint: string;
}

const patterns: [string, RegExp][] = [
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI key", /sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}/],
  ["Google API key", /AIza[A-Za-z0-9_-]{35}/],
  ["GitHub token", /(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["Vercel token", /vc[a-z]_[A-Za-z0-9]{24,}/],
  ["Neon key", /napi_[a-z0-9]{40,}/],
  ["Supabase secret", /(?:sbp_[a-f0-9]{40}|sb_secret_[A-Za-z0-9_-]{20,})/],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["Stripe live key", /\b[rs]k_live_[A-Za-z0-9]{20,}/],
  ["Slack token", /xox[abprs]-[A-Za-z0-9-]{20,}/],
  ["Private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["Database URL with a password", /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?):\/\/[^\s:@/"'`$<{]+:(?!password|pass\b|postgres@|example|\*|<|\$)[^\s@"'`$<{]{8,}@(?!localhost|127\.0\.0\.1)[^\s"'`]+/i],
];

/** Low-entropy settings such as "invite" would match ordinary code. */
const isSecretValue = (name: string, v: string) => v.length >= 12 && name !== "ACCESS_MODE" && name !== "BETTER_AUTH_URL";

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
        add(file, line, s.scope === "provider" ? `Your ${s.name}` : `Stored secret ${s.name}`, "vault", s.value);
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
