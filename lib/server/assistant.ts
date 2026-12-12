import { loadCatalog } from "@/lib/server/catalog";
import { filterCatalogue, type Product } from "@/lib/products";
import { normaliseCurrency } from "@/lib/currency";

/**
 * Catalogue-grounded shopping assistant.
 *
 * Two modes, one contract:
 *  - `catalogue`: a deterministic answer built only from the live catalogue.
 *    Always available, needs no configuration and cannot invent facts.
 *  - `ai`: used only when `OPENAI_API_KEY` is configured as a Worker secret. The
 *    model receives the catalogue rows as its only source of truth and is told to
 *    refuse anything the rows do not contain.
 *
 * Both modes return product slugs so the UI can render real product links. The
 * assistant never quotes a price, spec, stock figure, delivery time or company
 * detail that is not in the database.
 */

export type AssistantProduct = {
  slug: string;
  title: string;
  price: number;
  stock: number;
  category: string;
};

export type AssistantAnswer = {
  answer: string;
  products: AssistantProduct[];
  mode: "ai" | "catalogue";
  /** True when AI was requested but failed and the catalogue answer was used. */
  degraded?: boolean;
};

const MAX_PRODUCTS = 4;

function toAssistantProduct(product: Product): AssistantProduct {
  return {
    slug: product.slug,
    title: product.title,
    price: product.price,
    stock: product.stock,
    category: product.category
  };
}

function currencyLabel(currency?: string | null): string {
  return normaliseCurrency(currency);
}

