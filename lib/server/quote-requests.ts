import { loadCatalog } from "@/lib/server/catalog";
import { getServiceClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { normaliseCurrency } from "@/lib/currency";
import {
  MAX_QUOTE_LINES,
  MAX_QUOTE_QTY,
  RFQ_SOURCE,
  type QuoteItemInput,
  type QuoteRequestInput,
  type QuoteRequestResponse
} from "@/lib/quotes";

/**
 * B2B request-for-quotation intake.
 *
 * Design notes
 * ------------
 * - The request is stored in the SAME `quotations` / `quotation_lines` tables the
 *   admin quotation screens already own, so an inbound request shows up in
 *   `/admin/quotations`, can be priced, emailed, downloaded and converted to an
 *   order with no duplicated workflow. It uses the live conventions already in
 *   place: `source = 'customer'` and an `RFQ-XXXXXXXX` reference.
 * - No schema change was required: the live `quotations` table already has
 *   `source`, `submitted_at`, `company_ice`, `delivery_city`, `internal_notes`,
 *   `tax_rate` and `idempotency_key`, and `store_settings` already has the
 *   company/VAT/whatsapp/quote-validity fields this feature reads.
 * - Prices are never taken from the browser: every line is re-priced from the
 *   server catalogue, exactly like checkout. Stock is NOT reserved and no order
 *   row is created.
 * - The live database defines a `create_quote_request(p_payload jsonb)` RPC, but
 *   its contract is not in this repository's migrations and cannot be verified
 *   from here, so this module writes through the tables directly with explicit
 *   validation instead of guessing an undocumented payload shape.
 */

export type QuoteOutcome = "not_created" | "unknown";

export class QuoteRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly outcome: QuoteOutcome = "not_created"
  ) {
    super(message);
    this.name = "QuoteRequestError";
  }
}

const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * `RFQ-XXXXXXXX` matches the reference convention already present in the live
 * quotations table (an inbound request from before this change carries
 * `RFQ-DA2DA71D`), so operations see one consistent series.
 */
function makeQuoteRef(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = "";
  for (const b of bytes) out += REF_ALPHABET[b % REF_ALPHABET.length];
  return `RFQ-${out}`;
}

function text(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== "string") throw new QuoteRequestError(`${field} is required.`, 400);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new QuoteRequestError(
      `${field} must be between ${min} and ${max} characters.`,
      400
    );
  }
  return trimmed;
}

function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string") throw new QuoteRequestError(`${field} must be text.`, 400);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) {
    throw new QuoteRequestError(`${field} must be at most ${max} characters.`, 400);
  }
  return trimmed;
}

function parseItems(raw: unknown): QuoteItemInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new QuoteRequestError("Add at least one product to your request.", 400);
  }
  if (raw.length > MAX_QUOTE_LINES) {
    throw new QuoteRequestError(
      `A request can contain at most ${MAX_QUOTE_LINES} products.`,
      400
    );
  }

  const merged = new Map<string, number>();
  for (const entry of raw) {
    const slug = typeof entry?.slug === "string" ? entry.slug.trim() : "";
    const qty = entry?.qty;
    if (!slug) throw new QuoteRequestError("A requested line is missing its product.", 400);
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > MAX_QUOTE_QTY) {
      throw new QuoteRequestError(
        `Quantity must be a whole number between 1 and ${MAX_QUOTE_QTY}.`,
        400
      );
    }
    merged.set(slug, Math.min(MAX_QUOTE_QTY, (merged.get(slug) ?? 0) + qty));
  }
  return [...merged].map(([slug, qty]) => ({ slug, qty }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseQuoteRequest(raw: unknown): QuoteRequestInput {
  if (!raw || typeof raw !== "object") {
    throw new QuoteRequestError("Request body must be an object.", 400);
  }
  const body = raw as Record<string, unknown>;

  const email = text(body.email, "Business email", 5, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new QuoteRequestError("Enter a valid business email address.", 400);
  }

  const phone = text(body.phone, "Phone", 5, 40);
  if (!/^[+()\d\s.\-]+$/.test(phone)) {
    throw new QuoteRequestError(
      "Phone may only contain digits, spaces, +, ( ), . and dashes.",
      400
    );
  }
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new QuoteRequestError(
      "Enter a valid phone number with 8–15 digits, including the country or area code.",
      400
    );
  }

  const ice = optionalText(body.ice, "ICE number", 32);
  if (ice && !/^[A-Za-z0-9 .\-/]+$/.test(ice)) {
    throw new QuoteRequestError(
      "The ICE number may only contain letters, digits, spaces, dashes and slashes.",
      400
    );
  }

  const idempotencyKey = body.idempotencyKey;
  if (idempotencyKey != null && idempotencyKey !== "") {
    if (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey)) {
      throw new QuoteRequestError("The request id is invalid.", 400);
    }
  }

  return {
    company: text(body.company, "Company name", 2, 120),
    contactName: text(body.contactName, "Contact name", 1, 80),
    email,
    phone,
    city: text(body.city, "City", 1, 80),
    ice,
    message: optionalText(body.message, "Message", 1200),
    items: parseItems(body.items),
    idempotencyKey:
      typeof idempotencyKey === "string" && UUID.test(idempotencyKey)
        ? idempotencyKey
        : undefined
  };
}

