import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { HOST } from "./config.ts";
import { redact } from "./scan.ts";

/** An address on this computer for one sign-in page to come back to, so nothing has to be copied. */
export interface Callback { url: string; state: string; /** Set once it has gone wrong. */ error?: string; stop: () => void }

export async function callback(o: { from: string; /** Does something with the answer. What it throws is shown to the person. */ take: (answer: URLSearchParams) => Promise<unknown>; done: string }): Promise<Callback> {
  const state = randomBytes(32).toString("base64url");
  const server = createServer((q, s) => {
    const url = new URL(q.url ?? "/", "http://localhost");
    const say = (status: number, text: string) => s.writeHead(status, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end(text);
    if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) return void say(404, "Not found.");
    back.stop();
    o.take(url.searchParams).then(
      () => say(200, `${o.done} You can close this tab and go back to Launchpad.`),
      (e: Error) => say(400, (back.error = redact(e.message))),
    );
  });
  await new Promise<void>((ok, bad) => server.once("error", bad).listen(0, HOST, ok));
  const timer = setTimeout(() => ((back.error = `${o.from}'s page wasn't finished in time. Try again.`), back.stop()), 10 * 60_000).unref();
  const back: Callback = { url: `http://localhost:${(server.address() as AddressInfo).port}/callback`, state, stop: () => (clearTimeout(timer), void server.close()) };
  return back;
}
