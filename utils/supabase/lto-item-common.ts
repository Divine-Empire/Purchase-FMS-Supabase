// Item category, purchaser, common name, GST% and HSN code belong to the item's COMMON item
// (lto_item_commons, shared by its Basic / Lite / UT items) -- see
// Lead-To-Order-Supabase-New/Database/48_item_refactor_batch1.sql, 53_item_refactor_batch6.sql
// and 54_pfms_item_common_gst_hsn.sql. lto_items still carries a synced copy for apps not
// moved yet; PFMS reads and writes the common.

// PostgREST embed for an lto_items select: "..., " + COMMON_FIELDS_EMBED
export const COMMON_FIELDS_EMBED = "lto_item_commons(common_item_name, item_category, purchaser, gst_percent, hsn_code, srn_required)";

// lto_items row with the embedded common -> row with the common's fields flattened onto it.
export function withCommonFields<T extends Record<string, any>>(row: T): T & {
  common_item_name: string | null;
  item_category: string | null;
  purchaser: string | null;
  gst_percent: number | null;
  hsn_code: string | null;
  srn_required: boolean;
} {
  const common = row?.lto_item_commons || {};
  const { lto_item_commons: _ignored, ...rest } = row || ({} as T);
  return {
    ...(rest as T),
    common_item_name: common.common_item_name ?? null,
    item_category: common.item_category ?? null,
    purchaser: common.purchaser ?? null,
    gst_percent: common.gst_percent ?? null,
    hsn_code: common.hsn_code ?? null,
    srn_required: common.srn_required === true,
  };
}

// Thrown when the caller-supplied common_item_name collides (case-insensitively) with a
// DIFFERENT existing common — see the RPC's DUPLICATE_COMMON_NAME error.
export class DuplicateCommonNameError extends Error {
  constructor(public existingName: string) {
    super(`"${existingName}" is already used by another common item. Choose a different common name.`);
  }
}

// Sets the category / purchaser / common name / GST% / HSN of the item's common (one RPC).
// commonItemName/gstPercent/hsnCode are optional — omit (undefined) to leave them unchanged.
export async function setItemCommonFields(
  client: any,
  itemUuid: string,
  fields: {
    category: string | null;
    purchaser: string | null;
    commonItemName?: string | null;
    gstPercent?: number | null;
    hsnCode?: string | null;
    srnRequired?: boolean; // omit to leave unchanged
  },
  updatedBy: string
) {
  const { error } = await client.rpc("lto_set_item_common_fields", {
    p_item_uuid: itemUuid,
    p_item_category: fields.category,
    p_purchaser: fields.purchaser,
    p_updated_by: updatedBy,
    p_common_item_name: fields.commonItemName ?? null,
    p_gst_percent: fields.gstPercent ?? null,
    p_hsn_code: fields.hsnCode ?? null,
    p_srn_required: fields.srnRequired ?? null,
  });
  if (error) {
    const match = /^DUPLICATE_COMMON_NAME:(.*)$/.exec(error.message || "");
    if (match) throw new DuplicateCommonNameError(match[1]);
    throw error;
  }
}
