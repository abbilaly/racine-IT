"use client";

import { useState } from "react";
import Link from "next/link";
import { MessageCircle, Send, Sparkles, X } from "lucide-react";
import { useShop } from "@/lib/shop-store";

type Answer = {
  answer: string;
  products: { slug: string; title: string; price: number; stock: number }[];
  mode: "ai" | "catalogue";
  degraded?: boolean;
};

const SUGGESTIONS = [
  "Laptops under 5,000",
  "Best rated headphones",
  "What smartphones are in stock?"
];

/**
 * Shopping assistant panel.
 *
 * Answers are produced server-side: from the live catalogue always, and from a
 * language model only when the deployment has an `OPENAI_API_KEY` secret. The
 * panel states which mode answered, so a catalogue-only deployment never pretends
 * to be an AI service.
 */
export default function ShoppingAssistant() {
  const { money } = useShop();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ask = async (value: string) => {
    const text = value.trim();
    if (text.length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || "The assistant is unavailable.");
      setAnswer(data as Answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The assistant is unavailable.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="assistant-fab"
        aria-expanded={open}
        aria-controls="shopping-assistant"
        onClick={() => setOpen(value => !value)}
      >
        <Sparkles size={18} aria-hidden="true" />
        <span>Ask</span>
      </button>

      {open && (
        <aside className="assistant-panel" id="shopping-assistant" aria-label="Shopping assistant">
          <header>
            <h2>Shopping assistant</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close assistant">
              <X size={16} />
            </button>
          </header>

          <div className="assistant-body">
            {!answer && !busy && (
              <p className="muted-note">
                Ask about a product, category or budget. Answers use the live catalogue only.
              </p>
            )}
            {busy && <p className="muted-note">Checking the catalogue…</p>}

            {answer && (
              <>
                <p className="assistant-answer">{answer.answer}</p>
                {answer.products.length > 0 && (
                  <ul className="assistant-products">
                    {answer.products.map(product => (
                      <li key={product.slug}>
                        <Link href={`/product/${product.slug}`} onClick={() => setOpen(false)}>
                          <span>{product.title}</span>
                          <small>
                            {money(product.price)}
                            {product.stock > 0 ? "" : " · out of stock"}
                          </small>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="assistant-mode">
                  {answer.mode === "ai"
                    ? "AI answer grounded in the store catalogue."
                    : answer.degraded
                      ? "Catalogue search — the AI provider did not respond."
                      : "Catalogue search — no AI provider is configured."}
                </p>
              </>
            )}

            {error && (
              <p className="assistant-error" role="alert">
                <MessageCircle size={14} aria-hidden="true" /> {error}
              </p>
            )}

            <div className="assistant-suggestions">
              {SUGGESTIONS.map(suggestion => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    setQuestion(suggestion);
                    void ask(suggestion);
                  }}
                  disabled={busy}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>

          <form
            className="assistant-form"
            onSubmit={event => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <input
              type="text"
              value={question}
              maxLength={500}
              placeholder="What are you looking for?"
              aria-label="Your question"
              onChange={event => setQuestion(event.target.value)}
            />
            <button type="submit" disabled={busy} aria-label="Send question">
              <Send size={16} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