type SettingsRow = {
  currency?: string | null;
  tax_rate?: number | string | null;
  quote_validity_days?: number | null;
};

function addDays(base: Date, days: number): string {
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Validates, re-prices and stores an inbound quote request.
 * Never reserves stock and never creates an order.
 */
export async function createQuoteRequest(raw: unknown): Promise<QuoteRequestResponse> {
  const request = parseQuoteRequest(raw);

  if (!isSupabaseConfigured()) {
    throw new QuoteRequestError(
      "Quote requests are not available on this deployment yet.",
      503
    );
  }

  const supabase = getServiceClient();
  if (!supabase) {
    throw new QuoteRequestError(
      "Quote requests are not available on this deployment yet.",
      503
    );
  }

  // Re-price from the live catalogue: the browser's numbers are never trusted.
  const catalog = await loadCatalog();
  const bySlug = new Map(catalog.products.map(product => [product.slug, product]));

  const lines = request.items.map(item => {
    const product = bySlug.get(item.slug);
    if (!product) {
      throw new QuoteRequestError(
        "One of the requested products is no longer in the catalogue. Remove it and try again.",
        409
      );
    }
    const unit = Math.round(product.price * 100);
    return {
      product_id: null as string | null,
      slug: product.slug,
      title: product.title,
      qty: item.qty,
      unit_price_cents: unit,
      line_total_cents: unit * item.qty,
      discount_percent: 0,
      description: null as string | null
    };
  });

  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  const itemCount = lines.reduce((sum, line) => sum + line.qty, 0);

  const settingsRes = await supabase
    .from("store_settings")
    .select("currency, tax_rate, quote_validity_days")
    .eq("id", true)
    .maybeSingle();
  const settings = (settingsRes.data ?? {}) as SettingsRow;

  const currency = normaliseCurrency(settings.currency ?? catalog.settings.currency);
  const rawRate = Number(settings.tax_rate ?? 0);
  const taxRate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 0;
  const tax = Math.round((subtotal * taxRate) / 100);
  const total = subtotal + tax;

  const validityDays =
    typeof settings.quote_validity_days === "number" && settings.quote_validity_days > 0
      ? settings.quote_validity_days
      : 30;

  const now = new Date();
  const duplicate = request.idempotencyKey
    ? await supabase
        .from("quotations")
        .select("id, ref, subtotal_cents, tax_cents, total_cents")
        .eq("idempotency_key", request.idempotencyKey)
        .maybeSingle()
    : null;

  if (duplicate?.data) {
    const existing = duplicate.data as {
      id: string;
      ref: string;
      subtotal_cents: number;
      tax_cents: number;
      total_cents: number;
    };
    return {
      ref: existing.ref,
      id: existing.id,
      itemCount,
      subtotal: existing.subtotal_cents,
      tax: existing.tax_cents,
      total: existing.total_cents
    };
  }

  const ref = makeQuoteRef();
  const { data: quotation, error: quotationError } = await supabase
    .from("quotations")
    .insert({
      ref,
      customer_name: request.contactName,
      customer_company: request.company,
      customer_email: request.email,
      customer_phone: request.phone,
      status: "draft",
      valid_from: now.toISOString(),
      valid_until: addDays(now, validityDays),
      notes: request.message ?? null,
      terms: null,
      subtotal_cents: subtotal,
      tax_cents: tax,
      total_cents: total,
      currency,
      company_ice: request.ice ?? null,
      delivery_city: request.city,
      source: RFQ_SOURCE,
      submitted_at: now.toISOString(),
      tax_rate: taxRate > 0 ? taxRate : null,
      idempotency_key: request.idempotencyKey ?? null
    })
    .select("id, ref")
    .single();

  if (quotationError || !quotation) {
    // A transport failure may still have committed, so a blind retry could create
    // a second request. Tell the customer to wait for our reply instead.
    const message = quotationError?.message ?? "";
    const ambiguous = !quotationError || /network|fetch|timeout|econn/i.test(message);
    console.error(
      `[createQuoteRequest] failure: code=${quotationError?.code ?? "unknown"} ` +
        `email=${request.email.slice(0, 4)}***@*** lines=${lines.length}`
    );
    throw new QuoteRequestError(
      ambiguous
        ? "We could not confirm whether your request was saved. Please contact us before sending it again."
        : "We could not save your request right now. Please try again.",
      503,
      ambiguous ? "unknown" : "not_created"
    );
  }

  const quotationId = (quotation as { id: string; ref: string }).id;

  const { error: linesError } = await supabase.from("quotation_lines").insert(
    lines.map(line => ({ ...line, quotation_id: quotationId }))
  );

  if (linesError) {
    // Never leave a header without lines: the admin would see a 0-line request.
    await supabase.from("quotation_lines").delete().eq("quotation_id", quotationId);
    await supabase.from("quotations").delete().eq("id", quotationId);
    console.error(`[createQuoteRequest] line insert failed: ${linesError.message}`);
    throw new QuoteRequestError(
      "We could not save your request right now. Please try again.",
      500
    );
  }

  return {
    ref: (quotation as { ref: string }).ref,
    id: quotationId,
    itemCount,
    subtotal,
    tax,
    total
  };
}

/** Exported for tests/tools that need the same ref shape. */
export const QUOTE_REF_PATTERN = /^RFQ-[A-Z0-9]{8}$/;
