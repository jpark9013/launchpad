---
name: fast-and-light
description: Finding and removing wasted CPU, memory, network and battery in a web app. Read when something is slow, janky or heavy, and before adding anything that runs all the time.
---

# Fast and light

Measure first, then change the biggest thing, then measure again.

## CPU
- A `requestAnimationFrame` loop, interval or poll with nothing to do is a bug. Start it when needed and stop it when hidden (`visibilitychange`, `IntersectionObserver`).
- React: keep state close to where it's used, split a context that changes often, give long lists stable keys and virtualize them, `useDeferredValue` for search boxes. `memo` last.
- Over about 10 ms of work goes to a worker, or in slices.
- Animate `transform` and `opacity` only. Read layout first and write after.

## Memory
- What leaks: listeners, timers, observers, sockets, object URLs, WebGL resources, and caches without a limit. Each needs its clean-up in the same effect.
- To check: do the thing twenty times, go back, and count what's left.

## Network
- Server components by default, `next/dynamic` for heavy parts, `next/image`, and no large package for one function.
- Fetch side by side, not one after another. Cache with a time or a tag, and never cache one person's data for another.
- In the database: an index for every filter and sort in use, `limit` on every list, no query inside a loop.
