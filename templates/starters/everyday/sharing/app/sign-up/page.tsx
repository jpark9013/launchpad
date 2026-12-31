import { AuthForm } from "@/components/auth-form";
import { getUser } from "@/lib/auth";

export const metadata = { title: "Create an account" };
export const dynamic = "force-dynamic";
export default async function SignUp() {
  const user = await getUser(), guest = user?.isAnonymous ? user.name : undefined;
  return <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-7 px-6 py-10"><h1 className="text-4xl">{guest ? "Keep your place" : "Create your account"}</h1><AuthForm mode="sign-up" name={guest} needsInvite={process.env.ACCESS_MODE !== "open"} google={Boolean(process.env.SIGN_IN_URL)} /></main>;
}
