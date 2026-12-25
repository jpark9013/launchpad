import { every, start, store } from "./service.ts";

// LAUNCHPAD_PLACEHOLDER: replace this job with the real work.
every("Heartbeat", "1m", async () => {
  const beats = store.get("beats", 0) + 1;
  store.set("beats", beats);
  return `${beats} so far`;
});

start();
