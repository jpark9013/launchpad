/** Shapes of well-known keys. On its own so the commit hook can use it without opening the vault. */
export const patterns: [string, RegExp][] = [
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI key", /sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}/],
  ["Google API key", /AIza[A-Za-z0-9_-]{35}/],
  ["Google client secret", /GOCSPX-[A-Za-z0-9_-]{28}/],
  ["GitHub token", /(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["Vercel token", /vc[a-z]_[A-Za-z0-9]{24,}/],
  ["Fly.io token", /\bfm(?:1[ar]|2)_[A-Za-z0-9+/=_-]{40,}/],
  ["Neon key", /napi_[a-z0-9]{40,}/],
  ["Supabase secret", /(?:sbp_[a-f0-9]{40}|sb_secret_[A-Za-z0-9_-]{20,})/],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["Stripe live key", /\b[rs]k_live_[A-Za-z0-9]{20,}/],
  ["Slack token", /xox[abprs]-[A-Za-z0-9-]{20,}/],
  ["Private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["Database URL with a password", /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?):\/\/[^\s:@/"'`$<{]+:(?!password|pass\b|postgres@|example|\*|<|\$)[^\s@"'`$<{]{8,}@(?!localhost|127\.0\.0\.1)[^\s"'`]+/i],
];
