import type { Metadata } from "next";
import { Join } from "@/features/join";
import { app } from "@/lib/app";

// What a message shows of the link. It doesn't say which group: whoever sees the message may not be meant to know.
export const metadata: Metadata = { title: `Join a ${app.group} on ${app.name}`, description: app.about, robots: { index: false } };
export default function Page() { return <Join google={Boolean(process.env.SIGN_IN_URL)} />; }
export const dynamic = "force-dynamic";
