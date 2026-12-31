import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import type { Media, Message } from "../files.ts";
import { killTree, OS } from "../platform.ts";
import { redact } from "../scan.ts";
import { AgentError, arrival, MAX_TURNS, opening, type Session, type SessionOptions } from "./index.ts";
import { answered, type Door, listen, type Seat, seats, shown, type Tool } from "./door.ts";
import { callTool, toolsFor } from "./tools.ts";

/**
 * Claude and Google plans can only be used through those companies' own programs, which sign in
 * by themselves. Launchpad never sees the sign-in. The program runs with its own tools switched
 * off, in an empty folder, and gets Launchpad's instead: the same ones, with the same limits,
 * that every other model has. It reaches them here, over MCP, with a secret made for that turn.
 */
const LOOK = "view_attachments";

/** A model that works through another company's program. What differs between them is `turn`. */
export abstract class ProgramSession implements Session {
  o: SessionOptions;
  /** The program's own name for this conversation, once it has one. */
  protected thread: string | null = null;
  constructor(o: SessionOptions) {
    this.o = o;
  }
  /** Runs the program once and gives back its last words. `media` is what it can't be handed directly. */
  protected abstract turn(message: Message, door: Door): Promise<string>;
  /** Whether pictures go in with the prompt. Otherwise the model gets a tool to look at them. */
  protected abstract readonly direct: boolean;

  async send(prompt: string) {
    const { o } = this;
    let held: Media[] = [];
    let show: Media[] = [];
    let steps = 0;
    let last: Promise<unknown> = Promise.resolve();
    const look: Tool = { name: LOOK, description: "Look at the pictures and PDFs attached to the request.", parameters: { type: "object", properties: {} } };
    const run = async (name: string, input: unknown) => {
      o.signal.throwIfAborted();
      if (name === LOOK && show.length) return { content: show.map(shown), isError: false };
      if (++steps > MAX_TURNS * 2) return { content: [{ type: "text" as const, text: "That's more steps than one request gets, so no more tools run. Say what's done and what's left." }], isError: true };
      const { content, isError } = answered(await callTool(name, input, o));
      const more = arrival(o);
      if (more) {
        content.push({ type: "text", text: `The person added this while you were working:\n\n${more.text}` }, ...more.media.filter((m) => m.type.startsWith("image/")).map(shown));
        held.push(...more.media.filter((m) => !m.type.startsWith("image/")));
      }
      return { content, isError };
    };
    const seat: Seat = {
      get tools() {
        return [...toolsFor(o), ...(show.length ? [look] : [])] as Tool[];
      },
      // One at a time, as for every other model: two edits to one file mustn't cross.
      call: (name, input) => {
        const next = last.then(() => run(name, input));
        last = next.catch(() => {});
        return next;
      },
    };
    const token = randomBytes(32).toString("hex");
    seats.set(token, seat);
    try {
      const url = `http://127.0.0.1:${await listen()}/mcp`;
      let message = opening(o, prompt, !this.thread);
      for (;;) {
        show = this.direct ? [] : message.media;
        if (show.length) message = { ...message, text: `${message.text}\n\nCall ${LOOK} to see the attached pictures and PDFs.` };
        const reply = await this.turn(message, { url, token, tools: seat.tools.map((t) => t.name) });
        o.signal.throwIfAborted();
        const more = arrival(o);
        if (!more && !held.length) return reply;
        message = { text: more?.text ?? "Here is what the person attached a moment ago.", media: [...held, ...(more?.media ?? [])] };
        held = [];
      }
    } finally {
      seats.delete(token);
    }
  }
}

/** Runs a program that answers with one JSON object per line. */
export async function runProgram<E>([file, ...first]: [string, ...string[]], args: string[], o: { cwd: string; env: Record<string, string>; input: string; signal?: AbortSignal; onEvent: (e: E) => void }) {
  o.signal?.throwIfAborted();
  const child = spawn(file, [...first, ...args], { cwd: o.cwd, env: o.env, detached: OS !== "windows", windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const stop = () => killTree(child);
  o.signal?.addEventListener("abort", stop, { once: true });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
  const exit = new Promise<number | null>((resolve, reject) => (child.on("error", reject), child.on("close", resolve)));
  exit.catch(() => {}); // awaited below
  child.stdin.on("error", () => {});
  child.stdin.end(o.input);
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      let e: E;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      o.onEvent(e);
    }
    const code = await exit;
    o.signal?.throwIfAborted();
    return { code, stderr: redact(stderr.trim()) };
  } catch (e) {
    stop();
    o.signal?.throwIfAborted();
    throw e;
  } finally {
    o.signal?.removeEventListener("abort", stop);
  }
}
export const failed = (what: string, said: string) => new AgentError(redact(said).slice(0, 600) || `${what} stopped without an answer.`);
