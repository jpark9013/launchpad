import { AuthForm } from "@/components/auth-form";
import { ways } from "@/lib/auth";
import { canMail } from "@/lib/mail";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default function SignIn() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">Sign in to __APP_NAME__</h1>
      <AuthForm mode="sign-in" ways={ways} canReset={canMail} />
    </main>
  );
}
