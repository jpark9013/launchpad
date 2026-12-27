import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "Create an account" };
export const dynamic = "force-dynamic";

export default function SignUp() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">Create your __APP_NAME__ account</h1>
      <AuthForm mode="sign-up" needsInvite={process.env.ACCESS_MODE !== "open"} google={Boolean(process.env.SIGN_IN_URL)} />
    </main>
  );
}
