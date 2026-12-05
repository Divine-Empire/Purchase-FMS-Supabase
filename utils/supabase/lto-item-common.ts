// Item category and purchaser belong to the item's COMMON item (lto_item_commons,
// shared by its Basic / Lite / UT items) -- see
// Lead-To-Order-Supabase-New/Database/48_item_refactor_batch1.sql and 53_item_refactor_batch6.sql.
// lto_items still carries a synced copy for apps not moved yet; PFMS reads and
// writes the common.

// PostgREST embed for an lto_items select: "..., " + COMMON_FIELDS_EMBED
export const COMMON_FIELDS_EMBED = "lto_item_commons(item_category, purchaser)";

// lto_items row with the embedded common -> row with item_category / purchaser from the common.
export function withCommonFields<T extends Record<string, any>>(row: T): T & { item_category: string | null; purchaser: string | null } {
  const common = row?.lto_item_commons || {};
  const { lto_item_commons: _ignored, ...rest } = row || ({} as T);
  return { ...(rest as T), item_category: common.item_category ?? null, purchaser: common.purchaser ?? null };
}

// Sets the category / purchaser of the item's common (one RPC).
export async function setItemCommonFields(
  client: any,
  itemUuid: string,
  fields: { category: string | null; purchaser: string | null },
  updatedBy: string
) {
  const { error } = await client.rpc("lto_set_item_common_fields", {
    p_item_uuid: itemUuid,
    p_item_category: fields.category,
    p_purchaser: fields.purchaser,
    p_updated_by: updatedBy,
  });
  if (error) throw error;
}
