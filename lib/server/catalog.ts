import { cache } from "react";
import {
  PLACEHOLDER_IMAGE,
  productMap,
  seedCatalog,
  type Catalog,
  type CategoryOption,
  type Product,
  type StoreSettings
} from "@/lib/products";
import { getServiceClient, isSupabaseConfigured } from "@/lib/supabase/server";

/**
 * Catalogue access for server-rendered pages.
 *
 * With Supabase configured the catalogue comes from Postgres (products,
 * categories, images, inventory and store settings). Without it the app
 * serves the seeded demo catalogue that ships in lib/products.ts, so the
 * storefront keeps working in local development before credentials exist.
 */

type CategoryRow = { slug: string; label: string; position: number };

type ProductRow = {
  id: string;
  slug: string;
  title: string;
  short_description: string;
  description: string[] | null;
  specs: { name: string; value: string }[] | null;
  price_cents: number;
  compare_at_price_cents: number | null;
  badge: string | null;
  rating: number | string;
  reviews: number;
  is_featured: boolean;
  created_at: string;
  /** PostgREST returns the embedded to-one relation as an object or a one-element array. */
  category: unknown;
  brand: unknown;
  /** Country of origin, only when the catalogue documents it (0008). */
  origin: string | null;
};

type ImageRow = { product_id: string; kind: string; path: string };
type InventoryRow = { product_id: string; variant_id: string | null; on_hand: number };
type VariantRow = { product_id: string; options: Record<string, unknown> | null };

type SettingsRow = {
  store_name: string;
  currency: string;
  standard_shipping_cents: number;
  express_shipping_cents: number;
  checkout_enabled: boolean;
  whatsapp_number?: string | null;
  support_email?: string | null;
  support_phone?: string | null;
};

function toSettings(row: SettingsRow | null): StoreSettings {
  if (!row) return seedCatalog().settings;
  return {
    storeName: row.store_name,
    currency: row.currency,
    standardShipping: row.standard_shipping_cents / 100,
    expressShipping: row.express_shipping_cents / 100,
    checkoutEnabled: row.checkout_enabled,
    // Public contact channels: null means "not configured", which every surface
    // must treat as hidden rather than as a placeholder to display.
    whatsappNumber: row.whatsapp_number ?? null,
    supportEmail: row.support_email ?? null,
    supportPhone: row.support_phone ?? null
  };
}

/** `categories.is_active` arrives with migration 0007. */
function isMissingIsActive(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /is_active/i.test(error.message ?? "") && /does not exist|schema cache/i.test(error.message ?? "")
  );
}

/**
 * Storefront categories.
 *
 * After migration 0007 the retired `tablets` and `audio` rows stay in the table
 * with `is_active = false`; they must not appear next to their replacements.
 * Before 0007 the column does not exist and filtering on it makes PostgREST
 * reject the query (42703), so fall back to the unfiltered list — on that schema
 * every category is visible, which is exactly the legacy truth.
 */
async function loadStorefrontCategories(
  supabase: NonNullable<ReturnType<typeof getServiceClient>>
) {
  const filtered = await supabase
    .from("categories")
    .select("slug,label,position")
    .eq("is_active", true)
    .order("position");
  if (!filtered.error || !isMissingIsActive(filtered.error)) return filtered;

  return supabase.from("categories").select("slug,label,position").order("position");
}

