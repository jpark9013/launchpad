import { bigint, boolean, customType, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";

/* ---------- Auth and rate limiting. Managed by lib/auth.ts and lib/guard.ts; leave as is. ---------- */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  /** Joined through a link with only a name. */
  isAnonymous: boolean("is_anonymous").default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const actionLimit = pgTable("action_limit", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});

/* ---------- Groups and what's in them. lib/groups.ts looks after these. What an app keeps goes into data/kinds.ts, and needs no table here. ---------- */

const bytes = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const space = pgTable("space", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Goes up with every change, so that a device can ask for what's new since it last looked. */
  version: bigint("version", { mode: "number" }).notNull().default(0),
  /** Whoever has the link can join. A new one ends the old one. */
  invite: text("invite").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const member = pgTable("member", {
  spaceId: text("space_id").notNull().references(() => space.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner", "member"] }).notNull().default("member"),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** Kept after someone leaves, so that what they did still has a name. It gives no access. */
  leftAt: timestamp("left_at", { withTimezone: true }),
}, (t) => [primaryKey({ columns: [t.spaceId, t.userId] }), index("member_user_idx").on(t.userId)]);

export const thing = pgTable("thing", {
  spaceId: text("space_id").notNull().references(() => space.id, { onDelete: "cascade" }),
  id: text("id").notNull(),
  kind: text("kind").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  by: text("by").notNull(),
  at: bigint("at", { mode: "number" }).notNull(),
  edited: bigint("edited", { mode: "number" }).notNull(),
  gone: boolean("gone").notNull().default(false),
  version: bigint("version", { mode: "number" }).notNull(),
}, (t) => [primaryKey({ columns: [t.spaceId, t.id] }), index("thing_new_idx").on(t.spaceId, t.version)]);

/** What happened, for the activity list and for earlier versions. */
export const event = pgTable("event", {
  id: serial("id").primaryKey(),
  spaceId: text("space_id").notNull().references(() => space.id, { onDelete: "cascade" }),
  thingId: text("thing_id").notNull(),
  kind: text("kind").notNull(),
  by: text("by").notNull(),
  at: bigint("at", { mode: "number" }).notNull(),
  act: text("act", { enum: ["added", "changed", "removed", "restored"] }).notNull(),
  /** The fields that changed, as they were, as they became, and enough of the rest to say what it was about. */
  was: jsonb("was").$type<Record<string, unknown>>().notNull(),
  set: jsonb("set").$type<Record<string, unknown>>().notNull(),
  now: jsonb("now").$type<Record<string, unknown>>().notNull(),
}, (t) => [index("event_space_idx").on(t.spaceId, t.id), index("event_thing_idx").on(t.spaceId, t.thingId)]);

export const photo = pgTable("photo", {
  spaceId: text("space_id").notNull().references(() => space.id, { onDelete: "cascade" }),
  id: text("id").notNull(),
  by: text("by").notNull(),
  size: integer("size").notNull(),
  /** Here only while there's no store for files (common/files). */
  file: bytes("file"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.spaceId, t.id] })]);

/** A phone or computer that gets notifications. */
export const device = pgTable("device", {
  endpoint: text("endpoint").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("device_user_idx").on(t.userId)]);

/** What someone wants to hear about in a group. */
export const alert = pgTable("alert", {
  spaceId: text("space_id").notNull().references(() => space.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  changes: boolean("changes").notNull().default(true),
  /** The hour, where they are, to hear what's due that day. Null for never. */
  remindHour: integer("remind_hour"),
  zone: text("zone").notNull().default("UTC"),
  toldAt: timestamp("told_at", { withTimezone: true }),
  remindedOn: text("reminded_on"),
}, (t) => [primaryKey({ columns: [t.spaceId, t.userId] })]);
