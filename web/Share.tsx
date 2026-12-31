import { copy } from "./native.ts";
import { useEffect, useState } from "react";
import { api, host, useAction } from "./api.ts";
import { Err } from "./bits.tsx";

/** The app's address, and a code to open it on a phone. */
export function Share({ repoId, url }: { repoId: string; url: string }) {
  const [s, setS] = useState<{ url: string; invite: boolean; qr: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const { error, act } = useAction();
  useEffect(() => {
    api<typeof s>("GET", `/api/repos/${repoId}/share`).then(setS, () => {});
  }, [repoId, url]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-4 rounded-lg border border-line bg-panel p-4" aria-label="Open the app">
      {/* Its place is kept while it loads, so that nothing below moves. */}
      <div className="size-32 shrink-0 overflow-hidden rounded bg-sunk">{s?.qr && <img src={s.qr} alt="QR code that opens the app" className="size-full" />}</div>
      <div className="min-w-0 flex-1 basis-60">
        <a href={url} target="_blank" rel="noreferrer" className="link text-lg font-semibold break-all">{host(url)}</a>
        <p className="mt-1 max-w-prose text-soft">
          {s?.invite ? "Scan to open it on your phone and create an account. The code includes the invite, so share it only with people you want to let in." : "Scan to open it on your phone. Anyone with the address can use it."}
        </p>
        <button className="btn mt-3" disabled={!s?.url} onClick={() => void act(async () => (await copy(s!.url), setCopied(true)))}><span aria-live="polite">{copied ? "Copied" : s?.invite ? "Copy invite link" : "Copy link"}</span></button>
        <Err>{error && "The browser didn't allow copying. Select the address and copy it by hand."}</Err>
      </div>
    </section>
  );
}
