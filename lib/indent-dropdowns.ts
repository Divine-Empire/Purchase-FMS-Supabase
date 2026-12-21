// Shared module-scope caches + in-flight dedupe for lean option lists (~400 B),
// item categories, and server-side item search (max 100 rows, 2-min TTL).
// Replaces loading the full 5k+ item catalog (~573 kB) on mount.
export type IndentOptions = {
  createdByOptions: string[];
  warehouseOptions: string[];
  uomOptions: string[];
  purchaserOptions: string[];
};

export type CatalogItemOption = {
  itemCode: string;
  category: string;
  itemName: string;
  purchaser: string;
};

const EMPTY_OPTIONS: IndentOptions = {
  createdByOptions: [],
  warehouseOptions: [],
  uomOptions: [],
  purchaserOptions: [],
};

const SEARCH_TTL_MS = 2 * 60 * 1000;
const SEARCH_CACHE_MAX = 200;

let cachedOptions: IndentOptions | null = null;
let optionsInFlight: Promise<IndentOptions> | null = null;

let cachedCategories: string[] | null = null;
let categoriesInFlight: Promise<string[]> | null = null;

const searchCache = new Map<string, { at: number; items: CatalogItemOption[] }>();
const searchInFlight = new Map<string, Promise<CatalogItemOption[]>>();

export function getCachedIndentOptions(): IndentOptions | null {
  return cachedOptions;
}

export function getCachedItemCategories(): string[] | null {
  return cachedCategories;
}

export function invalidateIndentDropdowns(): void {
  cachedOptions = null;
  optionsInFlight = null;
  cachedCategories = null;
  categoriesInFlight = null;
  searchCache.clear();
  searchInFlight.clear();
}

export async function loadIndentOptions(force = false): Promise<IndentOptions> {
  if (force) {
    cachedOptions = null;
    optionsInFlight = null;
  }
  if (cachedOptions) return cachedOptions;
  if (!optionsInFlight) {
    optionsInFlight = fetch("/api/dropdowns?section=indent-options")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          optionsInFlight = null;
          return EMPTY_OPTIONS;
        }
        const data: IndentOptions = {
          createdByOptions: json.data.createdByOptions || [],
          warehouseOptions: json.data.warehouseOptions || [],
          uomOptions: json.data.uomOptions || [],
          purchaserOptions: json.data.purchaserOptions || [],
        };
        cachedOptions = data;
        return data;
      })
      .catch((e) => {
        console.error("Error fetching indent options:", e);
        optionsInFlight = null;
        return EMPTY_OPTIONS;
      });
  }
  return optionsInFlight;
}

export async function loadItemCategories(force = false): Promise<string[]> {
  if (force) {
    cachedCategories = null;
    categoriesInFlight = null;
  }
  if (cachedCategories) return cachedCategories;
  if (!categoriesInFlight) {
    categoriesInFlight = fetch("/api/dropdowns?section=item-categories")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          categoriesInFlight = null;
          return [];
        }
        const categories: string[] = json.data.categories || [];
        cachedCategories = categories;
        return categories;
      })
      .catch((e) => {
        console.error("Error fetching item categories:", e);
        categoriesInFlight = null;
        return [];
      });
  }
  return categoriesInFlight;
}

export async function searchCatalogItems(
  query: string,
  category?: string,
  limit = 100
): Promise<CatalogItemOption[]> {
  const q = (query || "").trim();
  const cat = (category || "").trim();
  const key = `${cat.toUpperCase()}|${q.toUpperCase()}|${limit}`;

  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return hit.items;

  const existing = searchInFlight.get(key);
  if (existing) return existing;

  const params = new URLSearchParams({ section: "item-search", limit: String(limit) });
  if (q) params.set("q", q);
  if (cat) params.set("category", cat);

  const promise = fetch(`/api/dropdowns?${params.toString()}`)
    .then((res) => res.json())
    .then((json) => {
      searchInFlight.delete(key);
      if (!json?.success || !json.data) return [];
      const items: CatalogItemOption[] = json.data.items || [];
      searchCache.set(key, { at: Date.now(), items });
      if (searchCache.size > SEARCH_CACHE_MAX) {
        const oldest = searchCache.keys().next().value;
        if (oldest !== undefined) searchCache.delete(oldest);
      }
      return items;
    })
    .catch((e) => {
      console.error("Error searching catalog items:", e);
      searchInFlight.delete(key);
      return [];
    });

  searchInFlight.set(key, promise);
  return promise;
}
