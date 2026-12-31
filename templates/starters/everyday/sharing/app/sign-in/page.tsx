import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";
export default function SignIn() {
  return <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-7 px-6 py-10"><h1 className="text-4xl">Welcome back</h1><AuthForm mode="sign-in" google={Boolean(process.env.SIGN_IN_URL)} /></main>;
}
