---
name: debugging
description: Finding the cause of a bug, crash, failed deploy or wrong result, step by step. Read before fixing anything whose cause isn't certain.
---

# Finding the cause

1. Say what should happen, what happens, and where the two part. Read the whole error and the first line of the trace that's in the app's own code.
2. Make it happen: the smallest command, test or input that shows it. If that isn't possible here, find the line that can produce exactly this message.
3. Look at what changed. The files from the last requests are the first suspects.
4. List two or three possible causes and find the one observation that tells them apart. Don't edit yet.
5. Follow the wrong value back to where it was first wrong. Fix it there, not where it hurts.
6. Search for the same mistake elsewhere, and for code that relied on it.
7. Leave a test that fails without the fix. Take out what you added to look.

Works here but not online: a missing environment variable, a file that isn't in the build, upper and lower case in a file name, the address or port it listens on, a package only in `devDependencies`, server time zone, a function's time limit.

Only sometimes: two things finishing in another order, state shared between requests, a cache, an effect that ran after unmount, a double click.

Slow or heavy: use the `fast-and-light` skill. Looks wrong in a game: check colliders against meshes, units, and work that depends on the frame rate.

If two fixes didn't work, the idea was wrong. Go back to step 2 instead of adding a third.
