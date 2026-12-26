import { execFileSync, spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { WEB } from "./config.ts";
import { db } from "./db.ts";
import { OS } from "./platform.ts";

/**
 * Secrets are AES-256-GCM encrypted in SQLite; the key is in the macOS Keychain, or on Windows and Linux in the
 * credential store the desktop app unlocks.
 * Scope and name are authenticated, so a row copied to another repo's scope won't decrypt.
 */
/** The desktop app unlocks the key and sends it down stdin, where other programs can't see it. */
const fromDesktop = process.env.LAUNCHPAD_KEY_STDIN ? Buffer.from(readFileSync(0, "utf8").trim(), "hex") : null;
if (fromDesktop && fromDesktop.length !== 32) throw new Error("The desktop app sent an unusable key.");

const SERVICE = "launchpad-master-key";

function masterKey(): Buffer {
  if (process.env.LAUNCHPAD_MASTER_KEY) {
    const given = Buffer.from(process.env.LAUNCHPAD_MASTER_KEY, "hex");
    if (given.length !== 32) throw new Error("LAUNCHPAD_MASTER_KEY must be 64 hexadecimal characters.");
    return given;
  }
  if (fromDesktop) return fromDesktop;
  if (OS !== "mac") throw new Error("Start Launchpad from its desktop app, which keeps the encryption key in this computer's own credential store.");
  const found = spawnSync("/usr/bin/security", ["find-generic-password", "-a", "launchpad", "-s", SERVICE, "-w"], { encoding: "utf8" });
  if (found.status === 0) return Buffer.from(found.stdout.trim(), "hex");
  // 44 = not found. Anything else (locked, denied) must not silently mint a new key over old data.
  if (found.status !== 44) throw new Error(`Keychain is unavailable: ${found.stderr.trim()}`);
  if (db.prepare("select 1 from secrets limit 1").get()) {
    throw new Error("Saved secrets exist but their Keychain key is gone. Restore the 'launchpad-master-key' item, or delete ~/.launchpad to start over.");
  }
  const key = randomBytes(32).toString("hex");
  // Via stdin, so the key never appears in the process list.
  execFileSync("/usr/bin/security", ["-i"], { input: `add-generic-password -a launchpad -s ${SERVICE} -w ${key}\n` });
  return Buffer.from(key, "hex");
}

let key: Buffer | undefined;
const getKey = () => (key ??= masterKey());
if (WEB) {
  getKey();
  delete process.env.LAUNCHPAD_MASTER_KEY; // so no tool started from here gets it
}

export type Scope = "provider" | "mcp" | `repo:${string}`;
const aad = (scope: string, name: string) => Buffer.from(JSON.stringify([scope, name]));

export const vault = {
  set(scope: Scope, name: string, value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", getKey(), iv).setAAD(aad(scope, name));
    const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const blob = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    db.prepare("insert into secrets values (?, ?, ?, ?) on conflict(scope, name) do update set blob = excluded.blob, updated_at = excluded.updated_at").run(scope, name, blob, Date.now());
  },
  get(scope: Scope, name: string): string | null {
    const row = db.prepare("select blob from secrets where scope = ? and name = ?").get(scope, name) as { blob: string } | undefined;
    if (!row) return null;
    const raw = Buffer.from(row.blob, "base64");
    const d = createDecipheriv("aes-256-gcm", getKey(), raw.subarray(0, 12)).setAAD(aad(scope, name)).setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  },
  has: (scope: Scope, name: string) => Boolean(db.prepare("select 1 from secrets where scope = ? and name = ?").get(scope, name)),
  delete: (scope: Scope, name: string) => void db.prepare("delete from secrets where scope = ? and name = ?").run(scope, name),
  names: (scope: Scope) => (db.prepare("select name from secrets where scope = ? order by name").all(scope) as { name: string }[]).map((r) => r.name),
  /** Every stored value, for the leak scanner and log redaction. Never leaves the server. */
  everything(): { scope: string; name: string; value: string }[] {
    const rows = db.prepare("select scope, name from secrets").all() as { scope: Scope; name: string }[];
    return rows.map((r) => ({ ...r, value: vault.get(r.scope, r.name)! }));
  },
};
