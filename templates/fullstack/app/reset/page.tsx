import { notFound } from "next/navigation";
import { ResetForm } from "@/components/reset-form";
import { canMail } from "@/lib/mail";

export const dynamic = "force-dynamic";
export const metadata = { title: "New password", robots: { index: false } };

/** Asks for an address first. The link in the email comes back here with a token. */
export default async function Reset({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  if (!canMail) notFound();
  const { token, error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">{token ? "Choose a new password" : "Forgot your password?"}</h1>
      <ResetForm token={token} expired={Boolean(error)} />
    </main>
  );
}
