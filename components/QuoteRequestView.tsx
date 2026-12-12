"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle, Plus, Search, Trash2 } from "lucide-react";
import { imageUrl, searchProducts, type Product } from "@/lib/products";
import { MAX_QUOTE_LINES, MAX_QUOTE_QTY } from "@/lib/quotes";
import { useShop } from "@/lib/shop-store";

type Line = { slug: string; qty: number };

type Result = { ref: string; itemCount: number; total: number };

const FIELDS = [
  { key: "company", label: "Company name", placeholder: "Registered business name", required: true },
  { key: "contactName", label: "Contact name", placeholder: "Full name", required: true },
  { key: "email", label: "Business email", placeholder: "name@company.com", required: true, type: "email" },
  { key: "phone", label: "Phone", placeholder: "+212 6 00 00 00 00", required: true, type: "tel" },
  { key: "city", label: "Delivery city", placeholder: "Casablanca", required: true },
  { key: "ice", label: "Company ICE (optional)", placeholder: "Identifiant commun de l'entreprise", required: false }
] as const;

/**
 * B2B quote request form.
 *
 * Reuses the shopping store: the cart is the starting point, any catalogue
 * product can be added, and every price shown is the catalogue price. The
 * server re-prices the request, so a tampered payload cannot lower a quote.
 * Submitting reserves no stock and creates no order.
 */
