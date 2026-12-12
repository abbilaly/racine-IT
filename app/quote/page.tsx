import type { Metadata } from "next";
import Link from "next/link";
import { requireCatalog } from "@/lib/server/catalog";
import QuoteRequestView from "@/components/QuoteRequestView";

export const metadata: Metadata = {
  title: "Request a quote — AB Tech",
  description:
    "Request a business quotation for volume electronics orders. A quote request reserves no stock and takes no payment."
};

export default async function QuotePage() {
  // Catalogue-backed: the request lines are priced from the live catalogue.
  await requireCatalog();

  return (
    <main className="site-shell page">
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/">Home</Link> <span>/</span> <span aria-current="page">Request a quote</span>
      </nav>
      <div className="page-heading">
        <h1>Request a business quote</h1>
        <p>
          Tell us what your organisation needs and our team will prepare a quotation — a
          proforma invoice can be issued for approved finance workflows.
        </p>
      </div>
      <QuoteRequestView />
    </main>
  );
}
