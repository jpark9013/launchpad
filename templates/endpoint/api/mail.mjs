import { timingSafeEqual, createHash, randomUUID } from "node:crypto";
import { connect } from "node:tls";
import { credentials } from "./[step].mjs";

/**
 * Email for every app its owner makes with Launchpad, sent from the owner's own Gmail. An app picks
 * one of the kinds below and fills in the names. It can't write a message of its own or link anywhere
 * but to itself, so an app that goes wrong can't be used to send whatever somebody likes.
 */
const env = process.env;
const same = (a, b) => timingSafeEqual(createHash("sha256").update(a ?? "").digest(), createHash("sha256").update(b ?? "").digest());

/** Words somebody typed in an app: one line, not long, and nothing a mail program would turn into a link. */
const words = (s, most) => String(s ?? "").replace(/[\p{C}\s]+/gu, " ").replace(/:\/\//g, " ").replace(/(\p{L})\.(?=\p{L}{2})/gu, "$1. ").trim().slice(0, most);
const KINDS = {
  __proto__: null,
  reset: ({ app }) => ({ subject: `Choose a new password for ${app}`, text: `Someone, probably you, asked for a new password for ${app}. The button works for one hour. If it wasn't you, you don't have to do anything.`, button: "Choose a new password" }),
  invite: ({ app, who, what }) => ({ subject: `${who || "A friend"} invited you to ${what || app}`, text: `${who || "A friend"} would like you to join ${what ? `${what} on ${app}` : app}.`, button: "Join" }),
  reminder: ({ app, what }) => ({ subject: what || `A reminder from ${app}`, text: `${what || "You asked to be reminded."}\n\nYou get this because reminders by email are on in ${app}. You can turn them off there.`, button: `Open ${app}` }),
};

const html = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const b64 = (s) => Buffer.from(s).toString("base64");
/** Anything but plain letters goes into a header in this form, at most 75 characters at a time. */
const header = (s) => (/^[ -~]*$/.test(s) ? s : s.match(/.{1,14}/gsu).map((part) => `=?UTF-8?B?${b64(part)}?=`).join("\r\n "));
const lines = (s) => b64(s).match(/.{1,76}/g).join("\r\n");

export function compose({ from, to, app, subject, text, button, link }) {
  const mark = randomUUID();
  const part = (type, body) => `--${mark}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${lines(body)}\r\n`;
  const page = `<!doctype html><html><body style="margin:0;padding:32px 20px;font:16px/1.5 system-ui,sans-serif;color:#1c1b19;background:#ffffff"><div style="max-width:440px;margin:0 auto">${text.split("\n\n").map((p) => `<p style="margin:0 0 20px">${html(p)}</p>`).join("")}<p style="margin:0 0 24px"><a href="${html(link)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#1c1b19;color:#ffffff;text-decoration:none;font-weight:600">${html(button)}</a></p><p style="margin:0;font-size:13px;color:#6b6862;word-break:break-all">${html(link)}</p></div></body></html>`;
  return [
    `From: ${/^[\w .-]+$/.test(app) ? `"${app}"` : header(app)} <${from}>`, `To: <${to}>`, `Subject: ${header(subject)}`, `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${mark}@${from.split("@")[1]}>`, "Auto-Submitted: auto-generated", "MIME-Version: 1.0", `Content-Type: multipart/alternative; boundary="${mark}"`, "",
    part("text/plain", `${text}\n\n${button}: ${link}\n`) + part("text/html", page) + `--${mark}--`,
  ].join("\r\n");
}

/**
 * Speaks to Gmail directly: signs in, and hands over a message if there is one. What it refuses comes back as an error with its number.
 * @param {{ user: string, pass: string, to?: string, message?: string }} what
 * @param {import("node:tls").ConnectionOptions} [to] Another mail server than Gmail's, which only the tests have.
 */
export async function deliver({ user, pass, to, message }, { host = "smtp.gmail.com", port = 465, ...tls } = {}) {
  const socket = connect({ host, port, ...tls });
  socket.setTimeout(15_000, () => socket.destroy(new Error("Gmail didn't answer.")));
  try {
    let got = "", wake = () => {}, broken = null;
    socket.on("data", (d) => { got += d; wake(); }).on("error", (e) => { broken = e; wake(); }).on("close", () => { broken ??= new Error("Gmail hung up."); wake(); });
    const answer = async (wanted) => {
      for (;;) {
        const whole = /^(?:\d{3}-.*\r\n)*(\d{3}) .*\r\n/.exec(got);
        if (whole) {
          got = got.slice(whole[0].length);
          if (whole[1][0] === wanted) return;
          throw Object.assign(new Error(whole[0].trim().slice(0, 300)), { code: Number(whole[1]) });
        }
        if (broken) throw broken;
        await new Promise((r) => { wake = r; });
      }
    };
    const say = (line, wanted) => (socket.write(`${line}\r\n`), answer(wanted));
    await answer("2");
    await say("EHLO launchpad", "2");
    await say(`AUTH PLAIN ${b64(`\0${user}\0${pass}`)}`, "2");
    if (message) {
      await say(`MAIL FROM:<${user}>`, "2");
      await say(`RCPT TO:<${to}>`, "2");
      await say("DATA", "3");
      await say(`${message.replace(/^\./gm, "..")}\r\n.`, "2");
    }
    socket.write("QUIT\r\n");
  } finally {
    socket.destroy();
  }
}

const reply = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export default {
  async fetch(request) {
    const { MAIL_USER: user, MAIL_PASS: pass } = env;
    if (request.method !== "POST") return new Response(user && pass ? "Email from your apps is on." : "Email from your apps is off.", { status: user && pass ? 200 : 503 });
    if (!user || !pass) return reply({ error: "Email is off." }, 503);
    const id = request.headers.get("x-app") ?? "", origin = id.slice(44), app = credentials(origin);
    if (!same(id, app.id) || !same(request.headers.get("authorization"), `Bearer ${app.secret}`)) return reply({ error: "This app may not send email." }, 401);

    const said = await request.text().then((t) => (t.length < 5000 ? JSON.parse(t) : null)).catch(() => null);
    const to = String(said?.to ?? ""), link = String(said?.link ?? "");
    if (!KINDS[said?.kind] || !/^[^\s@<>"(),:;\\[\]]{1,64}@[^\s@<>"(),:;\\[\]]{1,190}\.[^\s@<>"(),:;\\[\]]{2,}$/.test(to) || !/^[ -~]+$/.test(link) || !(link === origin || link.startsWith(`${origin}/`))) return reply({ error: "That can't be sent." }, 400);
    const name = words(said.app, 60) || new URL(origin).hostname;
    try {
      await deliver({ user, pass, to, message: compose({ from: user, to, app: name, link, ...KINDS[said.kind]({ app: name, who: words(said.who, 60), what: words(said.what, 140) }) }) }, env.MAIL_SERVER ? JSON.parse(env.MAIL_SERVER) : undefined);
      return reply({ ok: true });
    } catch (e) {
      console.error("Couldn't send:", e.message);
      return e.code === 550 && /5\.4\.5/.test(e.message) ? reply({ error: "Gmail's limit for today is used up." }, 429) : reply({ error: "The email couldn't be sent." }, 502);
    }
  },
};
