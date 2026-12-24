-- "Generate = No" for a lift stores ONE marker row (skipped = true, serialNo 'SKIPPED-<liftNo>',
-- no warranty/planned dates) so the lift moves to History. It is not a real serial: every reader
-- that treats rows as serials must exclude it.

ALTER TABLE "pfms_serial-number" ADD COLUMN IF NOT EXISTS skipped boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.sync_serials_to_ims()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_indent_no TEXT;
    v_all_serials TEXT;
BEGIN
    IF NEW.skipped THEN
        RETURN NEW;
    END IF;

    -- Resolve indentNo from the lift table using liftNo
    SELECT "indentNo"
    INTO v_indent_no
    FROM "pfms_lift"
    WHERE "liftNo" = NEW."liftNo"
    LIMIT 1;

    -- If no corresponding lift/indent is found, we cannot proceed
    IF v_indent_no IS NULL THEN
        RETURN NEW;
    END IF;

    -- Aggregate all serial numbers formatted with expiry/invoice date across all lifts for this indent
    SELECT string_agg(
        sn."serialNo" || ' - ' || COALESCE(
            to_char(sn."productExpiry", 'YYYY-MM-DD'),
            to_char(mr."invoiceDate", 'YYYY-MM-DD')
        ),
        ', '
    )
    INTO v_all_serials
    FROM "pfms_serial-number" sn
    JOIN "pfms_lift" l ON sn."liftNo" = l."liftNo"
    LEFT JOIN "pfms_material-received" mr ON sn."liftNo" = mr."liftNo"
    WHERE l."indentNo" = v_indent_no AND NOT sn.skipped;

    -- Update the serial numbers column in pfms_for_ims
    UPDATE "pfms_for_ims"
    SET
        "serial numbers" = v_all_serials,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "indent no." = v_indent_no;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.pfms_purchase_return_returnable_serials(p_lift_no text)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE
AS $function$
  SELECT s."serialNo" FROM "pfms_serial-number" s
  LEFT JOIN ims_serial_number i ON i."serialNo" = s."serialNo"
  WHERE s."liftNo" = p_lift_no AND NOT s.skipped AND (i.status IS NULL OR i.status = 'IN_STOCK');
$function$;
