"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FileText, Upload, X, Loader2, Search, Pencil, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { ClipboardList, History as HistoryIcon } from "lucide-react";
import { parseSheetDate, cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { GodownField } from "@/components/godown-field";
import BackgroundSyncBanner from "@/components/background-sync-banner";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import MaterialReceivedPending from "./material-received-pending";
import MaterialReceivedHistory from "./material-received-history";

// Module-scope cache + in-flight dedupe for the lean godown list (~100 B).
let cachedGodownOptions: string[] | null = null;
let godownsInFlight: Promise<string[]> | null = null;

async function loadGodownOptions(): Promise<string[]> {
    if (cachedGodownOptions) return cachedGodownOptions;
    if (!godownsInFlight) {
        godownsInFlight = fetch("/api/dropdowns?section=material-received-options")
            .then((res) => res.json())
            .then((json) => {
                if (!json?.success || !json.data) {
                    godownsInFlight = null;
                    return [];
                }
                const list: string[] = json.data.godownOptions || [];
                cachedGodownOptions = list;
                return list;
            })
            .catch((err) => {
                console.error("Failed to load godown options:", err);
                godownsInFlight = null;
                return [];
            });
    }
    return godownsInFlight;
}

const GST_RATES: Record<string, number> = {
    "0%": 0.0,
    "5%": 0.05,
    "12%": 0.12,
    "18%": 0.18,
    "28%": 0.28,
};

// Camera photos routinely come in at 3-10MB, and the bulk form can fire off
// up to 6 of these in one submit (item image + damage image x 3 rows).
// Vercel's serverless functions hard-cap request bodies at ~4.5MB regardless
// of any Next.js config, so anything over that returns a plain-text 413
// before our route code even runs. Downscaling images client-side keeps
// each upload well under that ceiling.
const MAX_IMAGE_DIMENSION = 1600;
const IMAGE_JPEG_QUALITY = 0.75;

const compressImageFile = (file: File): Promise<File> =>
    new Promise((resolve) => {
        if (!file.type.startsWith("image/") || file.type === "image/gif") {
            resolve(file);
            return;
        }

        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        img.onload = () => {
            URL.revokeObjectURL(objectUrl);

            const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.width, img.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);

            const ctx = canvas.getContext("2d");
            if (!ctx) {
                resolve(file);
                return;
            }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

            canvas.toBlob(
                (blob) => {
                    if (!blob) {
                        resolve(file);
                        return;
                    }
                    resolve(new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }));
                },
                "image/jpeg",
                IMAGE_JPEG_QUALITY
            );
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(file);
        };
        img.src = objectUrl;
    });

const uploadFileToDrive = async (file: File): Promise<string> => {
    const uploadFile = await compressImageFile(file);
    const formDataUpload = new FormData();
    formDataUpload.append("file", uploadFile);
    const res = await fetch("/api/upload-supabase", { method: "POST", body: formDataUpload });

    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(
            res.status === 413
                ? "Image is too large to upload even after compression. Please use a smaller file."
                : text || `Upload failed with status ${res.status}`
        );
    }

    const json = await res.json();
    return json.success ? (json.fileUrl || json.url || "") : "";
};

const PENDING_COLUMNS = [
    { key: "indentNumber", label: "Indent No." },
    { key: "planned6", label: "Planned" },
    { key: "liftNo", label: "Unit Tracking No." },
    { key: "warehouse", label: "Warehouse" },
    { key: "vendorName", label: "Vendor Name" },
    { key: "itemName", label: "Item Name" },
    { key: "poNumber", label: "PO Number" },
    { key: "nextFollowUpDate", label: "Next Follow-Up" },
    { key: "remarks", label: "Remarks" },
    { key: "liftingQty", label: "Dispatch Qty" },
    { key: "transporterName", label: "Transporter" },
    { key: "vehicleNo", label: "Vehicle No" },
    { key: "contactNo", label: "Contact No" },
    { key: "lrNo", label: "LR No" },
    { key: "dispatchDate", label: "Dispatch Date" },
    { key: "freightAmount", label: "Freight Amt" },
    { key: "advanceAmount", label: "Advance Amt" },
    { key: "paymentDate", label: "Payment Date" },
    { key: "paymentStatus", label: "Payment Status" },
    { key: "biltyCopy", label: "Bilty Copy" },
    { key: "poCopy", label: "PO Copy" },
] as const;

const HISTORY_COLUMNS = [
    { key: "indentNumber", label: "Indent No." },
    { key: "planned6", label: "Planned" },
    { key: "actual6", label: "Actual" },
    { key: "delay6", label: "Delay" },
    { key: "liftNo", label: "Unit Tracking No." },
    { key: "warehouse", label: "Warehouse" },
    { key: "vendorName", label: "Vendor Name" },
    { key: "itemName", label: "Item Name" },
    { key: "poNumber", label: "PO Number" },
    { key: "nextFollowUpDate", label: "Next Follow-Up" },
    { key: "remarks", label: "Remarks" },
    { key: "liftingQty", label: "Dispatch Qty" },
    { key: "transporterName", label: "Transporter" },
    { key: "vehicleNo", label: "Vehicle No" },
    { key: "contactNo", label: "Contact No" },
    { key: "lrNo", label: "LR No" },
    { key: "dispatchDate", label: "Dispatch Date" },
    { key: "freightAmount", label: "Freight Amt" },
    { key: "advanceAmount", label: "Advance Amt" },
    { key: "paymentDate", label: "Payment Date" },
    { key: "paymentStatus", label: "Payment Status" },
    { key: "biltyCopy", label: "Bilty Copy" },
    { key: "poCopy", label: "PO Copy" },
    { key: "invoiceType", label: "Invoice Type" },
    { key: "receiptLiftNumber", label: "Receipt Unit Tracking No." },
    { key: "receivedQty", label: "Received Qty" },
    { key: "invoiceDate", label: "Invoice Date" },
    { key: "invoiceNumber", label: "Invoice No." },
    { key: "extraFreight", label: "Extra Freight" },
    { key: "qcRequirement", label: "QC Required" },
    { key: "receivedItemImage", label: "Rec. Item Img" },
    { key: "billAttachment", label: "Bill Attach" },
    { key: "paymentAmountHydra", label: "Hydra Amt" },
    { key: "paymentAmountLabour", label: "Labour Amt" },
    { key: "paymentAmountHamali", label: "Hamali Amt" },
    { key: "damagedQty", label: "Damaged Qty" },
    { key: "damageReason", label: "Damage Reason" },
    { key: "damageImage", label: "Damage Image" },
] as const;

