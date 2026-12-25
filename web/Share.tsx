import { useEffect, useState } from "react";
import { api, host } from "./api.ts";

export function Share({ repoId, url }: { repoId: string; url: string }) {
  const [s, setS] = useState<{ url: string; invite: boolean; qr: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api<typeof s>("GET", `/api/repos/${repoId}/share`).then(setS, () => {});
  }, [repoId, url]);
  return (
    <section className="flex flex-wrap items-center gap-5 rounded-lg border border-line bg-panel p-4" aria-label="Open the app">
      {s?.qr && <img src={s.qr} alt="QR code that opens the app" className="size-36 rounded bg-white" />}
      <div className="min-w-0 flex-1 basis-60">
        <a href={url} target="_blank" rel="noreferrer" className="link text-lg font-semibold break-all">{host(url)}</a>
        <p className="mt-1 max-w-prose text-soft">
          {s?.invite ? "Scan to open it on your phone and create an account. The code includes the invite, so share it only with people you want to let in." : "Scan to open it on your phone. Anyone with the address can use it."}
        </p>
        {s && <button className="btn mt-3" onClick={() => void navigator.clipboard.writeText(s.url).then(() => setCopied(true))}>{copied ? "Copied" : s.invite ? "Copy invite link" : "Copy link"}</button>}
      </div>
    </section>
  );
}
