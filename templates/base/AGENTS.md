# __APP_NAME__

Next.js (App Router) + TypeScript + Tailwind v4, deployed to Vercel by Launchpad.

- `npm run check` is the ship gate: production build, types, and a real boot with HTTP requests. It must pass.
- `next.config.ts` sets the security headers. Fonts, scripts and styles must be self-hosted; the CSP blocks CDNs. Use `next/font/google` for fonts (it downloads them at build time).
- Validate all external input with `zod` on the server.
- Secrets are read from `process.env` on the server only. Never prefix one with `NEXT_PUBLIC_`, never write one to a file. List each variable's name in `.env.example`.
- The app is used mostly from phones: design at 390px first, 44px touch targets, inputs at 16px or larger.
- `common/` holds pieces from the person's common library, shared by all their apps. Each says what it is in its `piece.json`. Keep them free of anything particular to this app; Launchpad carries improvements to the other apps.
- Only add components used by a feature. Skip AI sign-in for games with computer opponents, local simulations and apps that don't call an AI service. For an actual AI request, import `ai()` or `aiText()` from `@/lib/ai` in a server action or route handler. Launchpad supplies that module before checking. Get `aiAccess()` on the server and show `<AiConnect access={…} />` from `@/components/ai-connect` beside the AI feature only. Visitors sign in with their own ChatGPT or OpenRouter account. Use `aiReady()` to check access: it's also true for someone with free uses left, which the owner may have switched on in Launchpad, so call `router.refresh()` after each use to keep the count right. Only answer what the visitor just asked, handle `AiError`, and never ask for, read, log or store their key. Don't edit the managed helpers or add another AI client.
