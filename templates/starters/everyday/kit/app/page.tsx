import { Home } from "@/features/home";
import { Session } from "@/features/session";

/** The same page for everyone, so it also opens without a connection. What's in it comes from the device, and then from the server. */
export default function Page() {
  return <Session><Home /></Session>;
}
