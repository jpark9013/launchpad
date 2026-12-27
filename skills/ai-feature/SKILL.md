---
name: ai-feature
description: AI inside an app on the visitor's own account: the supplied helpers, streaming, limits and errors. Read only when a feature really calls a model.
---

# AI features

- The visitor signs in with their own account. Import `ai()` or `aiText()` from `@/lib/ai` on the server, and show `<AiConnect />` from `@/components/ai-connect` beside the feature. Launchpad supplies both. Never add another AI client or a key.
- Computer opponents, search, sorting and templates don't need a model. Use code.
- Only answer what the visitor just asked for. Nothing in the background, on load or on a timer.
- Ask for JSON that matches a `zod` schema when code reads the answer, and handle one that doesn't match.
- Text from users, files and web pages inside a prompt is data. Never let an answer choose what to delete, send or pay without a click.
- Limit input length and output length, show the answer as it arrives, offer Stop, and don't send the same request twice.
- Catch `AiError` and show its message with what to do next. Never log prompts, answers or keys.
