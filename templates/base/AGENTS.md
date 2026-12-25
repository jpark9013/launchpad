# __APP_NAME__

Next.js (App Router) + TypeScript + Tailwind v4, deployed to Vercel by Launchpad.

- `npm run check` is the ship gate: production build, types, and a real boot with HTTP requests. It must pass.
- `next.config.ts` sets the security headers. Fonts, scripts and styles must be self-hosted; the CSP blocks CDNs. Use `next/font/google` for fonts (it downloads them at build time).
- Validate all external input with `zod` on the server.
- Secrets are read from `process.env` on the server only. Never prefix one with `NEXT_PUBLIC_`, never write one to a file. List each variable's name in `.env.example`.
- The app is used mostly from phones: design at 390px first, 44px touch targets, inputs at 16px or larger.
