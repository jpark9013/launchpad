import "server-only";
import { timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { db, schema } from "@/db";
import { canMail, sendMail } from "./mail";

const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const inviteOnly = process.env.ACCESS_MODE !== "open";

/** Signing in with Google or Discord goes through one endpoint that all of the owner's apps share. Launchpad sets these four when it's on. */
const { SIGN_IN_URL, SIGN_IN_ID, SIGN_IN_SECRET, SIGN_IN_WITH = "google" } = process.env;
export const ways = SIGN_IN_URL && SIGN_IN_ID ? (["google", "discord"] as const).filter((w) => SIGN_IN_WITH.split(",").includes(w)) : [];
const providers = ways.map((providerId) => ({
  providerId,
  clientId: SIGN_IN_ID!,
  clientSecret: SIGN_IN_SECRET,
  authorizationUrl: `${SIGN_IN_URL}/api/authorize`,
  tokenUrl: `${SIGN_IN_URL}/api/token`,
  userInfoUrl: `${SIGN_IN_URL}/api/user`,
  // With invites, only the sign-up page may make an account, once the hook below has checked the code.
  disableImplicitSignUp: inviteOnly,
}));

function sameCode(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL ?? (production ? `https://${production}` : "http://localhost:3000"),
  secret: process.env.BETTER_AUTH_SECRET ?? (process.env.VERCEL ? undefined : "local-development-only-secret-0000"),
  database: drizzleAdapter(db, { provider: "pg", schema }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    maxPasswordLength: 128,
    // Sent once the page has its answer, which is the same and as quick whether or not there's such an account.
    ...(canMail && { sendResetPassword: async ({ user, url }: { user: { email: string }; url: string }) => after(() => sendMail(user.email, { kind: "reset", link: url }).catch(() => {})) }),
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
  },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 3600, max: 5 },
      "/request-password-reset": { window: 3600, max: 5 },
    },
  },
  advanced: { ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-forwarded-for"] } },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const joining = ctx.path === "/sign-up/email" || (ctx.path === "/sign-in/social" && ctx.body?.requestSignUp);
      if (!joining) return;
      // Hidden field on the form: people leave it empty, form-filling bots do not.
      if (ctx.headers?.get("x-form-extra")) throw new APIError("FORBIDDEN", { message: "Sign-up was refused." });
      if (!inviteOnly) return;
      const expected = process.env.INVITE_CODE;
      if (!expected || !sameCode(ctx.headers?.get("x-invite-code") ?? "", expected)) {
        throw new APIError("FORBIDDEN", { message: "That invite code isn't right." });
      }
    }),
  },
  plugins: [genericOAuth({ config: providers }), nextCookies()],
});

export async function getUser() {
  return (await auth.api.getSession({ headers: await headers() }))?.user ?? null;
}

/** For pages and server actions: returns the signed-in user or sends the visitor to sign in. */
export async function requireUser() {
  const user = await getUser();
  if (!user) redirect("/sign-in");
  return user;
}