export default function QuoteRequestView() {
  const { cart, products, money, getProduct } = useShop();

  const [lines, setLines] = useState<Line[]>(() =>
    cart.filter(line => line.qty > 0).map(line => ({ slug: line.slug, qty: line.qty }))
  );
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<Record<string, string>>({
    company: "",
    contactName: "",
    email: "",
    phone: "",
    city: "",
    ice: "",
    message: ""
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unknownOutcome, setUnknownOutcome] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const options = useMemo(() => {
    if (!query.trim()) return [];
    const inLines = new Set(lines.map(line => line.slug));
    return searchProducts(products, query)
      .filter(product => !inLines.has(product.slug))
      .slice(0, 6);
  }, [products, query, lines]);

  const subtotal = lines.reduce((sum, line) => {
    const product = getProduct(line.slug);
    return product ? sum + product.price * line.qty : sum;
  }, 0);
  const itemCount = lines.reduce((sum, line) => sum + line.qty, 0);

  const addLine = (product: Product) => {
    setLines(prev =>
      prev.length >= MAX_QUOTE_LINES ? prev : [...prev, { slug: product.slug, qty: 1 }]
    );
    setQuery("");
  };

  const setQty = (slug: string, qty: number) => {
    setLines(prev =>
      prev.map(line =>
        line.slug === slug
          ? { ...line, qty: Math.max(1, Math.min(MAX_QUOTE_QTY, Math.trunc(qty) || 1)) }
          : line
      )
    );
  };

  const removeLine = (slug: string) =>
    setLines(prev => prev.filter(line => line.slug !== slug));

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setUnknownOutcome(false);

    if (lines.length === 0) {
      setError("Add at least one product to your request.");
      return;
    }

    setBusy(true);
    try {
      const attempt =
        typeof sessionStorage !== "undefined"
          ? sessionStorage.getItem("ab-quote-attempt")
          : null;
      const idempotencyKey = attempt ?? crypto.randomUUID();
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem("ab-quote-attempt", idempotencyKey);
      }

      const response = await fetch("/api/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, items: lines, idempotencyKey })
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setUnknownOutcome(data?.outcome === "unknown");
        throw new Error(data?.error || "We could not send your request. Please try again.");
      }

      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem("ab-quote-attempt");
      }
      setResult({ ref: data.ref, itemCount: data.itemCount, total: data.total });
    } catch (err) {
      setError(err instanceof Error ? err.message : "We could not send your request.");
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className="empty-state quote-success" role="status">
        <CheckCircle size={28} aria-hidden="true" />
        <h2>Request received — {result.ref}</h2>
        <p>
          Your request for {result.itemCount} item{result.itemCount !== 1 ? "s" : ""} has been
          passed to our sales team. Quoted total as listed: <strong>{money(result.total / 100)}</strong>.
          Prices are confirmed in the quotation we send you.
        </p>
        <p className="muted-note">
          A request is not an order: no stock is reserved and no payment is taken. Keep the
          reference {result.ref} for any follow-up.
        </p>
        <div className="quote-success-actions">
          <Link href="/shop" className="btn-dark">Continue shopping</Link>
          <Link href="/contact" className="btn-outline">Contact the team</Link>
        </div>
      </div>
    );
  }

  return (
    <form className="quote-layout" onSubmit={submit} noValidate>
      <section className="quote-card">
        <h2>1. What do you need?</h2>
        {lines.length === 0 ? (
          <p className="muted-note">
            Your cart is empty. Search the catalogue below to add the products you want quoted.
          </p>
        ) : (
          <ul className="quote-lines">
            {lines.map(line => {
              const product = getProduct(line.slug);
              if (!product) return null;
              return (
                <li key={line.slug}>
                  <img src={imageUrl(product.image)} alt="" width={44} height={44} />
                  <div className="quote-line-body">
                    <Link href={`/product/${product.slug}`}>{product.title}</Link>
                    <span className="muted-note">{money(product.price)} each</span>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={MAX_QUOTE_QTY}
                    value={line.qty}
                    onChange={event => setQty(line.slug, parseInt(event.target.value, 10))}
                    aria-label={`Quantity for ${product.title}`}
                  />
                  <button
                    type="button"
                    className="quote-remove"
                    onClick={() => removeLine(line.slug)}
                    aria-label={`Remove ${product.title}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <label className="quote-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder="Add a product by name…"
            onChange={event => setQuery(event.target.value)}
            aria-label="Search the catalogue to add a product"
          />
        </label>
        {options.length > 0 && (
          <ul className="quote-options">
            {options.map(product => (
              <li key={product.slug}>
                <button type="button" onClick={() => addLine(product)}>
                  <Plus size={14} aria-hidden="true" />
                  <span>{product.title}</span>
                  <small>{money(product.price)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="quote-summary">
          <span>{itemCount} item{itemCount !== 1 ? "s" : ""}</span>
          <strong>{money(subtotal)}</strong>
        </div>
        <p className="muted-note">
          Catalogue prices, excluding VAT and delivery, which are confirmed in the quotation.
        </p>
      </section>

      <section className="quote-card">
        <h2>2. Your business details</h2>
        <div className="quote-fields">
          {FIELDS.map(field => (
            <label key={field.key} className="quote-field">
              <span>{field.label}</span>
              <input
                type={"type" in field ? field.type : "text"}
                value={form[field.key] ?? ""}
                placeholder={field.placeholder}
                required={field.required}
                autoComplete={field.key === "email" ? "email" : field.key === "phone" ? "tel" : "organization"}
                onChange={event =>
                  setForm(prev => ({ ...prev, [field.key]: event.target.value }))
                }
              />
            </label>
          ))}
        </div>
        <label className="quote-field">
          <span>Message (optional)</span>
          <textarea
            rows={4}
            maxLength={1200}
            value={form.message}
            placeholder="Quantities, deadline, delivery constraints, tender reference…"
            onChange={event => setForm(prev => ({ ...prev, message: event.target.value }))}
          />
        </label>

        {error && (
          <div className="quote-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {unknownOutcome && (
          <p className="muted-note">
            We could not confirm whether this request reached us. Please contact the team
            before sending it again, so you do not create a duplicate.
          </p>
        )}

        <button type="submit" className="btn-dark quote-submit" disabled={busy}>
          {busy ? "Sending…" : "Send quote request"}
        </button>
        <p className="muted-note">
          No payment is taken online and no stock is reserved by this request.
        </p>
      </section>
    </form>
  );
}
