// Shared module-scope cache + in-flight dedupe for /api/dropdowns?section=create-indent
// (~573 kB, ~5.3k items). Shared by Create Indent and Indent Approval so switching between
// them never downloads the item catalog twice in the same tab.
export type IndentDropdowns = {
  createdByOptions: string[];
  warehouseOptions: string[];
  uomOptions: string[];
  purchaserOptions: string[];
  dropdownData: Array<{ itemCode: string; category: string; itemName: string; purchaser: string }>;
};

const EMPTY_DROPDOWNS: IndentDropdowns = {
  createdByOptions: [],
  warehouseOptions: [],
  uomOptions: [],
  purchaserOptions: [],
  dropdownData: [],
};

let cachedDropdowns: IndentDropdowns | null = null;
let dropdownsInFlight: Promise<IndentDropdowns> | null = null;

export function getCachedIndentDropdowns(): IndentDropdowns | null {
  return cachedDropdowns;
}

export function invalidateIndentDropdowns(): void {
  cachedDropdowns = null;
  dropdownsInFlight = null;
}

export async function loadIndentDropdowns(force = false): Promise<IndentDropdowns> {
  if (force) invalidateIndentDropdowns();
  if (cachedDropdowns) return cachedDropdowns;
  if (!dropdownsInFlight) {
    dropdownsInFlight = fetch("/api/dropdowns?section=create-indent")
      .then((res) => res.json())
      .then((json) => {
        if (!json?.success || !json.data) {
          dropdownsInFlight = null;
          return EMPTY_DROPDOWNS;
        }
        const data: IndentDropdowns = {
          createdByOptions: json.data.createdByOptions || [],
          warehouseOptions: json.data.warehouseOptions || [],
          uomOptions: json.data.uomOptions || [],
          purchaserOptions: json.data.purchaserOptions || [],
          dropdownData: json.data.dropdownData || [],
        };
        cachedDropdowns = data;
        return data;
      })
      .catch((e) => {
        console.error("Error fetching indent dropdowns:", e);
        dropdownsInFlight = null;
        return EMPTY_DROPDOWNS;
      });
  }
  return dropdownsInFlight;
}