export default function MaterialReceived() {
    const { user: username, role, records: recordsAccess, defaultGodown } = useAuth();
    const isAdmin = role?.toUpperCase() === "ADMIN";
    const [open, setOpen] = useState(false);
    const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");

    // Admin-only History edit modal
    const [openEditModal, setOpenEditModal] = useState(false);
    const [editingRecord, setEditingRecord] = useState<any>(null);
    const [isSavingEdit, setIsSavingEdit] = useState(false);
    const [editFormData, setEditFormData] = useState({
        invoiceNumber: "", receivedQty: "", qcRequirement: "", billAttachment: null as File | string | null,
    });

    // Admin-only: bulk edit multiple History records at once — map keeps selected rows across pages.
    const [selectedHistoryIds, setSelectedHistoryIds] = useState<string[]>([]);
    const [selectedHistoryMap, setSelectedHistoryMap] = useState<Map<string, any>>(new Map());
    const [openBulkEditModal, setOpenBulkEditModal] = useState(false);
    const [isSavingBulkEdit, setIsSavingBulkEdit] = useState(false);
    const [bulkEditFormData, setBulkEditFormData] = useState({
        invoiceNumber: "", billAttachment: null as File | null,
    });

    const pendingColumnPanel = useColumnVisibility("pfms_material_received_cols_pending", PENDING_COLUMNS);
    const historyColumnPanel = useColumnVisibility("pfms_material_received_cols_history", HISTORY_COLUMNS);
    const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
    const visiblePendingColumnsList = useMemo(
        () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
        [pendingColumnPanel.visible]
    );
    const visibleHistoryColumnsList = useMemo(
        () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
        [historyColumnPanel.visible]
    );

    const [pendingRows, setPendingRows] = useState<any[]>([]);
    const [historyRows, setHistoryRows] = useState<any[]>([]);
    const [pendingCount, setPendingCount] = useState(0);
    const [historyCount, setHistoryCount] = useState(0);
    const [pendingPage, setPendingPage] = useState(1);
    const [historyPage, setHistoryPage] = useState(1);
    const [pendingPageSize, setPendingPageSize] = useState(25);
    const [historyPageSize, setHistoryPageSize] = useState(25);
    const [refreshNonce, setRefreshNonce] = useState(0);

    const [isLoading, setIsLoading] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const debouncedSearch = useDebounce(searchTerm, 400);
    const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
    const warehouseOptions = useWarehouseOptions();
    const [locationFilter, setLocationFilter] = useState("All");
    const [filterDialogOpen, setFilterDialogOpen] = useState(false);
    const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);
    const [godownOptions, setGodownOptions] = useState<string[]>([]);

    useEffect(() => {
        let cancelled = false;
        loadGodownOptions().then((opts) => {
            if (!cancelled) setGodownOptions(opts);
        });
        return () => {
            cancelled = true;
        };
    }, []);

    // Bulk State — map keeps selected rows across page changes.
    const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
    const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
    const [isBulkMode, setIsBulkMode] = useState(false);
    const [bulkItems, setBulkItems] = useState<{
        recordId: string;
        indentNumber: string;
        liftNumber: string;
        itemName: string;
        receivedQty: string;
        qcRequirement: string;
        warrantyClaim: string;
        duration: string;
        warrantyExpiry: string;
        productExpiry: string;
        productClaim: string;
        receivedItemImage: File | null;
        damageReceived: string;
        damagedQty: string;
        damageReason: string;
        damageImage: File | null;
        index: number;
    }[]>([]);
    const [commonData, setCommonData] = useState({
        invoiceNumber: "",
        invoiceDate: "",
        billAttachment: null as File | null,
        paymentAmountHydra: "",
        paymentAmountLabour: "",
        paymentAmountHamali: "",
        extraFreight: "",
        remarks: "",
        pkgAmount: "",
        pkgGST: "",
        warrantyClaim: "",
        godownLocation: "",
    });

    const getPkgTotals = useCallback((
        pkgAmount: string, pkgGST: string, count: number
    ) => {
        const base = parseFloat(pkgAmount) || 0;
        const gstRate = GST_RATES[pkgGST] ?? 0;
        const totalPkg = base + base * gstRate;
        const perItemPkgTotal = count > 0 ? totalPkg / count : 0;
        const perItemPkgBase = count > 0 ? base / count : 0;
        return { totalPkg, perItemPkgTotal, perItemPkgBase };
    }, []);

    useEffect(() => {
        setPendingPage(1);
        setHistoryPage(1);
    }, [debouncedSearch, locationFilter, indentFilter]);

    useEffect(() => {
        const page = activeTab === "pending" ? pendingPage : historyPage;
        const pageSize = activeTab === "pending" ? pendingPageSize : historyPageSize;
        const controller = new AbortController();
        setIsLoading(true);
        const qs = new URLSearchParams({
            tab: activeTab,
            page: String(page),
            pageSize: String(pageSize),
            search: debouncedSearch,
            location: locationFilter,
            indentFilter,
            role: role || "",
            records: recordsAccess || "",
        });
        fetch(`/api/material-received?${qs}`, { signal: controller.signal })
            .then((res) => res.json())
            .then((json) => {
                if (!json.success) {
                    toast.error(json.error || "Failed to load records");
                    return;
                }
                if (activeTab === "pending") setPendingRows(json.data || []);
                else setHistoryRows(json.data || []);
                setPendingCount(json.pendingCount || 0);
                setHistoryCount(json.historyCount || 0);
            })
            .catch((e) => {
                if (e.name !== "AbortError") {
                    console.error("Fetch error:", e);
                    toast.error("Failed to fetch data from database");
                }
            })
            .finally(() => setIsLoading(false));
        return () => controller.abort();
    }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearch, locationFilter, indentFilter, role, recordsAccess, refreshNonce]);

    const fetchData = useCallback(async () => {
        setRefreshNonce((n) => n + 1);
    }, []);

    // ---- Admin: edit a completed History record ----
    const handleOpenEditHistory = (record: any) => {
        setEditingRecord(record);
        setEditFormData({
            invoiceNumber: record.data.invoiceNumber || "",
            receivedQty: record.data.receivedQty || "",
            qcRequirement: record.data.qcRequirement || "no",
            billAttachment: record.data.billAttachment || null,
        });
        setOpenEditModal(true);
    };

    const handleSaveEditHistory = async () => {
        if (!editingRecord) return;
        setIsSavingEdit(true);
        try {
            let billUrl: string | null = typeof editFormData.billAttachment === "string" ? editFormData.billAttachment : null;
            if (editFormData.billAttachment instanceof File) {
                billUrl = await uploadFileToDrive(editFormData.billAttachment);
            }

            const res = await fetch("/api/material-received", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "editHistory",
                    liftNo: editingRecord.data.liftNo,
                    invoiceNumber: editFormData.invoiceNumber,
                    receivedQty: editFormData.receivedQty,
                    qcRequired: editFormData.qcRequirement,
                    billAttachment: billUrl,
                }),
            });
            const json = await res.json();
            if (!json.success) throw new Error(json.error || "Failed to save changes");

            // receivedQty/qcRequired drive Material Testing + Receipt in Tally gating.
            invalidateSidebarCounts();
            toast.success("Record updated — Material Testing / QC ledger synced where applicable.");
            setOpenEditModal(false);
            setEditingRecord(null);
            await fetchData();
        } catch (err: any) {
            toast.error(err.message || "Failed to save changes");
        } finally {
            setIsSavingEdit(false);
        }
    };

    // ---- Admin: bulk-edit multiple completed History records at once ----
    const handleOpenBulkEditHistory = () => {
        if (selectedHistoryIds.length < 2) return;
        const first = selectedHistoryMap.get(selectedHistoryIds[0]);
        const sameInvoice = selectedHistoryIds.every(
            (id) => selectedHistoryMap.get(id)?.data?.invoiceNumber === first?.data?.invoiceNumber
        );
        setBulkEditFormData({
            invoiceNumber: sameInvoice ? (first?.data?.invoiceNumber || "") : "",
            billAttachment: null,
        });
        setOpenBulkEditModal(true);
    };

    const handleSaveBulkEditHistory = async () => {
        if (selectedHistoryIds.length < 2) return;
        if (!bulkEditFormData.invoiceNumber.trim() && !bulkEditFormData.billAttachment) {
            toast.error("Enter an Invoice Number or attach a Bill to apply to the selected records.");
            return;
        }
        setIsSavingBulkEdit(true);
        try {
            const billUrl = bulkEditFormData.billAttachment
                ? await uploadFileToDrive(bulkEditFormData.billAttachment)
                : null;

            const results = await Promise.all(
                selectedHistoryIds.map(async (id) => {
                    const rec = selectedHistoryMap.get(id);
                    if (!rec) return { success: false, error: "Record not found locally" };
                    const res = await fetch("/api/material-received", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            action: "editHistory",
                            liftNo: rec.data.liftNo,
                            invoiceNumber: bulkEditFormData.invoiceNumber.trim() || undefined,
                            billAttachment: billUrl || undefined,
                        }),
                    });
                    return res.json();
                })
            );

            const failures = results.filter((r) => !r.success);
            if (failures.length > 0) {
                toast.error(`${failures.length} of ${selectedHistoryIds.length} record(s) failed: ${failures[0].error || "Unknown error"}`);
            } else {
                toast.success(`${selectedHistoryIds.length} record(s) updated successfully.`);
            }

            invalidateSidebarCounts();
            setOpenBulkEditModal(false);
            setSelectedHistoryIds([]);
            setSelectedHistoryMap(new Map());
            await fetchData();
        } catch (err: any) {
            toast.error(err.message || "Failed to save bulk changes");
        } finally {
            setIsSavingBulkEdit(false);
        }
    };

    const [form, setForm] = useState({
        itemName: "",
        liftNumber: "",
        receivedQty: "",
        invoiceNumber: "",
        invoiceDate: "",
        billAttachment: null as File | null,
        receivedItemImage: null as File | null,
        paymentAmountHydra: "",
        paymentAmountLabour: "",
        paymentAmountHamali: "",
        extraFreight: "",
        qcRequirement: "no",
        warrantyClaim: "",
        productClaim: "",
        duration: "",
        warrantyExpiry: "",
        productExpiry: "",
        remarks: "",
        pkgAmount: "",
        pkgGST: "",
        damageReceived: "",
        damagedQty: "",
        damageReason: "",
        damageImage: null as File | null,
        godownLocation: "",
    });

    const togglePendingRecord = useCallback((record: any) => {
        setSelectedRecordIds((prev) =>
            prev.includes(record.id) ? prev.filter((id) => id !== record.id) : [...prev, record.id]
        );
        setSelectedRecordsMap((prev) => {
            const next = new Map(prev);
            if (next.has(record.id)) next.delete(record.id);
            else next.set(record.id, record);
            return next;
        });
    }, []);

    const toggleAllPendingPage = useCallback(() => {
        const allSelected = pendingRows.length > 0 && pendingRows.every((r) => selectedRecordIds.includes(r.id));
        if (allSelected) {
            const drop = new Set(pendingRows.map((r) => r.id));
            setSelectedRecordIds((prev) => prev.filter((id) => !drop.has(id)));
            setSelectedRecordsMap((prev) => {
                const next = new Map(prev);
                drop.forEach((id) => next.delete(id));
                return next;
            });
        } else {
            const addIds = pendingRows.map((r) => r.id);
            setSelectedRecordIds((prev) => Array.from(new Set([...prev, ...addIds])));
            setSelectedRecordsMap((prev) => {
                const next = new Map(prev);
                pendingRows.forEach((r) => next.set(r.id, r));
                return next;
            });
        }
    }, [pendingRows, selectedRecordIds]);

    const toggleHistoryRecord = useCallback((record: any) => {
        setSelectedHistoryIds((prev) =>
            prev.includes(record.id) ? prev.filter((id) => id !== record.id) : [...prev, record.id]
        );
        setSelectedHistoryMap((prev) => {
            const next = new Map(prev);
            if (next.has(record.id)) next.delete(record.id);
            else next.set(record.id, record);
            return next;
        });
    }, []);

    const toggleAllHistoryPage = useCallback(() => {
        const allSelected = historyRows.length > 0 && historyRows.every((r) => selectedHistoryIds.includes(r.id));
        if (allSelected) {
            const drop = new Set(historyRows.map((r) => r.id));
            setSelectedHistoryIds((prev) => prev.filter((id) => !drop.has(id)));
            setSelectedHistoryMap((prev) => {
                const next = new Map(prev);
                drop.forEach((id) => next.delete(id));
                return next;
            });
        } else {
            const addIds = historyRows.map((r) => r.id);
            setSelectedHistoryIds((prev) => Array.from(new Set([...prev, ...addIds])));
            setSelectedHistoryMap((prev) => {
                const next = new Map(prev);
                historyRows.forEach((r) => next.set(r.id, r));
                return next;
            });
        }
    }, [historyRows, selectedHistoryIds]);

    const checkVendorPOMatch = useCallback((ids: string[]) => {
        if (ids.length === 0) return { match: false, vendor: "", po: "" };
        const first = selectedRecordsMap.get(ids[0]);
        if (!first) return { match: false, vendor: "", po: "" };
        const v = first.data.vendorName;
        const p = first.data.poNumber;
        for (let i = 1; i < ids.length; i++) {
            const rec = selectedRecordsMap.get(ids[i]);
            if (!rec || rec.data.vendorName !== v || rec.data.poNumber !== p)
                return { match: false, vendor: "", po: "" };
        }
        return { match: true, vendor: v, po: p };
    }, [selectedRecordsMap]);

    const handleBulkOpen = useCallback(() => {
        if (selectedRecordIds.length === 0) return;
        const { match } = checkVendorPOMatch(selectedRecordIds);
        if (selectedRecordIds.length > 1 && !match) {
            toast.error("All selected items must have the same Vendor and PO Number.", {
                style: { background: "red", color: "white", border: "none" }
            });
            return;
        }
        setIsBulkMode(true);
        setCommonData({
            invoiceNumber: "",
            invoiceDate: "",
            billAttachment: null,
            paymentAmountHydra: "",
            paymentAmountLabour: "",
            paymentAmountHamali: "",
            extraFreight: "",
            remarks: "",
            pkgAmount: "",
            pkgGST: "",
            warrantyClaim: "",
            godownLocation: defaultGodown || "",
        });
        const items = selectedRecordIds.map(id => {
            const rec = selectedRecordsMap.get(id);
            return {
                recordId: id,
                indentNumber: rec?.data?.indentNumber || "",
                liftNumber: rec?.data?.liftNo || "",
                itemName: rec?.data?.itemName || "",
                receivedQty: "",
                qcRequirement: "no",
                warrantyClaim: "no",
                duration: "",
                warrantyExpiry: "",
                productExpiry: "",
                productClaim: "no",
                receivedItemImage: null,
                damageReceived: "no",
                damagedQty: "",
                damageReason: "",
                damageImage: null,
                index: rec?.rowIndex || 0
            };
        });
        setBulkItems(items);
        setOpen(true);
    }, [selectedRecordIds, checkVendorPOMatch, selectedRecordsMap, defaultGodown]);

    const handleBulkSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        if (!commonData.billAttachment) {
            toast.error("Please attach the bill before submitting.", {
                style: { background: "red", color: "white", border: "none" }
            });
            return;
        }
        setIsSubmitting(true);
        try {
            const billUrlPromise = commonData.billAttachment
                ? uploadFileToDrive(commonData.billAttachment)
                : Promise.resolve("");

            const { perItemPkgBase } = getPkgTotals(
                commonData.pkgAmount,
                commonData.pkgGST,
                bulkItems.length
            );
            const pkgBaseStr = perItemPkgBase > 0 ? perItemPkgBase.toFixed(2) : "";

            const billUrl = await billUrlPromise;

            const recordsToProcess = [];

            for (const item of bulkItems) {
                const itemImgUrl = item.receivedItemImage
                    ? await uploadFileToDrive(item.receivedItemImage)
                    : "";

                let damageImageUrl = "";
                if (item.damageImage) {
                    damageImageUrl = await uploadFileToDrive(item.damageImage);
                }

                recordsToProcess.push({
                    liftNo: item.liftNumber,
                    form: {
                        invoiceType: "independent",
                        invoiceNumber: commonData.invoiceNumber,
                        invoiceDate: commonData.invoiceDate,
                        receivedQty: item.receivedQty,
                        receivedItemImage: itemImgUrl || null,
                        billAttachment: billUrl || null,
                        qcRequirement: item.qcRequirement,
                        extraFreight: commonData.extraFreight || null,
                        paymentAmountHydra: commonData.paymentAmountHydra || null,
                        paymentAmountLabour: commonData.paymentAmountLabour || null,
                        paymentAmountHamali: commonData.paymentAmountHamali || null,
                        remarks: commonData.remarks || "",
                        pkgAmount: pkgBaseStr || null,
                        pkgGST: commonData.pkgGST || null,
                        damagedQty: item.damagedQty || 0,
                        damageReason: item.damageReason || "",
                        damageImage: damageImageUrl || null,
                        warrantyClaim: item.warrantyClaim || null,
                        duration: item.duration || null,
                        warrantyExpiry: item.warrantyExpiry || null,
                        productExpiry: item.productExpiry || null,
                        productClaim: item.productClaim || null,
                        godownLocation: commonData.godownLocation || null
                    }
                });
            }

            const res = await fetch("/api/material-received", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    action: "recordMaterialReceived",
                    username,
                    records: recordsToProcess
                })
            });

            const result = await res.json();
            if (!res.ok || !result.success) {
                throw new Error(result.error || `Request failed with status ${res.status}`);
            }

            invalidateSidebarCounts();
            toast.success("Bulk Receipt recorded successfully!");
            setOpen(false);
            setSelectedRecordIds([]);
            setSelectedRecordsMap(new Map());
            setIsBulkMode(false);
            fetchData();
        } catch (error: any) {
            console.error(error);
            toast.error(error.message || "Error submitting bulk form");
        } finally {
            setIsSubmitting(false);
        }
    }, [commonData, bulkItems, getPkgTotals, fetchData, username]);

    const openModal = useCallback((rec: any) => {
        if (!rec) {
            toast.error("Record not found locally. Please refresh.");
            return;
        }
        setSelectedRecordIds([]);
        setSelectedRecordsMap(new Map([[rec.id, rec]]));
        setIsBulkMode(false);
        setSelectedRecordId(rec.id);
        setForm({
            itemName: rec.data.itemName || "",
            liftNumber: rec.data.liftNo || "",
            receivedQty: rec.data.liftingQty || "",
            invoiceNumber: rec.data.invoiceNumber || "",
            invoiceDate: "",
            billAttachment: null,
            receivedItemImage: null,
            paymentAmountHydra: "",
            paymentAmountLabour: "",
            paymentAmountHamali: "",
            extraFreight: "",
            qcRequirement: "no",
            warrantyClaim: "",
            productClaim: "",
            duration: "",
            warrantyExpiry: "",
            productExpiry: "",
            remarks: "",
            pkgAmount: "",
            pkgGST: "",
            damageReceived: "",
            damagedQty: "",
            damageReason: "",
            damageImage: null,
            godownLocation: defaultGodown || "",
        });
        setOpen(true);
    }, [defaultGodown]);

    const handleSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedRecordId) return;
        const rec = selectedRecordsMap.get(selectedRecordId);
        if (!rec) return;
        if (!form.billAttachment) {
            toast.error("Please attach the bill before submitting.", {
                style: { background: "red", color: "white", border: "none" }
            });
            return;
        }
        setIsSubmitting(true);
        try {
            const billPromise = form.billAttachment instanceof File
                ? uploadFileToDrive(form.billAttachment)
                : Promise.resolve(typeof form.billAttachment === "string" ? form.billAttachment : "");

            const imagePromise = form.receivedItemImage instanceof File
                ? uploadFileToDrive(form.receivedItemImage)
                : Promise.resolve(typeof form.receivedItemImage === "string" ? form.receivedItemImage : "");

            const [billUrl, imageUrl] = await Promise.all([billPromise, imagePromise]);

            let damageImageUrl = "";
            if (form.damageImage instanceof File) {
                damageImageUrl = await uploadFileToDrive(form.damageImage);
            } else if (typeof form.damageImage === "string") {
                damageImageUrl = form.damageImage;
            }

            const recordsToProcess = [{
                liftNo: rec.data.liftNo,
                form: {
                    invoiceType: "independent",
                    invoiceNumber: form.invoiceNumber,
                    invoiceDate: form.invoiceDate,
                    receivedQty: form.receivedQty,
                    receivedItemImage: imageUrl || null,
                    billAttachment: billUrl || null,
                    qcRequirement: form.qcRequirement,
                    extraFreight: form.extraFreight || null,
                    paymentAmountHydra: form.paymentAmountHydra || null,
                    paymentAmountLabour: form.paymentAmountLabour || null,
                    paymentAmountHamali: form.paymentAmountHamali || null,
                    remarks: form.remarks || "",
                    pkgAmount: form.pkgAmount || null,
                    pkgGST: form.pkgGST || null,
                    damagedQty: form.damagedQty || 0,
                    damageReason: form.damageReason || "",
                    damageImage: damageImageUrl || null,
                    warrantyClaim: form.warrantyClaim || null,
                    duration: form.duration || null,
                    warrantyExpiry: form.warrantyExpiry || null,
                    productExpiry: form.productExpiry || null,
                    productClaim: form.productClaim || null,
                    godownLocation: form.godownLocation || null
                }
            }];

            const res = await fetch("/api/material-received", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    action: "recordMaterialReceived",
                    username,
                    records: recordsToProcess
                })
            });

            const result = await res.json();
            if (!res.ok || !result.success) {
                throw new Error(result.error || `Request failed with status ${res.status}`);
            }

            invalidateSidebarCounts();
            toast.success("Receipt recorded successfully!");
            setOpen(false);
            fetchData();
        } catch (error: any) {
            console.error(error);
            toast.error(error.message || "Error submitting form");
        } finally {
            setIsSubmitting(false);
        }
    }, [selectedRecordId, selectedRecordsMap, form, fetchData, username]);

    const removeFile = useCallback((key: "billAttachment" | "receivedItemImage") => {
        setForm((f) => ({ ...f, [key]: null }));
    }, []);

    const formValid = useMemo(() =>
        !!(form.receivedQty &&
        form.invoiceNumber &&
        form.invoiceDate &&
        form.qcRequirement &&
        form.billAttachment &&
        form.warrantyClaim &&
        form.productClaim &&
        (form.productClaim !== "yes" || form.productExpiry) &&
        form.damageReceived &&
        (form.damageReceived !== "yes" || (form.damagedQty && form.damageReason))),
        [
            form.receivedQty,
            form.invoiceNumber,
            form.invoiceDate,
            form.qcRequirement,
            form.billAttachment,
            form.warrantyClaim,
            form.productClaim,
            form.productExpiry,
            form.damageReceived,
            form.damagedQty,
            form.damageReason
        ]);

    const qcField = (
        <div className="space-y-1.5">
            <Label>
                QC Required <span className="text-red-500">*</span>
            </Label>
            <Select
                value={form.qcRequirement}
                onValueChange={(v) => setForm({ ...form, qcRequirement: v })}
            >
                <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select..." />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="yes">Yes</SelectItem>
                    <SelectItem value="no">No</SelectItem>
                </SelectContent>
            </Select>
        </div>
    );

    const productClaimField = (
        <div className="space-y-1.5">
            <Label>Product Expiry <span className="text-red-500">*</span></Label>
            <Select
                value={form.productClaim}
                onValueChange={(v) => {
                    const newForm = { ...form, productClaim: v };
                    if (v === "no") {
                        newForm.productExpiry = "";
                    }
                    setForm(newForm);
                }}
            >
                <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select..." />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="yes">Yes</SelectItem>
                    <SelectItem value="no">No</SelectItem>
                </SelectContent>
            </Select>
        </div>
    );

    const productExpiryField = (
        <div className="space-y-1.5">
            <Label>Expiry Date <span className="text-red-500">*</span></Label>
            <div className="flex items-center gap-2">
                <Input
                    type="date"
                    value={form.productExpiry}
                    onChange={(e) => setForm({ ...form, productExpiry: e.target.value })}
                    className="flex-1"
                />
            </div>
        </div>
    );

    const warrantyClaimField = (
        <div className="space-y-1.5">
            <Label>Warranty Claim <span className="text-red-500">*</span></Label>
            <Select
                value={form.warrantyClaim}
                onValueChange={(v) => {
                    const newForm = { ...form, warrantyClaim: v };
                    if (v === "no") {
                        newForm.duration = "";
                        newForm.warrantyExpiry = "";
                    }
                    setForm(newForm);
                }}
            >
                <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select..." />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="yes">Yes</SelectItem>
                    <SelectItem value="no">No</SelectItem>
                </SelectContent>
            </Select>
        </div>
    );

    const warrantyExpiryAndDurationFields = (
        <>
            <div className="space-y-1.5">
                <Label>Duration (Months)</Label>
                <Input
                    type="number"
                    value={form.duration}
                    onChange={(e) => {
                        const duration = e.target.value;
                        const newForm = { ...form, duration };
                        if (form.invoiceDate && duration) {
                            const d = new Date(form.invoiceDate);
                            const months = parseInt(duration, 10);
                            if (!isNaN(d.getTime()) && !isNaN(months)) {
                                d.setMonth(d.getMonth() + months);
                                newForm.warrantyExpiry = d.toISOString().split("T")[0];
                            }
                        } else {
                            newForm.warrantyExpiry = "";
                        }
                        setForm(newForm);
                    }}
                    placeholder="Months"
                />
            </div>
            <div className="space-y-1.5">
                <Label>Warranty Expiry</Label>
                <Input
                    value={form.warrantyExpiry}
                    readOnly
                    className="bg-gray-100"
                    placeholder="Auto-calc"
                />
            </div>
        </>
    );

    return (
        <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
            <Tabs
                value={activeTab}
                onValueChange={(v) => {
                    setActiveTab(v as any);
                    setSelectedHistoryIds([]);
                    setSelectedHistoryMap(new Map());
                }}
                className="w-full flex-1 flex flex-col min-h-0 gap-2"
            >
                <div className="shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <TabsList className="bg-muted p-1 rounded-xl h-auto grid grid-cols-2 gap-1.5 border border-border w-full sm:w-auto shadow-2xs">
                            <TabsTrigger
                                value="pending"
                                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700"
                            >
                                <ClipboardList className="w-5 h-5 opacity-80 shrink-0" />
                                <span className="font-bold">Pending</span>
                                <Badge variant="secondary" className={cn(
                                    "px-2.5 py-0.5 font-extrabold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                                    activeTab === "pending" ? "bg-white text-red-600 shadow-xs" : "bg-red-100 text-red-700"
                                )}>
                                    {pendingCount}
                                </Badge>
                            </TabsTrigger>
                            <TabsTrigger
                                value="history"
                                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700"
                            >
                                <HistoryIcon className="w-5 h-5 opacity-80 shrink-0" />
                                <span className="font-bold">History</span>
                                <Badge variant="secondary" className={cn(
                                    "px-2.5 py-0.5 font-bold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                                    activeTab === "history" ? "bg-white text-emerald-600 shadow-xs" : "bg-green-100 text-green-800"
                                )}>
                                    {historyCount}
                                </Badge>
                            </TabsTrigger>
                        </TabsList>

                        <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
                            <Input
                                placeholder="Search Indent, Item, Vendor, PO, Invoice..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="h-9 pl-9 bg-card border-input focus:ring-ring focus:border-ring"
                            />
                        </div>

                        <button
                            type="button"
                            onClick={() => setFilterDialogOpen(true)}
                            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                        >
                            <SlidersHorizontal className="h-4 w-4" />
                            Filters
                            {activeFilterCount > 0 && (
                                <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{activeFilterCount}</span>
                            )}
                        </button>

                        <ColumnSelector
                            options={activeTab === "pending" ? PENDING_COLUMNS : HISTORY_COLUMNS}
                            visible={columnPanel.visible}
                            onToggle={columnPanel.toggle}
                            onSelectAll={columnPanel.showAll}
                            onHideAll={() => columnPanel.hideAll()}
                        />

                        <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
                            {activeTab === "pending" && selectedRecordIds.length > 1 && (
                                <Button
                                    onClick={handleBulkOpen}
                                    size="sm"
                                    className="h-9 px-3 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium"
                                >
                                    Bulk Record ({selectedRecordIds.length})
                                </Button>
                            )}

                            {activeTab === "history" && isAdmin && selectedHistoryIds.length > 1 && (
                                <Button
                                    onClick={handleOpenBulkEditHistory}
                                    size="sm"
                                    className="h-9 px-3 bg-amber-600 hover:bg-amber-700 text-white font-medium"
                                >
                                    <Pencil className="w-4 h-4 mr-1.5" /> Bulk Edit ({selectedHistoryIds.length})
                                </Button>
                            )}
                        </div>
                    </div>
                </div>

                {filterDialogOpen && (
                    <div
                        className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4"
                        onClick={() => setFilterDialogOpen(false)}
                    >
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-label="Filters"
                            className="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl bg-white shadow-xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between border-b px-5 py-3.5">
                                <h2 className="text-lg font-semibold text-slate-900">Filters</h2>
                                <button
                                    type="button"
                                    onClick={() => setFilterDialogOpen(false)}
                                    className="rounded-md p-1 text-muted-foreground hover:bg-accent"
                                    aria-label="Close"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold text-slate-700">Indent Wise Filter</label>
                                    <Select value={indentFilter} onValueChange={(val) => setIndentFilter(val as any)}>
                                        <SelectTrigger className="w-full border-input bg-card">
                                            <SelectValue placeholder="No Filter" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="no_filter">No Filter</SelectItem>
                                            <SelectItem value="increasing">Increasing</SelectItem>
                                            <SelectItem value="decreasing">Decreasing</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold text-slate-700">Location</label>
                                    <Select value={locationFilter} onValueChange={(val) => setLocationFilter(val)}>
                                        <SelectTrigger className="w-full border-input bg-card">
                                            <SelectValue placeholder="All Locations" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="All">All Locations</SelectItem>
                                            {warehouseOptions.map((loc) => (
                                                <SelectItem key={loc} value={loc}>{loc}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>

                            <div className="flex items-center justify-between border-t px-5 py-3">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIndentFilter("no_filter");
                                        setLocationFilter("All");
                                    }}
                                    className="text-sm font-medium text-slate-600 hover:text-slate-900"
                                >
                                    Clear All
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setFilterDialogOpen(false)}
                                    className="h-9 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                                >
                                    Done
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                <TabsContent value="pending" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
                    <MaterialReceivedPending
                        pending={pendingRows}
                        selectedRecordIds={selectedRecordIds}
                        onToggleRecord={togglePendingRecord}
                        onToggleAll={toggleAllPendingPage}
                        openModal={openModal}
                        columns={visiblePendingColumnsList}
                        page={pendingPage}
                        pageSize={pendingPageSize}
                        totalCount={pendingCount}
                        onPageChange={setPendingPage}
                        onPageSizeChange={(s) => { setPendingPageSize(s); setPendingPage(1); }}
                        loading={isLoading && activeTab === "pending"}
                    />
                </TabsContent>

                <TabsContent value="history" className="mt-0 flex-1 flex flex-col min-h-0 outline-none">
                    <MaterialReceivedHistory
                        completed={historyRows}
                        columns={visibleHistoryColumnsList}
                        isAdmin={isAdmin}
                        onEdit={handleOpenEditHistory}
                        selectedHistoryIds={selectedHistoryIds}
                        onToggleHistory={toggleHistoryRecord}
                        onToggleAllHistory={toggleAllHistoryPage}
                        page={historyPage}
                        pageSize={historyPageSize}
                        totalCount={historyCount}
                        onPageChange={setHistoryPage}
                        onPageSizeChange={(s) => { setHistoryPageSize(s); setHistoryPage(1); }}
                        loading={isLoading && activeTab === "history"}
                    />
                </TabsContent>
            </Tabs>

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="w-[calc(100%-2rem)] sm:max-w-4xl max-h-[85vh] sm:max-h-[90vh] flex flex-col p-4 sm:p-6">
                    <DialogHeader className="flex-shrink-0">
                        <DialogTitle>
                            {isBulkMode
                                ? "Bulk Material Receipt"
                                : "Record Material Receipt"}
                        </DialogTitle>
                    </DialogHeader>

                    {isBulkMode ? (
                        <form onSubmit={handleBulkSubmit} className="flex-1 overflow-y-auto space-y-4 p-4 pb-8 pr-2">
                            <div className="space-y-4">
                                <h3 className="font-semibold text-lg border-b pb-2">Items ({bulkItems.length})</h3>
                                <div className="border rounded-lg overflow-x-auto">
                                    <Table>
                                        <TableHeader className="bg-gray-50">
                                            <TableRow>
                                                <TableHead className="w-[200px]">Item Details</TableHead>
                                                <TableHead className="w-[120px]">Received Qty <span className="text-red-500">*</span></TableHead>
                                                <TableHead className="w-[120px]">QC Required <span className="text-red-500">*</span></TableHead>
                                                <TableHead className="w-[150px]">Item Image</TableHead>
                                                <TableHead className="w-[120px]">Warranty</TableHead>
                                                <TableHead className="w-[120px]">Damage Received</TableHead>
                                                {bulkItems.some(i => i.damageReceived === "yes") && (
                                                    <>
                                                        <TableHead className="w-[100px]">Damaged Qty</TableHead>
                                                        <TableHead className="w-[150px]">Reason</TableHead>
                                                        <TableHead className="w-[150px]">Damage Image</TableHead>
                                                    </>
                                                )}
                                                {bulkItems.some(i => i.warrantyClaim === "yes") && (
                                                    <>
                                                        <TableHead className="w-[100px]">Duration (M)</TableHead>
                                                        <TableHead className="w-[120px]">Warranty Expiry</TableHead>
                                                        <TableHead className="w-[180px]">Product Expiry</TableHead>
                                                    </>
                                                )}
                                                {!bulkItems.some(i => i.warrantyClaim === "yes") && (
                                                    <TableHead className="w-[180px]">Product Expiry</TableHead>
                                                )}
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {bulkItems.map((item, idx) => (
                                                <TableRow key={item.recordId}>
                                                    <TableCell className="text-xs">
                                                        <div className="font-bold">Ind: {item.indentNumber}</div>
                                                        <div>Lift: {item.liftNumber}</div>
                                                        <div className="text-gray-500 truncate max-w-[150px]" title={item.itemName}>{item.itemName}</div>
                                                    </TableCell>
                                                    <TableCell>
                                                        <Input
                                                            type="number"
                                                            value={item.receivedQty}
                                                            onChange={(e) => {
                                                                const newItems = [...bulkItems];
                                                                newItems[idx].receivedQty = e.target.value;
                                                                setBulkItems(newItems);
                                                            }}
                                                            className="h-8"
                                                            required
                                                        />
                                                    </TableCell>
                                                    <TableCell>
                                                        <Select
                                                            value={item.qcRequirement}
                                                            onValueChange={(v) => {
                                                                const newItems = [...bulkItems];
                                                                newItems[idx].qcRequirement = v;
                                                                setBulkItems(newItems);
                                                            }}
                                                        >
                                                            <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="yes">Yes</SelectItem>
                                                                <SelectItem value="no">No</SelectItem>
                                                            </SelectContent>
                                                        </Select>
                                                    </TableCell>
                                                    <TableCell>
                                                        <div className="space-y-1">
                                                            <input
                                                                id={`bulkItemImage-${idx}`}
                                                                type="file"
                                                                accept="image/*"
                                                                onChange={(e) => {
                                                                    const newItems = [...bulkItems];
                                                                    newItems[idx].receivedItemImage = e.target.files?.[0] || null;
                                                                    setBulkItems(newItems);
                                                                }}
                                                                className="hidden"
                                                            />
                                                            {!item.receivedItemImage ? (
                                                                <label
                                                                    htmlFor={`bulkItemImage-${idx}`}
                                                                    className="flex items-center justify-center h-8 border border-dashed rounded cursor-pointer hover:bg-gray-50 px-2"
                                                                >
                                                                    <Upload className="w-3 h-3 mr-1" />
                                                                    <span className="text-[10px]">Upload</span>
                                                                </label>
                                                            ) : (
                                                                <div className="flex items-center justify-between gap-1 p-1 bg-gray-50 border rounded">
                                                                    <span className="text-[10px] truncate max-w-[60px]">{item.receivedItemImage.name}</span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            const newItems = [...bulkItems];
                                                                            newItems[idx].receivedItemImage = null;
                                                                            setBulkItems(newItems);
                                                                        }}
                                                                        className="text-red-600"
                                                                    >
                                                                        <X className="w-3 h-3" />
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell>
                                                        <Select
                                                            value={item.warrantyClaim}
                                                            onValueChange={(v) => {
                                                                const newItems = [...bulkItems];
                                                                newItems[idx].warrantyClaim = v;
                                                                if (v === "no") {
                                                                    newItems[idx].duration = "";
                                                                    newItems[idx].warrantyExpiry = "";
                                                                }
                                                                setBulkItems(newItems);
                                                            }}
                                                        >
                                                            <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="yes">Yes</SelectItem>
                                                                <SelectItem value="no">No</SelectItem>
                                                            </SelectContent>
                                                        </Select>
                                                    </TableCell>
                                                    <TableCell>
                                                        <Select
                                                            value={item.damageReceived}
                                                            onValueChange={(v) => {
                                                                const newItems = [...bulkItems];
                                                                newItems[idx].damageReceived = v;
                                                                if (v === "no") {
                                                                    newItems[idx].damagedQty = "";
                                                                    newItems[idx].damageReason = "";
                                                                    newItems[idx].damageImage = null;
                                                                }
                                                                setBulkItems(newItems);
                                                            }}
                                                        >
                                                            <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="yes">Yes</SelectItem>
                                                                <SelectItem value="no">No</SelectItem>
                                                            </SelectContent>
                                                        </Select>
                                                    </TableCell>
                                                    {bulkItems.some(i => i.damageReceived === "yes") && (
                                                        <>
                                                            <TableCell>
                                                                {item.damageReceived === "yes" ? (
                                                                    <Input
                                                                        type="number"
                                                                        value={item.damagedQty}
                                                                        onChange={(e) => {
                                                                            const newItems = [...bulkItems];
                                                                            newItems[idx].damagedQty = e.target.value;
                                                                            setBulkItems(newItems);
                                                                        }}
                                                                        className="h-8"
                                                                        placeholder="Qty"
                                                                    />
                                                                ) : "-"}
                                                            </TableCell>
                                                            <TableCell>
                                                                {item.damageReceived === "yes" ? (
                                                                    <Input
                                                                        value={item.damageReason}
                                                                        onChange={(e) => {
                                                                            const newItems = [...bulkItems];
                                                                            newItems[idx].damageReason = e.target.value;
                                                                            setBulkItems(newItems);
                                                                        }}
                                                                        className="h-8"
                                                                        placeholder="Reason"
                                                                    />
                                                                ) : "-"}
                                                            </TableCell>
                                                            <TableCell>
                                                                {item.damageReceived === "yes" ? (
                                                                    <div className="space-y-1">
                                                                        <input
                                                                            id={`bulkDamageImage-${idx}`}
                                                                            type="file"
                                                                            accept="image/*"
                                                                            onChange={(e) => {
                                                                                const newItems = [...bulkItems];
                                                                                newItems[idx].damageImage = e.target.files?.[0] || null;
                                                                                setBulkItems(newItems);
                                                                            }}
                                                                            className="hidden"
                                                                        />
                                                                        {!item.damageImage ? (
                                                                            <label
                                                                                htmlFor={`bulkDamageImage-${idx}`}
                                                                                className="flex items-center justify-center h-8 border border-dashed rounded cursor-pointer hover:bg-gray-50 px-2"
                                                                            >
                                                                                <Upload className="w-3 h-3 mr-1" />
                                                                                <span className="text-[10px]">Upload</span>
                                                                            </label>
                                                                        ) : (
                                                                            <div className="flex items-center justify-between gap-1 p-1 bg-gray-50 border rounded">
                                                                                <span className="text-[10px] truncate max-w-[60px]">{item.damageImage.name}</span>
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => {
                                                                                        const newItems = [...bulkItems];
                                                                                        newItems[idx].damageImage = null;
                                                                                        setBulkItems(newItems);
                                                                                    }}
                                                                                    className="text-red-600"
                                                                                >
                                                                                    <X className="w-3 h-3" />
                                                                                </button>
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                ) : "-"}
                                                            </TableCell>
                                                        </>
                                                    )}
                                                    {bulkItems.some(i => i.warrantyClaim === "yes") && (
                                                        <>
                                                            <TableCell>
                                                                {item.warrantyClaim === "yes" ? (
                                                                    <Input
                                                                        type="number"
                                                                        value={item.duration}
                                                                        onChange={(e) => {
                                                                            const newItems = [...bulkItems];
                                                                            newItems[idx].duration = e.target.value;
                                                                            if (commonData.invoiceDate && e.target.value) {
                                                                                const date = new Date(commonData.invoiceDate);
                                                                                const months = parseInt(e.target.value, 10);
                                                                                if (!isNaN(date.getTime()) && !isNaN(months)) {
                                                                                    date.setMonth(date.getMonth() + months);
                                                                                    newItems[idx].warrantyExpiry = date.toISOString().split("T")[0];
                                                                                }
                                                                            } else {
                                                                                newItems[idx].warrantyExpiry = "";
                                                                            }
                                                                            setBulkItems(newItems);
                                                                        }}
                                                                        className="h-8"
                                                                        placeholder="Months"
                                                                    />
                                                                ) : "-"}
                                                            </TableCell>
                                                            <TableCell>
                                                                {item.warrantyClaim === "yes" ? (
                                                                    <Input
                                                                        value={item.warrantyExpiry}
                                                                        readOnly
                                                                        className="h-8 bg-gray-50 text-[10px]"
                                                                        placeholder="Auto-calc"
                                                                    />
                                                                ) : "-"}
                                                            </TableCell>
                                                            <TableCell>
                                                                <Input
                                                                    type="date"
                                                                    value={item.productExpiry}
                                                                    onChange={(e) => {
                                                                        const newItems = [...bulkItems];
                                                                        newItems[idx].productExpiry = e.target.value;
                                                                        setBulkItems(newItems);
                                                                    }}
                                                                    className="h-8 text-[10px]"
                                                                />
                                                            </TableCell>
                                                        </>
                                                    )}
                                                    {!bulkItems.some(i => i.warrantyClaim === "yes") && (
                                                        <TableCell>
                                                            <Input
                                                                type="date"
                                                                value={item.productExpiry}
                                                                onChange={(e) => {
                                                                    const newItems = [...bulkItems];
                                                                    newItems[idx].productExpiry = e.target.value;
                                                                    setBulkItems(newItems);
                                                                }}
                                                                className="h-8 text-[10px]"
                                                            />
                                                        </TableCell>
                                                    )}
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                            </div>

                            <div className="bg-gray-50 p-4 rounded-lg space-y-4">
                                <h3 className="font-semibold text-lg border-b pb-2">Common Details</h3>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <Label>Invoice Date <span className="text-red-500">*</span></Label>
                                        <Input
                                            type="date"
                                            value={commonData.invoiceDate}
                                            onChange={(e) => {
                                                const newDate = e.target.value;
                                                setCommonData({ ...commonData, invoiceDate: newDate });
                                                if (newDate) {
                                                    const updatedItems = bulkItems.map(item => {
                                                        if (item.warrantyClaim === "yes" && item.duration) {
                                                            const d = new Date(newDate);
                                                            const months = parseInt(item.duration, 10);
                                                            if (!isNaN(d.getTime()) && !isNaN(months)) {
                                                                d.setMonth(d.getMonth() + months);
                                                                return { ...item, warrantyExpiry: d.toISOString().split("T")[0] };
                                                            }
                                                        }
                                                        return item;
                                                    });
                                                    setBulkItems(updatedItems);
                                                }
                                            }}
                                            required
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label>Invoice No. <span className="text-red-500">*</span></Label>
                                        <Input
                                            value={commonData.invoiceNumber}
                                            onChange={(e) => setCommonData({ ...commonData, invoiceNumber: e.target.value })}
                                            required
                                        />
                                    </div>

                                    <GodownField
                                        label="Receiving into (godown)"
                                        value={commonData.godownLocation}
                                        onChange={(v) => setCommonData({ ...commonData, godownLocation: v })}
                                        options={godownOptions}
                                        lockedTo={defaultGodown}
                                    />

                                    <div className="space-y-1.5 col-span-2">
                                        <Label>Bill Attachment <span className="text-red-500">*</span></Label>
                                        <input
                                            id="bulkBillAttachment"
                                            type="file"
                                            accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                                            onChange={(e) => setCommonData({ ...commonData, billAttachment: e.target.files?.[0] || null })}
                                            className="hidden"
                                        />
                                        <label
                                            htmlFor="bulkBillAttachment"
                                            className="flex items-center justify-center w-full p-2 border-2 border-dashed border-gray-200 hover:border-gray-300 hover:bg-slate-50 rounded-lg cursor-pointer transition-all h-[80px]"
                                        >
                                            <Upload className="w-4 h-4 text-gray-400 mr-2" />
                                            <span className="text-xs text-gray-500 font-medium">Upload Bill</span>
                                        </label>
                                        {commonData.billAttachment && (
                                            <div className="mt-2 p-2 bg-gray-50 border rounded flex items-center justify-between">
                                                <div className="flex items-center">
                                                    <FileText className="w-4 h-4 text-gray-500 mr-2" />
                                                    <span className="text-sm text-gray-700">
                                                        {commonData.billAttachment.name}
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setCommonData(prev => ({ ...prev, billAttachment: null }))}
                                                    className="text-red-600 hover:text-red-800"
                                                >
                                                    <X className="w-4 h-4" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div className="border rounded-lg p-4 bg-amber-50 space-y-3">
                                    <h4 className="font-semibold text-sm">Packaging / Forwarding
                                        <span className="text-xs font-normal text-gray-500 ml-2">(shared, divided equally among selected indents)</span>
                                    </h4>
                                    <div className="grid grid-cols-3 gap-3">
                                        <div className="space-y-1.5">
                                            <Label>Amount</Label>
                                            <Input
                                                type="number"
                                                step="0.01"
                                                value={commonData.pkgAmount}
                                                onChange={(e) => setCommonData({ ...commonData, pkgAmount: e.target.value })}
                                                placeholder="0.00"
                                                className="bg-white"
                                            />
                                        </div>
                                        <div className="space-y-1.5">
                                            <Label>GST on Packaging</Label>
                                            <Select value={commonData.pkgGST} onValueChange={(v) => setCommonData({ ...commonData, pkgGST: v })}>
                                                <SelectTrigger className="w-full bg-white"><SelectValue placeholder="Select GST" /></SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="0%">0%</SelectItem>
                                                    <SelectItem value="5%">5%</SelectItem>
                                                    <SelectItem value="12%">12%</SelectItem>
                                                    <SelectItem value="18%">18%</SelectItem>
                                                    <SelectItem value="28%">28%</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <div className="space-y-1.5">
                                            <Label>Total Packaging</Label>
                                            <Input
                                                type="number"
                                                step="0.01"
                                                value={getPkgTotals(commonData.pkgAmount, commonData.pkgGST, bulkItems.length).totalPkg.toFixed(2)}
                                                readOnly
                                                className="bg-gray-100 cursor-not-allowed font-semibold"
                                            />
                                        </div>
                                    </div>
                                    <p className="text-xs text-amber-700">Per item share: ₹{getPkgTotals(commonData.pkgAmount, commonData.pkgGST, bulkItems.length).perItemPkgTotal.toFixed(2)}</p>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                    <div className="space-y-1.5">
                                        <Label>Hydra Amt</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={commonData.paymentAmountHydra}
                                            onChange={(e) => setCommonData({ ...commonData, paymentAmountHydra: e.target.value })}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label>Labour Amt</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={commonData.paymentAmountLabour}
                                            onChange={(e) => setCommonData({ ...commonData, paymentAmountLabour: e.target.value })}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label>Hamali Amt</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={commonData.paymentAmountHamali}
                                            onChange={(e) => setCommonData({ ...commonData, paymentAmountHamali: e.target.value })}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label>Extra Freight</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={commonData.extraFreight}
                                            onChange={(e) => setCommonData({ ...commonData, extraFreight: e.target.value })}
                                        />
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <Label>Remarks</Label>
                                    <textarea
                                        value={commonData.remarks}
                                        onChange={(e) => setCommonData({ ...commonData, remarks: e.target.value })}
                                        className="w-full min-h-24 px-3 py-2 border border-gray-300 rounded resize-none"
                                        rows={3}
                                    />
                                </div>
                            </div>
                        </form>
                    ) : (
                        <form
                            onSubmit={handleSubmit}
                            className="flex-1 overflow-y-auto space-y-4 p-4 pb-8 pr-2"
                        >
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                <div className="space-y-1.5 sm:col-span-2">
                                    <Label>Item Name</Label>
                                    <Input
                                        value={form.itemName}
                                        readOnly
                                        className="bg-gray-50 border-blue-200"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label>Unit Tracking No.</Label>
                                    <Input
                                        value={form.liftNumber}
                                        readOnly
                                        className="bg-gray-50"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label>
                                        Received Qty <span className="text-red-500">*</span>
                                    </Label>
                                    <Input
                                        type="number"
                                        value={form.receivedQty}
                                        onChange={(e) =>
                                            setForm({ ...form, receivedQty: e.target.value })
                                        }
                                        required
                                        placeholder="0"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1.5">
                                    <Label>
                                        Invoice Date <span className="text-red-500">*</span>
                                    </Label>
                                    <Input
                                        type="date"
                                        value={form.invoiceDate}
                                        onChange={(e) =>
                                            setForm({ ...form, invoiceDate: e.target.value })
                                        }
                                        required
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <Label>
                                        Invoice No. <span className="text-red-500">*</span>
                                    </Label>
                                    <Input
                                        value={form.invoiceNumber}
                                        onChange={(e) =>
                                            setForm({ ...form, invoiceNumber: e.target.value })
                                        }
                                        required
                                        placeholder="Invoice #"
                                    />
                                </div>

                                <GodownField
                                    label="Receiving into (godown)"
                                    value={form.godownLocation}
                                    onChange={(v) => setForm({ ...form, godownLocation: v })}
                                    options={godownOptions}
                                    lockedTo={defaultGodown}
                                />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                {qcField}
                                {productClaimField}
                                {form.productClaim === "yes" && productExpiryField}
                                {warrantyClaimField}
                                {form.warrantyClaim === "yes" && warrantyExpiryAndDurationFields}
                            </div>

                            <div className="space-y-3">
                                <div className="grid grid-cols-3 gap-3">
                                    <div className="space-y-1.5">
                                        <Label>Damage Received <span className="text-red-500">*</span></Label>
                                        <Select
                                            value={form.damageReceived}
                                            onValueChange={(v) => {
                                                const newForm = { ...form, damageReceived: v };
                                                if (v === "no") {
                                                    newForm.damagedQty = "";
                                                    newForm.damageReason = "";
                                                    newForm.damageImage = null;
                                                }
                                                setForm(newForm);
                                            }}
                                        >
                                            <SelectTrigger className="w-full">
                                                <SelectValue placeholder="Select..." />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="yes">Yes</SelectItem>
                                                <SelectItem value="no">No</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>
                            </div>

                            {form.damageReceived === "yes" && (
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-red-50/50 p-3 rounded-lg border border-red-100">
                                    <div className="space-y-1.5">
                                        <Label className="text-red-900 font-medium">Damaged Qty <span className="text-red-500">*</span></Label>
                                        <Input
                                            type="number"
                                            value={form.damagedQty}
                                            onChange={(e) => setForm({ ...form, damagedQty: e.target.value })}
                                            placeholder="0"
                                            required
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label className="text-red-900 font-medium">Reason <span className="text-red-500">*</span></Label>
                                        <Input
                                            value={form.damageReason}
                                            onChange={(e) => setForm({ ...form, damageReason: e.target.value })}
                                            placeholder="Why is it damaged?"
                                            required
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label className="text-red-900 font-medium">Damage Image</Label>
                                        <input
                                            id="damageImage"
                                            type="file"
                                            accept="image/*"
                                            onChange={(e) => setForm({ ...form, damageImage: e.target.files?.[0] || null })}
                                            className="hidden"
                                        />
                                        <label
                                            htmlFor="damageImage"
                                            className="flex items-center justify-center w-full h-10 border border-dashed border-red-300 rounded cursor-pointer hover:bg-red-100"
                                        >
                                            <Upload className="w-4 h-4 mr-2 text-red-500" />
                                            <span className="text-sm">Upload</span>
                                        </label>
                                        {form.damageImage && (
                                            <div className="mt-1 flex items-center justify-between text-xs text-red-700">
                                                <span className="truncate">{form.damageImage.name}</span>
                                                <button type="button" onClick={() => setForm({ ...form, damageImage: null })}>
                                                    <X className="w-3 h-3" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1.5">
                                    <Label>Received Item Image</Label>
                                    <input
                                        id="receivedItemImage"
                                        type="file"
                                        accept=".jpg,.jpeg,.png"
                                        onChange={(e) =>
                                            setForm({
                                                ...form,
                                                receivedItemImage: e.target.files?.[0] ?? null,
                                            })
                                        }
                                        className="hidden"
                                    />
                                    <label
                                        htmlFor="receivedItemImage"
                                        className="flex items-center justify-center w-full p-2 border-2 border-dashed border-gray-200 hover:border-gray-300 hover:bg-slate-50 rounded-lg cursor-pointer transition-all h-[80px]"
                                    >
                                        <Upload className="w-4 h-4 text-gray-400 mr-2" />
                                        <span className="text-xs text-gray-500 font-medium">Upload Image</span>
                                    </label>
                                    {form.receivedItemImage && (
                                        <div className="mt-2 p-2 bg-gray-50 border rounded flex items-center justify-between">
                                            <div className="flex items-center">
                                                <FileText className="w-4 h-4 text-gray-500 mr-2" />
                                                <span className="text-sm text-gray-700">
                                                    {form.receivedItemImage.name}
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => removeFile("receivedItemImage")}
                                                className="text-red-600 hover:text-red-800"
                                            >
                                                <X className="w-4 h-4" />
                                            </button>
                                        </div>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <Label>Bill Attachment <span className="text-red-500">*</span></Label>
                                    <input
                                        id="billAttachment"
                                        type="file"
                                        accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                                        onChange={(e) =>
                                            setForm({
                                                ...form,
                                                billAttachment: e.target.files?.[0] ?? null,
                                            })
                                        }
                                        className="hidden"
                                    />
                                    <label
                                        htmlFor="billAttachment"
                                        className="flex items-center justify-center w-full p-2 border-2 border-dashed border-gray-200 hover:border-gray-300 hover:bg-slate-50 rounded-lg cursor-pointer transition-all h-[80px]"
                                    >
                                        <Upload className="w-4 h-4 text-gray-400 mr-2" />
                                        <span className="text-xs text-gray-500 font-medium">Upload Bill</span>
                                    </label>
                                    {form.billAttachment && (
                                        <div className="mt-2 p-2 bg-gray-50 border rounded flex items-center justify-between">
                                            <div className="flex items-center">
                                                <FileText className="w-4 h-4 text-gray-500 mr-2" />
                                                <span className="text-sm text-gray-700">
                                                    {form.billAttachment.name}
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => removeFile("billAttachment")}
                                                className="text-red-600 hover:text-red-800"
                                            >
                                                <X className="w-4 h-4" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="space-y-3">
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 border-b pb-1 mb-2">Others Payment Head</h3>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                    <div className="space-y-1.5">
                                        <Label>Hydra Amount</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={form.paymentAmountHydra}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    paymentAmountHydra: e.target.value,
                                                })
                                            }
                                            placeholder="0.00"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label>Labour Amount</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={form.paymentAmountLabour}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    paymentAmountLabour: e.target.value,
                                                })
                                            }
                                            placeholder="0.00"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label>Hamali Amount</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={form.paymentAmountHamali}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    paymentAmountHamali: e.target.value,
                                                })
                                            }
                                            placeholder="0.00"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label>Extra Freight</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            value={form.extraFreight}
                                            onChange={(e) =>
                                                setForm({
                                                    ...form,
                                                    extraFreight: e.target.value,
                                                })
                                            }
                                            placeholder="0.00"
                                        />
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-amber-50 p-3 rounded-lg border border-amber-100">
                                <div className="space-y-1.5">
                                    <Label>Packaging Amount</Label>
                                    <Input
                                        type="number"
                                        step="0.01"
                                        value={form.pkgAmount}
                                        onChange={(e) => setForm({ ...form, pkgAmount: e.target.value })}
                                        placeholder="0.00"
                                        className="bg-white border-amber-200"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label>GST on Packaging</Label>
                                    <Select
                                        value={form.pkgGST}
                                        onValueChange={(v) => setForm({ ...form, pkgGST: v })}
                                    >
                                        <SelectTrigger className="w-full bg-white border-amber-200">
                                            <SelectValue placeholder="Select GST..." />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="0%">0%</SelectItem>
                                            <SelectItem value="5%">5%</SelectItem>
                                            <SelectItem value="12%">12%</SelectItem>
                                            <SelectItem value="18%">18%</SelectItem>
                                            <SelectItem value="28%">28%</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="space-y-1.5">
                                    <Label>Total Packaging Amt</Label>
                                    <Input
                                        type="number"
                                        step="0.01"
                                        value={getPkgTotals(form.pkgAmount, form.pkgGST, 1).totalPkg.toFixed(2)}
                                        readOnly
                                        className="bg-gray-100 cursor-not-allowed font-semibold"
                                    />
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <Label>Remarks (Optional)</Label>
                                <textarea
                                    value={form.remarks}
                                    onChange={(e) =>
                                        setForm({ ...form, remarks: e.target.value })
                                    }
                                    className="w-full min-h-24 px-3 py-2 border border-gray-300 rounded resize-none"
                                    rows={3}
                                />
                            </div>
                        </form>
                    )}

                    <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2 border-t">
                        <Button type="button" variant="outline" onClick={() => setOpen(false)} className="w-full sm:w-auto">
                            Cancel
                        </Button>
                        {isBulkMode ? (
                            <Button 
                                onClick={handleBulkSubmit}
                                disabled={isSubmitting || bulkItems.some(i => !i.receivedQty || !i.qcRequirement || (i.damageReceived === "yes" && (!i.damagedQty || !i.damageReason)))} 
                                className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white"
                            >
                                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                                Submit Bulk
                            </Button>
                        ) : (
                            <Button
                                onClick={handleSubmit}
                                disabled={!formValid || isSubmitting}
                                className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white"
                            >
                                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                                Submit Receipt
                            </Button>
                        )}
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Admin: Edit History record modal */}
            <Dialog open={openEditModal} onOpenChange={setOpenEditModal}>
                <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md max-h-[85vh] flex flex-col p-4 sm:p-6 bg-white">
                    <DialogHeader className="shrink-0">
                        <DialogTitle className="text-amber-950">
                            Edit Material Received — {editingRecord?.data?.liftNo}
                        </DialogTitle>
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
                            ⚠️ Received Qty / QC Required edits are blocked once this lift has reached Serial Generation / Receipt in Tally, or once QC/Repair has recorded any progress.
                        </p>
                    </DialogHeader>
                    <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1 -mr-1">
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-slate-700">Invoice Number</Label>
                            <Input
                                value={editFormData.invoiceNumber}
                                onChange={(e) => setEditFormData((prev) => ({ ...prev, invoiceNumber: e.target.value }))}
                                className="h-9 text-sm"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-slate-700">Received Qty</Label>
                            <Input
                                type="number"
                                step="0.01"
                                value={editFormData.receivedQty}
                                onChange={(e) => setEditFormData((prev) => ({ ...prev, receivedQty: e.target.value }))}
                                className="h-9 text-sm"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-slate-700">QC Required</Label>
                            <Select
                                value={editFormData.qcRequirement}
                                onValueChange={(v) => setEditFormData((prev) => ({ ...prev, qcRequirement: v }))}
                            >
                                <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="yes">Yes</SelectItem>
                                    <SelectItem value="no">No</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-slate-700">Bill Attachment</Label>
                            <Input
                                type="file"
                                accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                                onChange={(e) => setEditFormData((prev) => ({ ...prev, billAttachment: e.target.files?.[0] || prev.billAttachment }))}
                                className="h-9 text-sm"
                            />
                            {typeof editFormData.billAttachment === "string" && editFormData.billAttachment && (
                                <a href={editFormData.billAttachment} target="_blank" rel="noopener noreferrer" className="text-xs text-amber-700 hover:underline">
                                    View current Bill Attachment
                                </a>
                            )}
                        </div>
                    </div>
                    <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
                        <Button variant="outline" onClick={() => setOpenEditModal(false)} disabled={isSavingEdit} className="w-full sm:w-auto">Cancel</Button>
                        <Button onClick={handleSaveEditHistory} disabled={isSavingEdit} className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white">
                            {isSavingEdit ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
                            Save Changes
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Admin: Bulk-edit multiple History records at once */}
            <Dialog open={openBulkEditModal} onOpenChange={setOpenBulkEditModal}>
                <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md max-h-[85vh] flex flex-col p-4 sm:p-6 bg-white">
                    <DialogHeader className="shrink-0">
                        <DialogTitle className="text-amber-950">
                            Bulk Edit — {selectedHistoryIds.length} records
                        </DialogTitle>
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
                            Applies the same Invoice Number / Bill Attachment to every selected record. Leave a field unchanged to keep each record's existing value.
                        </p>
                    </DialogHeader>
                    <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1 -mr-1">
                        <div className="max-h-28 overflow-y-auto rounded-lg border bg-slate-50 px-3 py-2 text-xs text-slate-600 space-y-1">
                            {selectedHistoryIds.map((id) => {
                                const rec = selectedHistoryMap.get(id);
                                return (
                                    <div key={id} className="flex justify-between">
                                        <span>{rec?.data?.indentNumber || "-"}</span>
                                        <span className="text-slate-400">{rec?.data?.liftNo || "-"}</span>
                                    </div>
                                );
                            })}
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-slate-700">Invoice Number</Label>
                            <Input
                                value={bulkEditFormData.invoiceNumber}
                                onChange={(e) => setBulkEditFormData((prev) => ({ ...prev, invoiceNumber: e.target.value }))}
                                className="h-9 text-sm"
                                placeholder="Leave blank to keep existing values"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-slate-700">Bill Attachment</Label>
                            <Input
                                type="file"
                                accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                                onChange={(e) => setBulkEditFormData((prev) => ({ ...prev, billAttachment: e.target.files?.[0] || null }))}
                                className="h-9 text-sm"
                            />
                        </div>
                    </div>
                    <DialogFooter className="shrink-0 flex-col-reverse sm:flex-row gap-2 pt-2">
                        <Button variant="outline" onClick={() => setOpenBulkEditModal(false)} disabled={isSavingBulkEdit} className="w-full sm:w-auto">Cancel</Button>
                        <Button onClick={handleSaveBulkEditHistory} disabled={isSavingBulkEdit} className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white">
                            {isSavingBulkEdit ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
                            Save Changes
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <BackgroundSyncBanner visible={isSavingEdit || isSavingBulkEdit} />
        </div>
    );
}
