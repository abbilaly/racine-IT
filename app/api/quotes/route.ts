import { NextResponse } from "next/server";
import { QuoteRequestError, createQuoteRequest } from "@/lib/server/quote-requests";
import { RATE_LIMITS, checkRateLimit, rateLimitResponse } from "@/lib/server/rate-limit";

/**
 * POST /api/quotes — public B2B quote request.
 *
 * Each accepted request creates a quotation for the sales team, so the same
 * throttle that protects checkout applies here: unthrottled intake is an abuse
 * vector and a spam vector for the shared database.
 */
export async function POST(request: Request) {
  const limit = checkRateLimit(request, RATE_LIMITS.quoteRequest);
  if (!limit.ok) return rateLimitResponse(limit);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The request body must be JSON." }, { status: 400 });
  }

  try {
    const quote = await createQuoteRequest(body);
    return NextResponse.json(quote, { status: 201 });
  } catch (error) {
    if (error instanceof QuoteRequestError) {
      return NextResponse.json(
        { error: error.message, outcome: error.outcome },
        { status: error.status }
      );
    }
    console.error("Failed to create quote request", error);
    return NextResponse.json(
      { error: "We could not save your request. Please try again.", outcome: "not_created" },
      { status: 500 }
    );
  }
}
