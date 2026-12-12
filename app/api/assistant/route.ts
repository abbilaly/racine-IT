import { NextResponse } from "next/server";
import { askAssistant } from "@/lib/server/assistant";
import { RATE_LIMITS, checkRateLimit, rateLimitResponse } from "@/lib/server/rate-limit";

/**
 * POST /api/assistant — catalogue-grounded shopping assistant.
 *
 * With no `OPENAI_API_KEY` secret the answer is produced deterministically from
 * the catalogue and the response says so (`mode: "catalogue"`); the storefront
 * keeps working with no external service configured.
 */
export async function POST(request: Request) {
  const limit = checkRateLimit(request, RATE_LIMITS.assistant);
  if (!limit.ok) return rateLimitResponse(limit);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The request body must be JSON." }, { status: 400 });
  }

  const question = (body as { question?: unknown } | null)?.question;

  try {
    const result = await askAssistant(question);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    console.error("Assistant failed", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: "The assistant is unavailable right now. Please browse the shop or contact us." },
      { status: 503 }
    );
  }
}
