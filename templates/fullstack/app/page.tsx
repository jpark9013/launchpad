import { requireUser } from "@/lib/auth";
import { Workspace } from "@/components/workspace";

export default async function Home() {
  const user = await requireUser();
  return <Workspace name={user.name} assistant={false} />;
}
