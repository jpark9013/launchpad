# __APP_NAME__

Next.js (App Router) + TypeScript + Tailwind v4, deployed to Vercel by Launchpad.

- `npm run check` is the ship gate: production build, types, and a real boot with HTTP requests. It must pass.
- `next.config.ts` sets the security headers. Fonts, scripts and styles must be self-hosted; the CSP blocks CDNs. Use `next/font/google` for fonts (it downloads them at build time).
- Validate all external input with `zod` on the server.
- Secrets are read from `process.env` on the server only. Never prefix one with `NEXT_PUBLIC_`, never write one to a file. List each variable's name in `.env.example`.
- The app is used mostly from phones: design at 390px first, 44px touch targets, inputs at 16px or larger.
- AI features always run on the visitor's own account, never the owner's. `ai()` and `aiText()` in `lib/ai.ts` do that and throw `AiError` with a message to show. Get `aiConnected()` in a server component and render `<AiConnect connected={…} />` from `components/ai-connect.tsx` until it's true; restyle it to fit. Call `ai()` only from a server action or a route handler that the page fetches, in answer to something the visitor just did; it refuses during page rendering, on a schedule or from another site. Never ask for, read, log or store a visitor's AI key, and don't touch `lib/ai-key.ts`. Everything that doesn't need AI must work without signing in. Don't add another AI library, an AI key or a fallback: Launchpad refuses to deploy an app that has one, and resets `lib/ai.ts`, `lib/ai-key.ts` and `app/api/ai`.