async function fetchCatalogFromSupabase(): Promise<Catalog | null> {
  const supabase = getServiceClient();
  if (!supabase) return null;

  const [categoriesRes, productsRes, imagesRes, inventoryRes, variantsRes, settingsRes] = await Promise.all([
    loadStorefrontCategories(supabase),
    supabase
      .from("products")
      .select(
        "id,slug,title,short_description,description,specs,price_cents,compare_at_price_cents,badge,rating,reviews,origin,is_featured,created_at,category:categories(slug,label),brand:brands(name)"
      )
      .eq("is_active", true)
      .order("created_at"),
    supabase.from("product_images").select("product_id,kind,path,position").in("kind", ["primary", "hover", "gallery"]),
    supabase.from("inventory").select("product_id,variant_id,on_hand"),
    // Real colourways live in the variant options ({"colour": "Pink", ...}),
    // which is what the admin editor writes. One extra query per request; the
    // whole catalogue is cached for the request by `loadCatalog`.
    supabase.from("product_variants").select("product_id,options").eq("is_active", true),
    supabase.from("store_settings").select("*").eq("id", true).maybeSingle()
  ]);

  const firstError =
    categoriesRes.error ??
    productsRes.error ??
    imagesRes.error ??
    inventoryRes.error ??
    variantsRes.error ??
    settingsRes.error;
  if (firstError) throw new Error(`Supabase catalogue query failed: ${firstError.message}`);

  const categories: CategoryOption[] = ((categoriesRes.data ?? []) as CategoryRow[]).map(row => ({
    key: row.slug,
    label: row.label
  }));

  type ImageSet = { primary?: string; hover?: string; gallery: string[] };
  const imagesByProduct = new Map<string, ImageSet>();
  for (const row of (imagesRes.data ?? []) as ImageRow[]) {
    const entry: ImageSet = imagesByProduct.get(row.product_id) ?? { gallery: [] };
    if (row.kind === "primary") entry.primary = row.path;
    else if (row.kind === "hover") entry.hover = row.path;
    else entry.gallery.push(row.path);
    imagesByProduct.set(row.product_id, entry);
  }

  const stockByProduct = new Map<string, number>();
  const variantStockByProduct = new Map<string, number>();
  for (const row of (inventoryRes.data ?? []) as InventoryRow[]) {
    if (row.variant_id === null) stockByProduct.set(row.product_id, row.on_hand);
    else {
      variantStockByProduct.set(
        row.product_id,
        (variantStockByProduct.get(row.product_id) ?? 0) + row.on_hand
      );
    }
  }

  // Colourways per product, from active variant options only.
  const coloursByProduct = new Map<string, string[]>();
  for (const row of (variantsRes.data ?? []) as VariantRow[]) {
    const options = row.options ?? {};
    const raw = options.colour ?? options.color ?? options.Colour ?? options.Color;
    if (typeof raw !== "string" || !raw.trim()) continue;
    const value = raw.trim();
    const list = coloursByProduct.get(row.product_id) ?? [];
    if (!list.some(colour => colour.toLowerCase() === value.toLowerCase())) list.push(value);
    coloursByProduct.set(row.product_id, list);
  }

  const products: Product[] = ((productsRes.data ?? []) as ProductRow[]).map(row => {
    const images: ImageSet = imagesByProduct.get(row.id) ?? { gallery: [] };
    const fallback = productMap[row.slug];
    const relation = Array.isArray(row.category) ? row.category[0] : row.category;
    const categorySlug = (relation as { slug?: string } | null | undefined)?.slug ?? "";
    const stock = stockByProduct.has(row.id)
      ? stockByProduct.get(row.id)!
      : (variantStockByProduct.get(row.id) ?? 0);
    const brandRelation = Array.isArray(row.brand) ? row.brand[0] : row.brand;
    const brandName = (brandRelation as { name?: string } | null | undefined)?.name?.trim();
    const colours = coloursByProduct.get(row.id) ?? [];
    return {
      slug: row.slug,
      title: row.title,
      category: categorySlug || fallback?.category || "",
      ...(brandName ? { brand: brandName } : {}),
      ...(row.origin ? { origin: row.origin } : {}),
      ...(colours.length > 0 ? { colours } : {}),
      // `||` (not `??`) so an empty path also falls through to the placeholder.
      image: images.primary || fallback?.image || PLACEHOLDER_IMAGE,
      hover: images.hover || images.primary || fallback?.hover || PLACEHOLDER_IMAGE,
      ...(images.gallery.length > 0 ? { gallery: images.gallery } : {}),
      price: row.price_cents / 100,
      ...(row.compare_at_price_cents != null ? { oldPrice: row.compare_at_price_cents / 100 } : {}),
      ...(row.badge ? { badge: row.badge } : {}),
      rating: Number(row.rating),
      reviews: row.reviews,
      stock,
      short: row.short_description,
      description: row.description ?? [],
      specs: (row.specs ?? []).map(spec => [spec.name, spec.value] as [string, string]),
      createdAt: row.created_at,
      featured: row.is_featured
    };
  });

  return { products, categories, settings: toSettings(settingsRes.data) };
}

/**
 * Catalogue for the current request (deduplicated by React `cache`).
 *
 * Failure policy:
 *  - Supabase not configured (local preview / demo): the seeded catalogue in
 *    `lib/products.ts` is the intended source of truth. Nothing is wrong.
 *  - Supabase configured, query fails (missing column, network, RLS, outage):
 *    the request FAILS instead of quietly serving seed products. Selling from
 *    stale prices and stock is worse than showing an honest "temporarily
 *    unavailable" page, and a silent fallback also hides outages from
 *    operators — which is exactly how a broken catalogue shipped unnoticed.
 *    The thrown error is generic; details stay in the server log and in the
 *    error digest.
 */
export const loadCatalog = cache(async function loadCatalog(): Promise<Catalog> {
  if (!isSupabaseConfigured()) {
    return seedCatalog();
  }

  try {
    const catalogue = await fetchCatalogFromSupabase();
    if (catalogue) return catalogue;
  } catch (error) {
    console.error(
      "Catalogue database unavailable — refusing to serve seed data.",
      error instanceof Error ? error.message : error
    );
    throw new Error("catalogue-unavailable");
  }

  // Supabase is configured but returned no catalogue: treat as a failure too.
  console.error("Catalogue database returned no data — refusing to serve seed data.");
  throw new Error("catalogue-unavailable");
});

/**
 * Guard for catalogue-backed pages that do not need the data themselves (their
 * views read the catalogue from the client store). Awaiting this makes the page
 * fail visibly when the database is unavailable instead of quietly rendering the
 * seed catalogue as if it were current stock and pricing.
 *
 * React `cache` memoises the rejection for the rest of the request, so this is
 * cheap even when the root layout has already tried (and handled) the same read.
 */
export async function requireCatalog(): Promise<Catalog> {
  return loadCatalog();
}
