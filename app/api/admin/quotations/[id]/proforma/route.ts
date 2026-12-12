import { getAdminApiSession, getAdminClient } from "@/lib/server/admin-auth";
import { getQuotationDetail, formatCents } from "@/lib/server/admin-data";
import { getStoreSettings } from "@/lib/server/settings";
import { renderQuotationPdf } from "@/lib/server/pdf";

/**
 * GET — issues the proforma invoice for a quotation as a PDF.
 *
 * A proforma is a document, not a fiscal invoice: it exists so a business
 * customer can raise a purchase order or start a bank transfer. It reuses the
 * quotation's lines and totals (no duplication, no separate table, no migration)
 * and prints ONLY the seller details the owner has actually filled in — missing
 * company data is reported as not configured instead of being invented.
 *
 * Nothing is written and no payment is taken.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const session = await getAdminApiSession();
  if (!session) return new Response("Unauthorized", { status: 401 });

  const db = getAdminClient(session);

  try {
    const quotation = await getQuotationDetail(db, id);
    if (!quotation) return new Response("Quotation not found", { status: 404 });

    const settings = await getStoreSettings(db).catch(() => null);
    const currency = quotation.currency || settings?.currency || undefined;
    const str = (value: unknown): string | null => {
      const text = typeof value === "string" ? value.trim() : "";
      return text ? text : null;
    };

    const seller = {
      storeName: str(settings?.store_name) ?? "AB Tech",
      legalName: str(settings?.company_legal_name),
      ice: str(settings?.company_ice),
      address: str(settings?.company_address),
      city: str(settings?.company_city),
      email: str(settings?.order_email) ?? str(settings?.support_email),
      phone: str(settings?.support_phone)
    };

    const hasSellerDetails = Boolean(
      seller.legalName || seller.ice || seller.address || seller.city || seller.phone
    );

    const bytes = renderQuotationPdf({
      storeName: seller.storeName,
      docTitle: "Proforma invoice",
      docNumber: `PF-${quotation.ref}`,
      ref: quotation.ref,
      customerName: quotation.customer_name,
      customerCompany: quotation.customer_company,
      customerEmail: quotation.customer_email,
      customerPhone: quotation.customer_phone,
      customerIce: quotation.company_ice,
      customerCity: quotation.delivery_city,
      lines: quotation.quotation_lines.map(line => ({
        title: line.title,
        qty: line.qty,
        unitPrice: formatCents(line.unit_price_cents, currency),
        lineTotal: formatCents(line.line_total_cents, currency),
        discountPercent: line.discount_percent ? Number(line.discount_percent) : undefined
      })),
      subtotal: formatCents(quotation.subtotal_cents, currency),
      tax: formatCents(quotation.tax_cents, currency),
      total: formatCents(quotation.total_cents, currency),
      validFrom: new Date(quotation.valid_from).toLocaleDateString(),
      validUntil: new Date(quotation.valid_until).toLocaleDateString(),
      notes: quotation.notes,
      terms: quotation.terms,
      currency: currency ?? undefined,
      seller: hasSellerDetails ? seller : undefined,
      footerNote:
        "This is a proforma invoice, not a tax invoice. No payment was taken online. " +
        "It becomes binding only once the quotation is accepted and the order is confirmed."
    });

    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="proforma-${quotation.ref}.pdf"`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Could not render proforma", {
      status: 500
    });
  }
}
