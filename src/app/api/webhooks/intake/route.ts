import { handleIntakeWebhook } from "@/lib/intake/tally";

export async function POST(request: Request) {
  const result = await handleIntakeWebhook(await request.text(), request.headers.get("tally-signature"));
  return Response.json({ outcome: result.outcome, detail: result.detail }, { status: result.status });
}
