import { redirect } from "next/navigation";
import { homePathFor, requireViewer } from "@/lib/auth/session";

export default async function ContinuePage() {
  const viewer = await requireViewer();
  redirect(homePathFor(viewer.accountType));
}