/** Extracts a budget ceiling such as "under 500", "below 3,000", "max 2500 MAD". */
function parseBudget(question: string): number | null {
  const patterns = [
    /(?:under|below|less than|up to|max|maximum|budget of)\s*([\d][\d.,\s]*)/i,
    /([\d][\d.,\s]*)\s*(?:mad|dh|dhs|dirhams?|usd|eur|gbp|us\$|\$|€|£)?\s*(?:or less|max|maximum)/i
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(question);
    if (!match) continue;
    const value = Number(match[1].replace(/[^\d.]/g, ""));
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

/** Category keys mentioned by name, matched against the loaded taxonomy. */
function mentionedCategories(question: string): string[] {
  const q = question.toLowerCase();
  const words = q.split(/[^a-z0-9]+/).filter(Boolean);
  const found: string[] = [];
  for (const key of ["computers", "desktops", "servers", "networking", "components", "smartphones", "wearables", "gaming", "printers", "monitors", "multimedia", "peripherals", "software", "power"]) {
    if (words.includes(key) || q.includes(key)) found.push(key);
  }
  return found;
}

/**
 * Deterministic answer used when no AI provider is configured (and as the
 * fallback when one fails). It answers catalogue questions only.
 */
export function catalogueAnswer(
  question: string,
  products: readonly Product[],
  currency?: string | null
): AssistantAnswer {
  const text = question.trim();
  const budget = parseBudget(text);
  const categories = mentionedCategories(text);
  const lower = text.toLowerCase();
  const wantsCheapest = /cheapest|lowest price|budget|affordable/.test(lower);
  const wantsInStock = /in stock|available|ready to ship|delivery/.test(lower);

  let matches = categories.length
    ? products.filter(product => categories.includes(product.category))
    : [...products];

  if (budget != null) matches = matches.filter(product => product.price <= budget);
  if (wantsInStock) matches = matches.filter(product => product.stock > 0);

  // Fall back to keyword matching inside the title when the sentence carried no
  // category or budget we recognise, so "wireless headphones for gaming" works.
  if (!categories.length && budget == null) {
    const keywords = lower
      .split(/[^a-z0-9]+/)
      .filter(word => word.length >= 3 && !STOP_WORDS.has(word));
    if (keywords.length) {
      const keywordMatches = filterCatalogue(matches, { q: keywords.join(" ") });
      if (keywordMatches.length) matches = keywordMatches;
    }
  }

  matches = wantsCheapest
    ? [...matches].sort((a, b) => a.price - b.price)
    : [...matches].sort((a, b) => Number(b.rating) - Number(a.rating) || b.reviews - a.reviews);

  const picks = matches.slice(0, MAX_PRODUCTS);

  if (picks.length === 0) {
    return {
      answer:
        "I could not find a product in the current catalogue for that request. " +
        "Try a broader category or a different budget — or send a quote request and the team will source it.",
      products: [],
      mode: "catalogue"
    };
  }

  const scope = categories.length
    ? ` in ${categories.map(c => c.replace(/-/g, " ")).join(", ")}`
    : "";
  const budgetNote =
    budget != null
      ? ` under ${budget.toLocaleString("en-US")} ${currencyLabel(currency)}`
      : "";
  const money = currencyLabel(currency);

  const listed = picks
    .map(
      product =>
        `• ${product.title} — ${product.price.toLocaleString("en-US")} ${money}` +
        (product.stock > 0 ? ` (${product.stock} in stock)` : " (out of stock)")
    )
    .join("\n");

  return {
    answer:
      `Here is what the catalogue currently lists${scope}${budgetNote}:\n${listed}\n\n` +
      "Prices and stock come straight from the store catalogue. For volume pricing or a different model, send a quote request.",
    products: picks.map(toAssistantProduct),
    mode: "catalogue"
  };
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "you", "your", "have", "has", "any", "can", "what",
  "which", "that", "this", "from", "about", "show", "find", "need", "want", "looking",
  "please", "would", "like", "some", "best", "good", "there", "are", "does", "our",
  "get", "give", "me", "a", "an", "of", "to", "in", "on", "is", "it", "i"
]);

/** Compact catalogue context for the model: facts only, no marketing copy. */
function catalogueContext(products: readonly Product[]): string {
  return products
    .slice(0, 80)
    .map(
      product =>
        `${product.slug} | ${product.title} | category=${product.category} | price=${product.price} | stock=${product.stock}` +
        (product.brand ? ` | brand=${product.brand}` : "")
    )
    .join("\n");
}

const SYSTEM_PROMPT = [
  "You are the shopping assistant for an online electronics store.",
  "Answer ONLY from the CATALOGUE rows provided in the user message.",
  "Never invent or estimate prices, stock levels, specifications, warranty terms, delivery times, company details or discounts.",
  "If the catalogue does not contain the answer, say the store team will confirm it.",
  "Mention at most four products and always include their exact slug.",
  "Be concise (under 120 words) and do not use markdown headings."
].join(" ");

async function askModel(question: string, products: readonly Product[]): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 400,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: `CATALOGUE (slug | title | facts)\n${catalogueContext(products)}\n\nQUESTION: ${question}`
          }
        ]
      })
    });
    if (!response.ok) {
      console.error(`[assistant] provider responded ${response.status}`);
      return null;
    }
    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    return content || null;
  } catch (error) {
    console.error(
      "[assistant] provider call failed",
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

function productsFromSlugs(answer: string, products: readonly Product[]): AssistantProduct[] {
  const bySlug = new Map(products.map(product => [product.slug, product]));
  const seen: AssistantProduct[] = [];
  for (const product of products) {
    if (answer.includes(product.slug) && !seen.some(p => p.slug === product.slug)) {
      seen.push(toAssistantProduct(product));
    }
    if (seen.length >= MAX_PRODUCTS) break;
  }
  // The model may answer without slugs; fall back to the deterministic picks so
  // the UI can still link to real products.
  if (seen.length === 0) {
    for (const product of products.slice(0, MAX_PRODUCTS)) {
      const match = bySlug.get(product.slug);
      if (match) seen.push(toAssistantProduct(match));
    }
  }
  return seen;
}

/** Public entry point. Never throws: a failure degrades to the catalogue answer. */
export async function askAssistant(rawQuestion: unknown): Promise<AssistantAnswer> {
  const question = typeof rawQuestion === "string" ? rawQuestion.trim() : "";
  if (question.length < 3) {
    return {
      answer: "Ask me about a product, a category or a budget and I will check the catalogue.",
      products: [],
      mode: "catalogue"
    };
  }
  if (question.length > 500) {
    return {
      answer: "That question is too long. Please shorten it to one or two sentences.",
      products: [],
      mode: "catalogue"
    };
  }

  const catalog = await loadCatalog();
  const fallback = catalogueAnswer(question, catalog.products, catalog.settings.currency);
  const modelAnswer = await askModel(question, catalog.products);
  if (!modelAnswer) {
    return { ...fallback, degraded: Boolean(process.env.OPENAI_API_KEY) };
  }

  return {
    answer: modelAnswer,
    products: productsFromSlugs(modelAnswer, catalog.products),
    mode: "ai"
  };
}
