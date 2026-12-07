"use server";

import { requireViewer } from "@/lib/auth/session";
import { applyToCover, startPayoutOnboarding, withdrawApplication } from "@/lib/bookings/service";
import { attempt, field } from "./helpers";

export async function applyAction(formData: FormData) {
  const viewer = await requireViewer("instructor");
  await attempt("/instructor", async () => {
    await applyToCover(viewer, field(formData, "coverId"), field(formData, "message"));
    return "Application sent. The studio will be in touch if they confirm you.";
  });
}

export async function withdrawAction(formData: FormData) {
  const viewer = await requireViewer("instructor");
  await attempt("/instructor", async () => {
    await withdrawApplication(viewer, field(formData, "applicationId"));
    return "Application withdrawn.";
  });
}

export async function setupPayoutsAction() {
  const viewer = await requireViewer("instructor");
  await attempt("/instructor", async () => ({ redirectTo: await startPayoutOnboarding(viewer) }));
}
