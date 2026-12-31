import "server-only";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { del, get, put } from "@vercel/blob";

/**
 * Files people add, in a private store of this app's own, which Launchpad makes at Ship. There's no
 * public address for any of them: a route of the app checks who's asking, then answers with openFile().
 * The free plan holds 1 GB for all of the owner's apps and locks the store for 30 days when it's
 * over, so make pictures small in the browser first, and set a limit per person or group.
 */
const online = Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
/** False only in an app that's online without its store. */
export const canStore = online || !process.env.VERCEL;

const HERE = path.join(/* turbopackIgnore: true */ process.cwd(), ".data/files");
/** Names are made by the app, such as `${groupId}/${id}.jpg`, never taken from the person's file. */
const safe = (name: string) => { if (!/^[\w-]+(\/[\w-]+)*(\.\w{1,8})?$/.test(name)) throw new Error("That name can't be used for a file."); return name; };
const at = (name: string) => path.join(HERE, encodeURIComponent(safe(name)));

export async function saveFile(name: string, bytes: Uint8Array, type: string) {
  if (online) return void (await put(safe(name), Buffer.from(bytes), { access: "private", contentType: type, allowOverwrite: true }));
  await mkdir(HERE, { recursive: true });
  await writeFile(at(name), bytes);
  await writeFile(`${at(name)}.type`, type);
}

export async function openFile(name: string): Promise<{ body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>; type: string } | null> {
  if (online) {
    const r = await get(safe(name), { access: "private" });
    return r?.statusCode === 200 ? { body: r.stream, type: r.blob.contentType } : null;
  }
  try {
    return { body: new Uint8Array(await readFile(at(name))), type: await readFile(`${at(name)}.type`, "utf8") };
  } catch {
    return null;
  }
}

/** Never throws: something left behind in the store is better than a delete that fails. */
export async function removeFiles(names: string[]) {
  if (!names.length) return;
  try {
    if (online) for (let i = 0; i < names.length; i += 500) await del(names.slice(i, i + 500).map(safe));
    else await Promise.all(names.flatMap((n) => [at(n), `${at(n)}.type`]).map((f) => rm(f, { force: true })));
  } catch (e) {
    console.error("Couldn't remove files:", (e as Error).name);
  }
}
