import { handleEsignWebhook } from "@/lib/esign/webhook";

export async function POST(request: Request) {
  const result = await handleEsignWebhook(await request.text(), request.headers.get("x-docusign-signature-1"));
  return Response.json({ outcome: result.outcome, detail: result.detail }, { status: result.status });
}
