/**
 * Shared B2B quote-request (RFQ) contracts.
 *
 * Kept free of server imports so the storefront form and the API route validate
 * the same limits. A quote request is NOT an order: it reserves no stock, takes
 * no payment and prices nothing client-side — the server re-prices every line
 * from the catalogue before it is stored.
 */

/** `quotations.source` value for a request submitted from the storefront.
 *
 * `customer` is the value the live database already uses for inbound requests
 * (an existing row created before this change carries it), so the storefront
 * writes the same tag instead of inventing a parallel one. `rfq` is accepted as
 * a legacy alias when reading.
 */
export const RFQ_SOURCE = "customer";

/** Source values the admin filter offers. */
export const QUOTE_SOURCES = ["all", "customer", "admin"] as const;

/** Maximum distinct products in one request. */
export const MAX_QUOTE_LINES = 30;

/** Maximum quantity per line. B2B volume is expected, so this is generous. */
export const MAX_QUOTE_QTY = 999;

export type QuoteItemInput = { slug: string; qty: number };

export type QuoteRequestInput = {
  company: string;
  contactName: string;
  email: string;
  phone: string;
  city: string;
  /** Moroccan company identifier, optional — never invented, only echoed. */
  ice?: string;
  message?: string;
  items: QuoteItemInput[];
  /** Client-generated attempt id so a double submit cannot duplicate a request. */
  idempotencyKey?: string;
};

export type QuoteRequestResponse = {
  ref: string;
  id: string;
  itemCount: number;
  subtotal: number;
  tax: number;
  total: number;
};

/**
 * Builds a wa.me link from a configured number, or null when the number is not
 * usable. The number comes from `store_settings.whatsapp_number`; when it is
 * unset the UI hides the action instead of linking to a placeholder.
 */
export function whatsAppLink(
  raw: string | null | undefined,
  text?: string | null
): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  const base = `https://wa.me/${digits}`;
  const message = text?.trim();
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

/** Human-readable label for a quotation source. */
export function quoteSourceLabel(source: string | null | undefined): string {
  if (source === "customer" || source === "rfq") return "Web request";
  if (!source || source === "admin") return "Admin";
  return source;
}
