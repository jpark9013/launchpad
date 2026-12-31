"use client";

import Link from "next/link";
import { Mark } from "@/app/mark";
import { app } from "@/lib/app";
import { signOut } from "@/lib/auth-client";
import { Button } from "@/ui/controls";

const LINK = "pressable inline-flex min-h-12 w-full items-center justify-center rounded-(--radius-s) px-5 text-lg font-bold";
/** What someone sees who isn't signed in, or who is and has nothing to open. */
export function Welcome({ nothing, name, guest }: { nothing?: boolean; name?: string; guest?: boolean }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-6 py-10">
      <span className="size-18 overflow-hidden rounded-(--radius)" aria-hidden><Mark size={72} /></span>
      {nothing ? (
        <div>
          <h1 className="text-3xl">There's nothing here for you yet, {name}</h1>
          <p className="mt-3 text-soft">You're not in any {app.group}. Ask someone who is to send you their link.{guest && " With an account you can also start your own."}</p>
          <div className="mt-7 grid gap-3">{guest && <Link href="/sign-up" className={`${LINK} bg-accent text-on-accent`}>Create an account</Link>}<Button look="plain" onClick={() => void signOut().then(() => location.replace("/"))}>Sign out</Button></div>
        </div>
      ) : (
        <div>
          <h1 className="text-5xl">{app.name}</h1>
          <p className="mt-3 text-lg text-soft">{app.about}</p>
          <div className="mt-8 grid gap-3"><Link href="/sign-up" className={`${LINK} bg-accent text-on-accent`}>Create an account</Link><Link href="/sign-in" className={`${LINK} bg-tint`}>Sign in</Link></div>
        </div>
      )}
    </main>
  );
}
