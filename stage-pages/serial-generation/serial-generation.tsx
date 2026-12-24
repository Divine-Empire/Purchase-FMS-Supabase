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
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Loader2, Search, ShieldAlert, Eye, Printer, PlusCircle, Check, ChevronsUpDown, Download, X, ClipboardList, History, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { cn, formatDate, parseSheetDate, getFmsTimestamp, formatDateTimeDash } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { invalidateSidebarCounts } from "@/lib/sidebar-events";
import { useWarehouseOptions } from "@/hooks/use-warehouse-options";
import { useDebounce } from "@/hooks/use-debounce";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { ColumnSelector } from "@/components/column-selector";
import { Label } from "@/components/ui/label";
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from "@/components/ui/command";
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover";
import QRCode from "qrcode";
import SerialGenerationPending from "./serial-generation-pending";
import SerialGenerationHistory from "./serial-generation-history";

const getDirectDriveLink = (url: string) => {
    if (!url) return "";
    const match = url.match(/\/d\/(.+?)\/(view|edit)/) || url.match(/id=(.+?)(&|$)/);
    if (match && match[1]) {
        return `https://drive.google.com/uc?export=view&id=${match[1]}`;
    }
    return url;
};

const getGoogleDriveViewLink = (url: string) => {
    if (!url) return "";
    const match = url.match(/\/d\/(.+?)\/(view|edit)/) || url.match(/id=(.+?)(&|$)/);
    if (match && match[1]) {
        return `https://drive.google.com/file/d/${match[1]}/view`;
    }
    return url;
};

const LocalQRPreview = ({ itemName, itemCode, serialNo, expiryDate }: { itemName: string, itemCode: string, serialNo: string, expiryDate?: string }) => {
    const [qrUrl, setQrUrl] = useState<string>("");

    useEffect(() => {
        let active = true;
        const generate = async () => {
            try {
                const dataUrl = await generateLabelPngDataUrl(itemName, itemCode, serialNo, expiryDate || "");
                if (active) {
                    setQrUrl(dataUrl);
                }
            } catch (err) {
                console.error("Failed to generate local QR code", err);
            }
        };
        generate();
        return () => {
            active = false;
        };
    }, [itemName, itemCode, serialNo, expiryDate]);

    if (!qrUrl) {
        return (
            <div className="h-[140px] w-[350px] flex items-center justify-center bg-slate-50 border rounded-lg animate-pulse">
                <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
            </div>
        );
    }

    return (
        <img
            src={qrUrl}
            alt="Sample QR Label"
            className="max-w-full h-auto w-[350px] border shadow-sm rounded-lg"
        />
    );
};

const formatDateDash = (date: any) => formatDateTimeDash(date);

const PENDING_COLUMNS = [
    { key: "indentNo", label: "Indent No." },
    { key: "planned", label: "Planned" },
    { key: "liftNo", label: "Unit Tracking No." },
    { key: "vendorName", label: "Vendor Name" },
    { key: "itemName", label: "Item Name" },
    { key: "invoiceNo", label: "Invoice No." },
    { key: "invoiceDate", label: "Invoice Date" },
    { key: "invoiceCopy", label: "Invoice Copy" },
    { key: "poNumber", label: "PO Number" },
    { key: "poCopy", label: "PO Copy" },
    { key: "readyQty", label: "Ready Qty" },
    { key: "warrantyExpiry", label: "Warranty Expiry" },
    { key: "productExpiry", label: "Product Expiry" },
] as const;

const HISTORY_COLUMNS = [
    { key: "indentNo", label: "Indent No." },
    { key: "planned", label: "Planned" },
    { key: "actual", label: "Actual" },
    { key: "delay", label: "Delay" },
    { key: "liftNo", label: "Unit Tracking No." },
    { key: "vendorName", label: "Vendor Name" },
    { key: "itemName", label: "Item Name" },
    { key: "invoiceNo", label: "Invoice No." },
    { key: "invoiceDate", label: "Invoice Date" },
    { key: "invoiceCopy", label: "Invoice Copy" },
    { key: "poNumber", label: "PO Number" },
    { key: "poCopy", label: "PO Copy" },
    { key: "receivedQty", label: "Received Qty" },
    { key: "warrantyExpiry", label: "Warranty Expiry" },
    { key: "productExpiry", label: "Product Expiry" },
    { key: "actions", label: "Action" },
] as const;

interface WarrantyEntry {
    serialNo: string;
    auto?: boolean;
}

const toBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(blob);
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = (error) => reject(error);
    });

const dataURLtoBlob = (dataurl: string) => {
    const arr = dataurl.split(',');
    const mimeMatch = arr[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/png';
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
};

const uploadFileToDrive = async (
    blob: Blob,
    fileName: string
): Promise<string> => {
    const file = new File([blob], fileName, { type: "image/png" });
    const formDataUpload = new FormData();
    formDataUpload.append("file", file);
    const res = await fetch("/api/upload-supabase", { method: "POST", body: formDataUpload });
    const json = await res.json();
    return json.success ? (json.fileUrl || json.url || "") : "";
};

const codeMap: Record<string, string> = {
    "0": "0", "1": "A", "2": "B", "3": "C", "4": "D",
    "5": "E", "6": "F", "7": "G", "8": "H", "9": "I"
};

const encodeExpiryDate = (dateStr: string) => {
    if (!dateStr) return "";
    try {
        const parts = dateStr.split("-"); // YYYY-MM-DD
        if (parts.length < 2) return "";
        const year = parts[0].slice(2); // YY
        const month = parts[1]; // MM
        const encode = (s: string) => s.split("").map(c => codeMap[c] || c).join("");
        return `${encode(month)}-${encode(year)}`;
    } catch (e) {
        return "";
    }
};

const getTextWrapLines = (
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number
): string[] => {
    const words = text.split(" ");
    const lines: string[] = [];
    let currentLine = "";

    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const testLine = currentLine ? currentLine + " " + word : word;
        const metrics = ctx.measureText(testLine);
        if (metrics.width > maxWidth && i > 0) {
            lines.push(currentLine);
            currentLine = word;
        } else {
            currentLine = testLine;
        }
    }
    if (currentLine) {
        lines.push(currentLine);
    }
    return lines;
};

const generateLabelPngDataUrl = async (
    itemName: string,
    itemCode: string,
    serialNo: string,
    expiryDateStr: string
): Promise<string> => {
    const encodedDate = expiryDateStr ? encodeExpiryDate(expiryDateStr) : "";
    const qrData = encodedDate
        ? `${itemName}/${itemCode}/${serialNo}/${encodedDate}`
        : `${itemName}/${itemCode}/${serialNo}`;

    const qrDataUrl = await QRCode.toDataURL(qrData, {
        margin: 1,
        errorCorrectionLevel: 'L',
        width: 250
    });

    const canvas = document.createElement("canvas");
    canvas.width = 650;
    canvas.height = 250;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not get 2D context");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await new Promise<void>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            ctx.drawImage(img, 20, 20, 210, 210);
            resolve();
        };
        img.onerror = reject;
        img.src = qrDataUrl;
    });

    ctx.fillStyle = "#000000";
    ctx.textBaseline = "top";

    ctx.font = "bold 22px Arial, sans-serif";
    const displayName = `${itemName.toUpperCase()} (${itemCode})`;
    const titleLines = getTextWrapLines(ctx, displayName, 380);

    const line1Height = titleLines.length * 28;
    const line2Height = 26;
    const line3Height = encodedDate ? 24 : 0;
    const totalTextHeight = line1Height + 20 + line2Height + (encodedDate ? 12 + line3Height : 0);

    let currentY = Math.max(15, (250 - totalTextHeight) / 2);

    ctx.font = "bold 22px Arial, sans-serif";
    for (const line of titleLines) {
        ctx.fillText(line, 250, currentY);
        currentY += 28;
    }

    currentY += 20;

    ctx.font = "24px Arial, sans-serif";
    ctx.fillText(serialNo, 250, currentY);
    currentY += 26;

    if (encodedDate) {
        currentY += 12;
        ctx.font = "22px Arial, sans-serif";
        ctx.fillText(encodedDate, 250, currentY);
    }

    return canvas.toDataURL("image/png");
};

const encodeDateYYMMDD = (dateStr: string) => {
    if (!dateStr || dateStr === "-") return "";
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return "";
        const yy = String(d.getFullYear()).slice(-2);
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        const full = yy + mm + dd; // YYMMDD
        return full.split("").map(c => codeMap[c] || c).join("");
    } catch (e) {
        return "";
    }
};

const generateQRSvgString = async (
    itemName: string,
    itemCode: string,
    serialNo: string,
    encodedDate: string
): Promise<string> => {
    const qrData = encodedDate
        ? `${itemName}/${itemCode}/${serialNo}/${encodedDate}`
        : `${itemName}/${itemCode}/${serialNo}`;

    return await QRCode.toString(qrData, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: 'L'
    });
};

const Combobox = ({
    options,
    value,
    onChange,
    placeholder,
    searchPlaceholder,
    disabled,
}: {
    options: string[];
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    searchPlaceholder: string;
    disabled?: boolean;
}) => {
    const [open, setOpen] = useState(false);
    const [searchValue, setSearchValue] = useState("");
    const [debouncedSearchValue, setDebouncedSearchValue] = useState("");

    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedSearchValue(searchValue);
        }, 300);
        return () => clearTimeout(handler);
    }, [searchValue]);

    const filteredOptions = useMemo(() => {
        if (!debouncedSearchValue) return options.slice(0, 50);
        const lower = debouncedSearchValue.toLowerCase();
        return options
            .filter((option) => option.toLowerCase().includes(lower))
            .slice(0, 50);
    }, [options, debouncedSearchValue]);

    return (
        <Popover open={open} onOpenChange={setOpen} modal={true}>
            <PopoverTrigger asChild>
                <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={open}
                    className={cn("w-full justify-between font-normal bg-white border-slate-200 text-left", !value && "text-muted-foreground")}
                    disabled={disabled}
                >
                    <span className="truncate">
                        {value
                            ? options.find((option) => option === value) || value
                            : placeholder}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                <Command shouldFilter={false}>
                    <CommandInput
                        placeholder={searchPlaceholder}
                        value={searchValue}
                        onValueChange={setSearchValue}
                    />
                    <CommandList className="max-h-[250px] overflow-y-auto">
                        {filteredOptions.length === 0 && searchValue.trim() !== "" && (
                            <div
                                className="py-2 px-4 text-sm text-blue-600 cursor-pointer hover:bg-slate-100 flex items-center gap-2"
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    onChange(searchValue);
                                    setOpen(false);
                                }}
                            >
                                <PlusCircle className="w-3 h-3" />
                                Create "{searchValue}"
                            </div>
                        )}
                        <CommandGroup>
                            {filteredOptions.map((option) => (
                                <CommandItem
                                    key={option}
                                    value={option}
                                    onSelect={() => {
                                        onChange(option);
                                        setOpen(false);
                                    }}
                                    className="whitespace-normal break-words py-2 cursor-pointer"
                                >
                                    <Check
                                        className={cn(
                                            "mr-2 h-4 w-4 shrink-0",
                                            value === option ? "opacity-100" : "opacity-0"
                                        )}
                                    />
                                    <span className="flex-1 text-sm">{option}</span>
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
};

export default function SerialGeneration() {
    const { role, records: recordsAccess } = useAuth();
    // Server-paginated rows for whichever tab is active — see fetchTabPage in
    // app/api/serial-generation/route.ts. Each tab keeps its own page/pageSize so switching
    // tabs doesn't reset the other one's position.
    const [pendingRows, setPendingRows] = useState<any[]>([]);
    const [historyRows, setHistoryRows] = useState<any[]>([]);
    const [pendingTotal, setPendingTotal] = useState(0);
    const [historyTotal, setHistoryTotal] = useState(0);
    const [pendingPage, setPendingPage] = useState(1);
    const [historyPage, setHistoryPage] = useState(1);
    const [pendingPageSize, setPendingPageSize] = useState(25);
    const [historyPageSize, setHistoryPageSize] = useState(25);
    // Badge counts shown on the Pending/History tabs — fetched separately (row-free) so they
    // always reflect the active search/location filter without needing the rows themselves.
    const [pendingCount, setPendingCount] = useState(0);
    const [historyCount, setHistoryCount] = useState(0);
    // Starts true so the very first render already shows the table's loading overlay instead of
    // a flash of "No records" before the initial fetch's effect has had a chance to run.
    const [tabLoading, setTabLoading] = useState(true);
    // Bumped after a mutation (serial generation submit) to force a refetch of the active tab
    // even when none of the other fetch dependencies (page/filters) changed.
    const [refreshNonce, setRefreshNonce] = useState(0);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [searchTerm, setSearchTerm] = useState("");
    const debouncedSearchTerm = useDebounce(searchTerm, 400);
    const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");
    const [indentFilter, setIndentFilter] = useState<"no_filter" | "increasing" | "decreasing">("no_filter");
    const warehouseOptions = useWarehouseOptions();
    const [locationFilter, setLocationFilter] = useState("All");
    const [filterDialogOpen, setFilterDialogOpen] = useState(false);
    const activeFilterCount = (indentFilter !== "no_filter" ? 1 : 0) + (locationFilter !== "All" ? 1 : 0);

    // Column show/hide, persisted per tab so a reload keeps the user's choice (see OTP_Supabase's
    // use-stage-list.ts / column-selector.tsx, which this mirrors).
    const pendingColumnPanel = useColumnVisibility("pfms_serial_generation_cols_pending", PENDING_COLUMNS);
    const historyColumnPanel = useColumnVisibility("pfms_serial_generation_cols_history", HISTORY_COLUMNS);
    const columnPanel = activeTab === "pending" ? pendingColumnPanel : historyColumnPanel;
    // History's "actions" column is the only way to open a row's details — Hide All keeps it, like
    // Pending's "Actions" column (which isn't part of PENDING_COLUMNS at all; see serial-generation-pending.tsx).
    const HISTORY_ACTIONS_KEY = useMemo(() => new Set(["actions"]), []);
    const visiblePendingColumnsList = useMemo(
        () => PENDING_COLUMNS.filter((c) => pendingColumnPanel.visible[c.key] !== false),
        [pendingColumnPanel.visible]
    );
    const visibleHistoryColumnsList = useMemo(
        () => HISTORY_COLUMNS.filter((c) => historyColumnPanel.visible[c.key] !== false),
        [historyColumnPanel.visible]
    );

    const [open, setOpen] = useState(false);
    const [selectedRecords, setSelectedRecords] = useState<any[]>([]);
    const [entriesMap, setEntriesMap] = useState<Record<string, WarrantyEntry[]>>({});
    const [selectedPendingIds, setSelectedPendingIds] = useState<Set<string>>(new Set());
    // Keeps the actual selected record objects (not just ids) because pendingRows only ever
    // holds the current page — a record selected on an earlier page would otherwise be lost
    // once the user pages forward. Selection is restricted to one invoice group at a time
    // (see handleCheckboxChange), so this map stays small.
    const [selectedRecordsMap, setSelectedRecordsMap] = useState<Map<string, any>>(new Map());
    const [selectedInvoiceGroup, setSelectedInvoiceGroup] = useState<string | null>(null);
    // Per-lift choices, keyed by record id; missing = default (see isRecGenerating / isRecAuto).
    const [generateMap, setGenerateMap] = useState<Record<string, boolean>>({});
    const [autoMap, setAutoMap] = useState<Record<string, boolean>>({});
    const [vendorCodes, setVendorCodes] = useState<Record<string, string>>({});
    const [itemCodeMap, setItemCodeMap] = useState<Record<string, string>>({});
    // item name -> lto_item_commons.srn_required. Missing entry = not required (unmatched/unknown item).
    const [srnRequiredMap, setSrnRequiredMap] = useState<Record<string, boolean>>({});
    const [previewContent, setPreviewContent] = useState<Record<string, string>>({});
    const [startingSequence, setStartingSequence] = useState(1);
    const [isCheckingSequence, setIsCheckingSequence] = useState(false);

    const [historyDialogOpen, setHistoryDialogOpen] = useState(false);
    const [selectedHistoryRecord, setSelectedHistoryRecord] = useState<any>(null);
    const [isPrinting, setIsPrinting] = useState(false);
    const [pdfGeneratingId, setPdfGeneratingId] = useState<string | null>(null);


    // === Direct Entry Form State ===
    const [directFormOpen, setDirectFormOpen] = useState(false);
    const [directForm, setDirectForm] = useState<{
        itemName: string;
        vendorName: string;
        invoiceDate: string;
        duration: string;
        quantity: number | "";
    }>({
        itemName: "",
        vendorName: "",
        invoiceDate: "",
        duration: "12",
        quantity: "",
    });
    const [debouncedQuantity, setDebouncedQuantity] = useState(0);

    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedQuantity(directForm.quantity === "" ? 0 : directForm.quantity);
        }, 500);
        return () => clearTimeout(handler);
    }, [directForm.quantity]);

    const [directEntries, setDirectEntries] = useState<Array<{ serialNo: string }>>([]);
    const [directIsAutoMode, setDirectIsAutoMode] = useState(true);
    const [directStartingSequence, setDirectStartingSequence] = useState(1);
    const [directIsCheckingSequence, setDirectIsCheckingSequence] = useState(false);
    const [directPreviewContent, setDirectPreviewContent] = useState<Record<number, string>>({});

    // Reset to page 1 whenever search/location change — a stale page number from before the
    // filter changed would otherwise show "page 3 of 1" or an empty page.
    useEffect(() => {
        setPendingPage(1);
        setHistoryPage(1);
    }, [debouncedSearchTerm, locationFilter]);

    // Fetches whichever tab is currently active — the other tab's rows are left alone (they'll
    // refetch fresh the moment the user switches to it, since activeTab is itself a dependency).
    useEffect(() => {
        let cancelled = false;
        async function run() {
            setTabLoading(true);
            try {
                const page = activeTab === "pending" ? pendingPage : historyPage;
                const pageSize = activeTab === "pending" ? pendingPageSize : historyPageSize;
                const params = new URLSearchParams({
                    tab: activeTab,
                    page: String(page),
                    pageSize: String(pageSize),
                    search: debouncedSearchTerm,
                    indentFilter,
                    location: locationFilter,
                });
                if (role) params.set("role", role);
                if (recordsAccess) params.set("records", recordsAccess);
                const res = await fetch(`/api/serial-generation?${params.toString()}`);
                const json = await res.json();
                if (cancelled) return;
                if (json.success) {
                    if (activeTab === "pending") {
                        setPendingRows(json.rows || []);
                        setPendingTotal(json.totalCount || 0);
                    } else {
                        setHistoryRows(json.rows || []);
                        setHistoryTotal(json.totalCount || 0);
                    }
                    if (json.itemCodeMap) setItemCodeMap((prev) => ({ ...prev, ...json.itemCodeMap }));
                    if (json.vendorCodeMap) setVendorCodes((prev) => ({ ...prev, ...json.vendorCodeMap }));
                    if (json.srnRequiredMap) setSrnRequiredMap((prev) => ({ ...prev, ...json.srnRequiredMap }));
                } else {
                    toast.error(json.error || "Failed to load data");
                }
            } catch (e) {
                if (!cancelled) {
                    console.error("Fetch error:", e);
                    toast.error("Failed to load data");
                }
            }
            if (!cancelled) {
                setTabLoading(false);
            }
        }
        run();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, pendingPage, historyPage, pendingPageSize, historyPageSize, debouncedSearchTerm, indentFilter, locationFilter, role, recordsAccess, refreshNonce]);

    // Row-free counts for the tab badges — same filters as the rows fetch above, minus pagination.
    useEffect(() => {
        let cancelled = false;
        async function run() {
            try {
                const params = new URLSearchParams({ counts: "true", search: debouncedSearchTerm, location: locationFilter });
                if (role) params.set("role", role);
                if (recordsAccess) params.set("records", recordsAccess);
                const res = await fetch(`/api/serial-generation?${params.toString()}`);
                const json = await res.json();
                if (cancelled || !json.success) return;
                setPendingCount(json.pendingCount || 0);
                setHistoryCount(json.historyCount || 0);
            } catch (e) {
                console.error("Counts fetch error:", e);
            }
        }
        run();
        return () => { cancelled = true; };
    }, [debouncedSearchTerm, locationFilter, role, recordsAccess, refreshNonce]);

    const refetchActiveTab = useCallback(() => setRefreshNonce((n) => n + 1), []);

    // Pending is grouped by invoice for display (expand/collapse) — grouping only ever runs
    // over the current page's rows now, not the whole dataset.
    const pendingGroups = useMemo(() => {
        const groups: Record<string, {
            invoiceNo: string;
            invoiceDate: string;
            vendorName: string;
            records: any[];
        }> = {};

        pendingRows.forEach((rec) => {
            const invNo = rec.data.invoiceNo || "No Invoice";
            if (!groups[invNo]) {
                groups[invNo] = {
                    invoiceNo: invNo,
                    invoiceDate: rec.data.invoiceDate,
                    vendorName: rec.data.vendorName,
                    records: [],
                };
            }
            groups[invNo].records.push(rec);
        });

        return Object.values(groups);
    }, [pendingRows]);

    const [expandedInvoices, setExpandedInvoices] = useState<Record<string, boolean>>({});

    const toggleInvoiceExpanded = useCallback((invoiceNo: string) => {
        setExpandedInvoices((prev) => ({
            ...prev,
            [invoiceNo]: !prev[invoiceNo],
        }));
    }, []);

    const handleCheckboxChange = useCallback((rec: any, checked: boolean) => {
        const invNo = rec.data.invoiceNo || "No Invoice";
        if (checked) {
            setSelectedPendingIds((prev) => {
                if (selectedInvoiceGroup && selectedInvoiceGroup !== invNo) {
                    toast.warning(`Selection cleared: You can only select lifts from the same invoice group ("${invNo}").`);
                    const newSet = new Set<string>();
                    newSet.add(rec.id);
                    setSelectedInvoiceGroup(invNo);
                    setSelectedRecordsMap(new Map([[rec.id, rec]]));
                    return newSet;
                } else {
                    const newSet = new Set(prev);
                    newSet.add(rec.id);
                    setSelectedInvoiceGroup(invNo);
                    setSelectedRecordsMap((prevMap) => new Map(prevMap).set(rec.id, rec));
                    return newSet;
                }
            });
        } else {
            setSelectedPendingIds((prev) => {
                const newSet = new Set(prev);
                newSet.delete(rec.id);
                if (newSet.size === 0) {
                    setSelectedInvoiceGroup(null);
                }
                return newSet;
            });
            setSelectedRecordsMap((prevMap) => {
                const next = new Map(prevMap);
                next.delete(rec.id);
                return next;
            });
        }
    }, [selectedInvoiceGroup]);

    const fetchNextSequence = useCallback(async (vendorName: string, invoiceDate: string) => {
        setIsCheckingSequence(true);
        try {
            const vendorCode = vendorCodes[vendorName] || "UNKNOWN";
            const encodedDate = encodeDateYYMMDD(invoiceDate);
            const prefix = `SN-${vendorCode}/${encodedDate}/`;

            const res = await fetch(`/api/serial-generation?prefix=${encodeURIComponent(prefix)}`);
            const json = await res.json();
            if (json.success) {
                setStartingSequence(json.nextSequence || 1);
            }
        } catch (err) {
            console.error("Sequence fetch error:", err);
        } finally {
            setIsCheckingSequence(false);
        }
    }, [vendorCodes]);

    const fetchDirectNextSequence = useCallback(async (vendorName: string, invoiceDate: string) => {
        setDirectIsCheckingSequence(true);
        try {
            const vendorCode = vendorCodes[vendorName] || "UNKNOWN";
            const encodedDate = encodeDateYYMMDD(invoiceDate);
            const prefix = `SN-DIR-${vendorCode}/${encodedDate}/`;

            const res = await fetch(`/api/serial-generation?prefix=${encodeURIComponent(prefix)}&isDirect=true`);
            const json = await res.json();
            if (json.success) {
                setDirectStartingSequence(json.nextSequence || 1);
            }
        } catch (err) {
            console.error("Direct sequence fetch error:", err);
        } finally {
            setDirectIsCheckingSequence(false);
        }
    }, [vendorCodes]);

    useEffect(() => {
        if (directForm.vendorName && directForm.invoiceDate && directFormOpen) {
            fetchDirectNextSequence(directForm.vendorName, directForm.invoiceDate);
        }
    }, [directForm.vendorName, directForm.invoiceDate, directFormOpen, fetchDirectNextSequence]);

    useEffect(() => {
        if (!directFormOpen) return;
        const vendorCode = vendorCodes[directForm.vendorName] || "UNKNOWN";
        const encodedDate = encodeDateYYMMDD(directForm.invoiceDate);
        const prefix = `SN-DIR-${vendorCode}/${encodedDate}/`;

        if (directIsAutoMode) {
            if (directIsCheckingSequence) {
                setDirectEntries(Array.from({ length: debouncedQuantity }, () => ({
                    serialNo: `${prefix}Loading...`
                })));
            } else {
                setDirectEntries(Array.from({ length: debouncedQuantity }, (_, idx) => ({
                    serialNo: `${prefix}${String(directStartingSequence + idx).padStart(3, "0")}`
                })));
            }
        } else {
            setDirectEntries((prev) => {
                const arr = Array.from({ length: debouncedQuantity }, (_, idx) => {
                    if (prev[idx] && prev[idx].serialNo.startsWith(`SN-DIR-`)) {
                        return prev[idx];
                    }
                    return { serialNo: prefix };
                });
                return arr;
            });
        }
    }, [directIsAutoMode, directForm.vendorName, directForm.invoiceDate, debouncedQuantity, vendorCodes, directStartingSequence, directIsCheckingSequence, directFormOpen]);

    const openHistoryDetails = useCallback((record: any) => {
        setSelectedHistoryRecord(record);
        setHistoryDialogOpen(true);
    }, []);

    const handlePrintAllQRs = async () => {
        if (!selectedHistoryRecord) return;
        setIsPrinting(true);
        try {
            const itemName = selectedHistoryRecord.data.itemName;
            const itemCode = itemCodeMap[itemName] || "N/A";
            const productExpiry = selectedHistoryRecord.data.productExpiry;
            const encodedDate = encodeExpiryDate(productExpiry);
            const serials = selectedHistoryRecord.data.serials || [];

            if (serials.length === 0) {
                toast.error("No serial numbers found for this record");
                return;
            }

            const printWindow = window.open('', '', 'width=900,height=800');
            if (!printWindow) {
                toast.error("Pop-up blocked. Please allow pop-ups to print.");
                return;
            }

            const labelContents = await Promise.all(serials.map(async (s: any) => {
                const svgString = await generateQRSvgString(itemName, itemCode, s.serialNo, encodedDate);
                return `
                    <div class="page">
                        <div class="label-wrapper">
                            <div class="qr-container">
                                ${svgString}
                            </div>
                            <div class="text-container">
                                <div class="item-name">${itemName.toUpperCase()}</div>
                                <div class="item-code">(${itemCode})</div>
                                <div class="serial-no">${s.serialNo}</div>
                                ${encodedDate ? `<div class="expiry-date">${encodedDate}</div>` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }));

            const html = `
                <html>
                <head>
                    <title>Print Labels - ${selectedHistoryRecord.data.indentNo}</title>
                    <style>
                        @page { 
                            size: 50mm 38mm; 
                            margin: 0 !important; 
                        }
                        * {
                            margin: 0;
                            padding: 0;
                            box-sizing: border-box;
                        }
                        body { 
                            margin: 0; 
                            padding: 0; 
                            background: white; 
                            font-family: Arial, sans-serif; 
                        }
                        .page { 
                            width: 50mm; 
                            height: 38mm; 
                            page-break-after: always;
                            overflow: hidden;
                            display: flex;
                            align-items: center;
                            justify-content: center;
                            padding-left: 2mm;
                        }
                        .label-wrapper {
                            width: 100%;
                            height: 100%;
                            display: flex;
                            align-items: center;
                            justify-content: flex-start;
                            padding: 2mm;
                        }
                        .qr-container {
                            width: 24mm;
                            height: 24mm;
                            flex-shrink: 0;
                            display: flex;
                            align-items: center;
                            justify-content: center;
                        }
                        .qr-container svg {
                            width: 100%;
                            height: 100%;
                            display: block;
                            shape-rendering: crispEdges;
                        }
                        .text-container {
                            flex: 1;
                            padding-left: 3mm;
                            display: flex;
                            flex-direction: column;
                            justify-content: center;
                            overflow: hidden;
                            min-width: 0;
                        }
                        .item-name {
                            font-size: 8pt;
                            font-weight: 900;
                            line-height: 1.1;
                            margin-bottom: 1px;
                            word-break: break-all;
                        }
                        .item-code {
                            font-size: 7pt;
                            font-weight: 900;
                            line-height: 1.1;
                            margin-bottom: 4px;
                        }
                        .serial-no {
                            font-size: 9pt;
                            font-weight: 900;
                            font-family: "Courier New", monospace;
                            line-height: 1.1;
                            word-break: break-all;
                        }
                        .expiry-date {
                            font-size: 7pt;
                            font-weight: 900;
                            margin-top: 2px;
                        }
                        @media print {
                            body { -webkit-print-color-adjust: exact; }
                        }
                    </style>
                </head>
                <body>
                    ${labelContents.join('')}
                    <script>
                        window.onload = function() {
                            setTimeout(function() {
                                window.print();
                                window.close();
                            }, 500);
                        };
                    </script>
                </body>
                </html>
            `;

            printWindow.document.open();
            printWindow.document.write(html);
            printWindow.document.close();

        } catch (err) {
            console.error(err);
            toast.error("Failed to prepare labels");
        } finally {
            setIsPrinting(false);
        }
    };

    const handleDownloadAllPDF = async (record: any) => {
        if (!record) return;
        const indentNo = record.data.indentNo;
        setPdfGeneratingId(record.id);
        const toastId = toast.loading(`Generating PDF for Indent ${indentNo}...`);
        try {
            const itemName = record.data.itemName;
            const itemCode = itemCodeMap[itemName] || "N/A";
            const productExpiry = record.data.productExpiry || record.data.warrantyExpiry || "";
            const encodedDate = encodeExpiryDate(productExpiry);
            const serials = record.data.serials || [];

            if (serials.length === 0) {
                toast.error("No serial numbers found for this record", { id: toastId });
                return;
            }

            const serialsWithQr = await Promise.all(serials.map(async (s: any) => {
                const qrData = encodedDate
                    ? `${itemName}/${itemCode}/${s.serialNo}/${encodedDate}`
                    : `${itemName}/${itemCode}/${s.serialNo}`;
                const qrDataUrl = await QRCode.toDataURL(qrData, {
                    margin: 1,
                    errorCorrectionLevel: 'L',
                    width: 250
                });
                return {
                    serialNo: s.serialNo,
                    qrDataUrl
                };
            }));

            const { pdf } = await import("@react-pdf/renderer");
            const { SerialPDFDocument } = await import("@/components/stages/serial-pdf");

            const doc = <SerialPDFDocument itemName={itemName} itemCode={itemCode} encodedDate={encodedDate} serials={serialsWithQr} />;
            const blob = await pdf(doc).toBlob();

            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `QR_Labels_${indentNo.replace(/[/\\:]/g, '_')}.pdf`;
            link.click();
            URL.revokeObjectURL(url);
            toast.success("PDF downloaded successfully!", { id: toastId });
        } catch (err) {
            console.error(err);
            toast.error("Failed to generate PDF", { id: toastId });
        } finally {
            setPdfGeneratingId(null);
        }
    };

    // Serials are mandatory for items flagged srn_required=true on their lto_item_commons
    // (name-matched). Other lifts can be skipped (the default) or generated; if generated,
    // Auto is the default mode. Mandatory lifts default to Manual.
    const isRecSerialRequired = useCallback((rec: any) => srnRequiredMap[rec.data.itemName] === true, [srnRequiredMap]);
    const isRecGenerating = useCallback((rec: any) => isRecSerialRequired(rec) || generateMap[rec.id] === true, [isRecSerialRequired, generateMap]);
    const isRecAuto = useCallback((rec: any) => autoMap[rec.id] ?? !isRecSerialRequired(rec), [autoMap, isRecSerialRequired]);

    const openForm = useCallback((records: any[]) => {
        setSelectedRecords(records);
        setGenerateMap({});
        setAutoMap({});
        setStartingSequence(1);

        const newEntriesMap: Record<string, WarrantyEntry[]> = {};
        records.forEach(rec => {
            const vendorCode = vendorCodes[rec.data.vendorName] || "UNKNOWN";
            const encodedDate = encodeDateYYMMDD(rec.data.invoiceDate);
            const prefix = `SN-${vendorCode}/${encodedDate}/`;
            // Serial Generation no longer waits on QC/Repair, so receivedQty (not readyQty) is
            // the count to generate serials for. NOTE: this means serials can now be created
            // for qty that later turns out rejected/repaired/returned during QC — there is no
            // automatic reconciliation for that; see readyQty in the table if you need to check
            // how much has actually passed QC so far before generating serials for a QC-required lift.
            const qty = Math.max(1, parseInt(rec.data.receivedQty) || 1);
            newEntriesMap[rec.id] = Array.from({ length: qty }, () => ({
                serialNo: prefix,
                auto: false,
            }));
        });
        setEntriesMap(newEntriesMap);

        if (records.length > 0) {
            fetchNextSequence(records[0].data.vendorName, records[0].data.invoiceDate);
        }

        setOpen(true);
    }, [vendorCodes, fetchNextSequence]);

    useEffect(() => {
        if (open && selectedRecords.length > 0) {
            fetchNextSequence(selectedRecords[0].data.vendorName, selectedRecords[0].data.invoiceDate);
        }
    }, [open, selectedRecords, vendorCodes, fetchNextSequence]);

    useEffect(() => {
        if (selectedRecords.length === 0) return;

        // Updater form so serials already typed on Manual lifts survive other lifts' toggles.
        setEntriesMap((prevMap) => {
            const newEntriesMap: Record<string, WarrantyEntry[]> = {};
            let currentSeq = startingSequence;

            selectedRecords.forEach(rec => {
                if (!isRecGenerating(rec)) {
                    newEntriesMap[rec.id] = [];
                    return;
                }
                const vendorCode = vendorCodes[rec.data.vendorName] || "UNKNOWN";
                const encodedDate = encodeDateYYMMDD(rec.data.invoiceDate);
                const prefix = `SN-${vendorCode}/${encodedDate}/`;
                // Serial Generation no longer waits on QC/Repair, so receivedQty (not readyQty) is
                // the count to generate serials for. See the openForm note above for the tradeoff.
                const qty = Math.max(1, parseInt(rec.data.receivedQty) || 1);
                const auto = isRecAuto(rec);
                const prev = prevMap[rec.id] || [];

                newEntriesMap[rec.id] = Array.from({ length: qty }, (_, idx) => {
                    if (!auto) return prev[idx]?.auto === false ? prev[idx] : { serialNo: prefix, auto };
                    if (isCheckingSequence) return { serialNo: `${prefix}Loading...`, auto };
                    return { serialNo: `${prefix}${String(currentSeq + idx).padStart(3, "0")}`, auto };
                });

                if (auto && !isCheckingSequence) currentSeq += qty;
            });

            return newEntriesMap;
        });
        setPreviewContent({});
    }, [isRecGenerating, isRecAuto, selectedRecords, vendorCodes, startingSequence, isCheckingSequence]);

    const updateEntry = useCallback((recordId: string, idx: number, value: string) => {
        setEntriesMap((prev) => {
            const next = { ...prev };
            if (next[recordId]) {
                const nextList = [...next[recordId]];
                nextList[idx] = { ...nextList[idx], serialNo: value };
                next[recordId] = nextList;
            }
            return next;
        });
        setPreviewContent(prev => {
            const next = { ...prev };
            delete next[`${recordId}_${idx}`];
            return next;
        });
    }, []);

    const handlePreview = async (recordId: string, idx: number) => {
        const rec = selectedRecords.find(r => r.id === recordId);
        if (!rec) return;
        const recEntries = entriesMap[recordId] || [];
        const entry = recEntries[idx];
        if (!entry || !entry.serialNo.trim()) {
            toast.error("Please enter a serial number first");
            return;
        }

        try {
            const itemName = rec.data.itemName;
            const itemCode = itemCodeMap[itemName] || "N/A";
            const encodedDate = encodeExpiryDate(rec.data.productExpiry);
            const svgString = await generateQRSvgString(itemName, itemCode, entry.serialNo, encodedDate);

            const html = `
                <div style="width: 400px; height: 190px; border: 1px solid #eee; display: flex; align-items: center; padding: 10px; font-family: Arial, sans-serif;">
                    <div style="width: 130px; height: 130px; flex-shrink: 0;">
                        ${svgString.replace('<svg', '<svg style="width:100%;height:100%"')}
                    </div>
                    <div style="flex: 1; padding-left: 10px; overflow: hidden; display: flex; flex-direction: column; justify-content: center;">
                        <div style="font-size: 7.5px; font-weight: 900; line-height: 1.1; margin-bottom: 1px; word-break: break-all;">${itemName.toUpperCase()}</div>
                        <div style="font-size: 6px; font-weight: 900; color: #000; margin-bottom: 4px;">(${itemCode})</div>
                        <div style="font-size: 8.5px; font-weight: 900; line-height: 1.1; word-break: break-all;">${entry.serialNo}</div>
                        ${encodedDate ? `<div style="font-size: 6px; font-weight: 900; margin-top: 2px;">${encodedDate}</div>` : ''}
                    </div>
                </div>
            `;

            setPreviewContent(prev => ({ ...prev, [`${recordId}_${idx}`]: html }));
        } catch (err) {
            console.error(err);
            toast.error("Failed to generate preview");
        }
    };

    const handleSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        if (selectedRecords.length === 0) return;

        setIsSubmitting(true);
        try {
            const recordsToProcess = [];

            for (const rec of selectedRecords) {
                const itemName = rec.data.itemName;
                const itemCode = itemCodeMap[itemName] || "N/A";
                const recEntries = entriesMap[rec.id] || [];

                let serialsForRecord: any[] = [];

                if (isRecGenerating(rec)) {
                    const uploadResults = await Promise.all(recEntries.map(async (entry, idx) => {
                        try {
                            const pngDataUrl = await generateLabelPngDataUrl(
                                itemName,
                                itemCode,
                                entry.serialNo,
                                rec.data.productExpiry
                            );
                            const blob = dataURLtoBlob(pngDataUrl);
                            const fileName = `QR_${entry.serialNo.replace(/[/\\:]/g, '_')}.png`;
                            const driveUrl = await uploadFileToDrive(blob, fileName);
                            return driveUrl;
                        } catch (err) {
                            console.error("Upload error for record", rec.id, "index", idx, err);
                            return "";
                        }
                    }));

                    recEntries.forEach((entry, idx) => {
                        serialsForRecord.push({
                            serialNo: entry.serialNo,
                            qrLink: uploadResults[idx] || null,
                            warrantyExpiry: rec.data.warrantyExpiry || null,
                            productExpiry: rec.data.productExpiry || null
                        });
                    });
                }

                recordsToProcess.push({
                    liftNo: rec.data.liftNo,
                    skipped: !isRecGenerating(rec),
                    serials: serialsForRecord
                });
            }

            const batchSerials = recordsToProcess.flatMap(r => r.serials.map(s => s.serialNo.trim()));
            const uniqueSerials = new Set(batchSerials);
            if (uniqueSerials.size !== batchSerials.length) {
                throw new Error("Duplicate serial numbers detected in this batch. Please verify all serial numbers are unique.");
            }

            const res = await fetch("/api/serial-generation", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    records: recordsToProcess
                })
            });

            const result = await res.json();
            if (!res.ok || !result.success) {
                throw new Error(result.error || `Request failed with status ${res.status}`);
            }

            invalidateSidebarCounts();
            toast.success("Serial Generation recorded successfully!");
            setOpen(false);
            setSelectedPendingIds(new Set());
            setSelectedRecordsMap(new Map());
            setSelectedInvoiceGroup(null);
            refetchActiveTab();
        } catch (err: any) {
            console.error(err);
            toast.error(err.message || "Submission failed");
        } finally {
            setIsSubmitting(false);
        }
    }, [selectedRecords, entriesMap, isRecGenerating, refetchActiveTab, itemCodeMap, vendorCodes]);

    const updateDirectEntry = useCallback((idx: number, value: string) => {
        setDirectEntries((prev) => {
            const next = [...prev];
            next[idx] = { ...next[idx], serialNo: value };
            return next;
        });
        setDirectPreviewContent(prev => {
            const next = { ...prev };
            delete next[idx];
            return next;
        });
    }, []);

    const handleDirectPreview = async (idx: number) => {
        const entry = directEntries[idx];
        if (!entry || !entry.serialNo.trim()) {
            toast.error("Please enter a serial number first");
            return;
        }

        try {
            const itemName = directForm.itemName;
            const itemCode = itemCodeMap[itemName] || "N/A";
            const svgString = await generateQRSvgString(itemName, itemCode, entry.serialNo, "");

            const html = `
                <div style="width: 400px; height: 190px; border: 1px solid #eee; display: flex; align-items: center; padding: 10px; font-family: Arial, sans-serif;">
                    <div style="width: 130px; height: 130px; flex-shrink: 0;">
                        ${svgString.replace('<svg', '<svg style="width:100%;height:100%"')}
                    </div>
                    <div style="flex: 1; padding-left: 10px; overflow: hidden; display: flex; flex-direction: column; justify-content: center;">
                        <div style="font-size: 7.5px; font-weight: 900; line-height: 1.1; margin-bottom: 1px; word-break: break-all;">${itemName.toUpperCase()}</div>
                        <div style="font-size: 6px; font-weight: 900; color: #000; margin-bottom: 4px;">(${itemCode})</div>
                        <div style="font-size: 8.5px; font-weight: 900; line-height: 1.1; word-break: break-all;">${entry.serialNo}</div>
                    </div>
                </div>
            `;

            setDirectPreviewContent(prev => ({ ...prev, [idx]: html }));
        } catch (err) {
            console.error(err);
            toast.error("Failed to generate preview");
        }
    };

    const handleDirectSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!directForm.itemName || !directForm.vendorName || !directForm.invoiceDate || !directForm.duration) {
            toast.error("Please fill in all details");
            return;
        }

        setIsSubmitting(true);
        try {
            const itemName = directForm.itemName;
            const itemCode = itemCodeMap[itemName] || "N/A";

            const uploadResults = await Promise.all(directEntries.map(async (entry, idx) => {
                try {
                    const pngDataUrl = await generateLabelPngDataUrl(
                        itemName,
                        itemCode,
                        entry.serialNo,
                        ""
                    );
                    const blob = dataURLtoBlob(pngDataUrl);
                    const fileName = `QR_${entry.serialNo.replace(/[/\\:]/g, '_')}.png`;
                    const driveUrl = await uploadFileToDrive(blob, fileName);
                    return driveUrl;
                } catch (err) {
                    console.error("Upload error for index", idx, err);
                    return "";
                }
            }));

            const serialsPayload = directEntries.map((entry, idx) => ({
                serialNo: entry.serialNo,
                qrLink: uploadResults[idx] || null
            }));

            const directSerials = directEntries.map(e => e.serialNo.trim());
            const uniqueDirectSerials = new Set(directSerials);
            if (uniqueDirectSerials.size !== directSerials.length) {
                throw new Error("Duplicate serial numbers detected in your inputs. Please verify all serial numbers are unique.");
            }

            const res = await fetch("/api/serial-generation", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    isDirect: true,
                    directForm: directForm,
                    serials: serialsPayload
                })
            });

            const result = await res.json();
            if (!res.ok || !result.success) {
                throw new Error(result.error || `Request failed with status ${res.status}`);
            }

            toast.success("Serial Generation recorded successfully!");
            setDirectFormOpen(false);
            setDirectForm({
                itemName: "",
                vendorName: "",
                invoiceDate: "",
                duration: "12",
                quantity: "",
            });
            setDirectEntries([]);
            setDirectPreviewContent({});
            refetchActiveTab();
        } catch (err: any) {
            console.error(err);
            toast.error(err.message || "Submission failed");
        } finally {
            setIsSubmitting(false);
        }
    };

    const formValid = useMemo(() => {
        if (selectedRecords.length === 0) return false;
        return selectedRecords.every(rec => {
            if (!isRecGenerating(rec)) return true;
            const recEntries = entriesMap[rec.id] || [];
            return recEntries.length > 0 && recEntries.every(e => e.serialNo.trim() !== "" && !e.serialNo.includes("Loading..."));
        });
    }, [selectedRecords, entriesMap, isRecGenerating]);

    const renderCell = useCallback((data: any, key: string) => {
        const val = data?.[key];

        if (key === "invoiceCopy" || key === "poCopy" || key === "actions") {
            if (!val || String(val).trim() === "" || val === "-") return "-";
            return (
                <a
                    href={String(val)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline inline-flex items-center gap-1"
                >
                    View
                </a>
            );
        }

        if (key === "delay") {
            const pDate = parseSheetDate(data?.planned || data?.plannedDate);
            const aDate = parseSheetDate(data?.actual || data?.actualDate);
            if (!pDate || !aDate) return "-";
            const diffMs = aDate.getTime() - pDate.getTime();
            if (diffMs <= 0) return <span className="text-emerald-700 font-semibold">0</span>;
            const diffHours = diffMs / (1000 * 60 * 60);
            const days = Math.floor(diffHours / 24);
            const hours = Math.floor(diffHours % 24);
            let str = "";
            if (days > 0) str = hours > 0 ? `${days}d ${hours}h` : `${days} day${days > 1 ? "s" : ""}`;
            else if (hours > 0) str = `${hours} hr${hours > 1 ? "s" : ""}`;
            else str = `${Math.floor(diffMs / (1000 * 60))} mins`;
            return <span className="text-amber-700 font-bold">{str}</span>;
        }

        if (key === "invoiceDate" || key === "planned" || key === "actual" || key === "warrantyEnd" || key === "warrantyExpiry" || key === "productExpiry") {
            return formatDateDash(val);
        }

        if (!val || String(val).trim() === "" || val === "-") return "-";
        return String(val);
    }, []);

    return (
        <div className="h-full flex flex-col p-2 sm:p-4 gap-2 bg-background overflow-hidden">
            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full flex-1 flex flex-col min-h-0 gap-2">
                <div className="shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <TabsList className="bg-muted p-1 rounded-xl h-auto grid grid-cols-2 gap-1.5 border border-border w-full sm:w-auto shadow-2xs">
                            <TabsTrigger
                                value="pending"
                                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700"
                            >
                                <ClipboardList className="w-5 h-5 opacity-80 shrink-0" />
                                <div className="flex flex-col items-start leading-none gap-1 text-left">
                                    <span className="font-bold">Pending</span>
                                </div>
                                <Badge variant="secondary" className={cn(
                                    "px-2.5 py-0.5 font-extrabold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                                    activeTab === "pending"
                                        ? "bg-white text-red-600 shadow-xs"
                                        : "bg-red-100 text-red-700"
                                )}>
                                    {pendingCount}
                                </Badge>
                            </TabsTrigger>
                            <TabsTrigger
                                value="history"
                                className="text-sm sm:text-base py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg data-[state=active]:bg-sidebar-primary data-[state=active]:text-sidebar-primary-foreground data-[state=active]:shadow-md flex items-center gap-2 sm:gap-3 transition-all cursor-pointer text-slate-700"
                            >
                                <History className="w-5 h-5 opacity-80 shrink-0" />
                                <div className="flex flex-col items-start leading-none gap-1 text-left">
                                    <span className="font-bold">History</span>
                                </div>
                                <Badge variant="secondary" className={cn(
                                    "px-2.5 py-0.5 font-bold rounded-full text-xs min-w-[24px] text-center border-none transition-all",
                                    activeTab === "history"
                                        ? "bg-white text-emerald-600 shadow-xs"
                                        : "bg-green-100 text-green-800"
                                )}>
                                    {historyCount}
                                </Badge>
                            </TabsTrigger>
                        </TabsList>

                        <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
                            <Input
                                placeholder="Search by Indent, Item, Vendor, PO, Invoice..."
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
                            onHideAll={() => columnPanel.hideAll(activeTab === "history" ? HISTORY_ACTIONS_KEY : undefined)}
                        />

                        <div className="flex items-center flex-wrap gap-2 w-full sm:w-auto sm:ml-auto">
                            {selectedPendingIds.size > 0 && (
                                <Button
                                    onClick={() => {
                                        const selectedRecs = Array.from(selectedRecordsMap.values());
                                        openForm(selectedRecs);
                                    }}
                                    className="h-9 px-3 bg-primary hover:bg-primary/90 text-primary-foreground font-medium transition-colors"
                                >
                                    Generate Serials ({selectedPendingIds.size} selected)
                                </Button>
                            )}
                            <Button
                                onClick={() => setDirectFormOpen(true)}
                                className="h-9 px-3 gap-1.5 bg-sidebar-primary hover:bg-sidebar-primary/90 text-sidebar-primary-foreground font-medium transition-colors"
                            >
                                <PlusCircle className="w-4 h-4" />
                                Form
                            </Button>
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
                                        setIndentFilter("no_filter" as any);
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

                <div className="flex-1 min-h-0">
                            <TabsContent value="pending" className="mt-0 outline-none h-full">
                                {pendingTotal === 0 && !tabLoading ? (
                                    <div className="text-center py-12 text-muted-foreground">
                                        <ShieldAlert className="w-10 h-10 mx-auto mb-3 text-muted-foreground/40" />
                                        <p className="text-lg text-foreground">No pending Serial Generation entries</p>
                                    </div>
                                ) : (
                                    <SerialGenerationPending
                                        pendingGroups={pendingGroups}
                                        selectedPendingIds={selectedPendingIds}
                                        expandedInvoices={expandedInvoices}
                                        toggleInvoiceExpanded={toggleInvoiceExpanded}
                                        handleCheckboxChange={handleCheckboxChange}
                                        openForm={openForm}
                                        PENDING_COLUMNS={visiblePendingColumnsList}
                                        renderCell={renderCell}
                                        formatDateDash={formatDateDash}
                                        fillHeight
                                        server={{
                                            page: pendingPage,
                                            pageSize: pendingPageSize,
                                            totalCount: pendingTotal,
                                            onPageChange: setPendingPage,
                                            onPageSizeChange: (s: number) => { setPendingPageSize(s); setPendingPage(1); },
                                            loading: tabLoading && activeTab === "pending",
                                        }}
                                    />
                                )}
                            </TabsContent>

                            <TabsContent value="history" className="mt-0 outline-none h-full">
                                {historyTotal === 0 && !tabLoading ? (
                                    <div className="text-center py-12 text-muted-foreground">
                                        <ShieldAlert className="w-10 h-10 mx-auto mb-3 text-muted-foreground/40" />
                                        <p className="text-lg text-foreground">No completed Serial Generation entries</p>
                                    </div>
                                ) : (
                                    <SerialGenerationHistory
                                        history={historyRows}
                                        HISTORY_COLUMNS={visibleHistoryColumnsList}
                                        openHistoryDetails={openHistoryDetails}
                                        handleDownloadAllPDF={handleDownloadAllPDF}
                                        pdfGeneratingId={pdfGeneratingId}
                                        renderCell={renderCell}
                                        fillHeight
                                        server={{
                                            page: historyPage,
                                            pageSize: historyPageSize,
                                            totalCount: historyTotal,
                                            onPageChange: setHistoryPage,
                                            onPageSizeChange: (s: number) => { setHistoryPageSize(s); setHistoryPage(1); },
                                            loading: tabLoading && activeTab === "history",
                                        }}
                                    />
                                )}
                            </TabsContent>
                </div>
            </Tabs>

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col">
                    <DialogHeader className="shrink-0 border-b pb-4">
                        <DialogTitle>Serial Generation</DialogTitle>
                        {selectedRecords.length > 0 && (
                            <div className="flex flex-col gap-2 mt-2">
                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500">
                                    <span>Invoice: <span className="font-medium text-gray-700">{selectedRecords[0].data.invoiceNo || "-"}</span></span>
                                    <span>Vendor: <span className="font-medium text-gray-700">{selectedRecords[0].data.vendorName}</span></span>
                                    <span>Total Lifts: <span className="font-medium text-gray-700">{selectedRecords.length}</span></span>
                                </div>
                            </div>
                        )}
                    </DialogHeader>

                    <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
                        <div className="flex-1 overflow-y-auto space-y-6 py-4 pr-1">
                            {selectedRecords.map((rec) => {
                                const recEntries = entriesMap[rec.id] || [];
                                const required = isRecSerialRequired(rec);
                                const generating = isRecGenerating(rec);
                                const auto = isRecAuto(rec);
                                return (
                                    <div key={rec.id} className="border rounded-lg p-3 space-y-3 bg-white shadow-sm">
                                        <div className="bg-slate-50 px-3 py-2 -mx-3 -mt-3 rounded-t-lg border-b flex flex-wrap justify-between items-center text-xs font-semibold text-slate-700">
                                            <div className="flex gap-3 items-center">
                                                <span>Indent: <span className="font-bold text-slate-900">{rec.data.indentNo}</span></span>
                                                <span>Lift: <span className="font-bold text-slate-900">{rec.data.liftNo || "-"}</span></span>
                                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${required ? "bg-amber-100 text-amber-700" : "bg-slate-200 text-slate-500"}`}>
                                                    {required ? "Serial required" : "Serial optional"}
                                                </span>
                                            </div>
                                            <div className="flex gap-3">
                                                <span>Item: <span className="font-bold text-slate-900">{rec.data.itemName}</span></span>
                                                <span>Qty: <span className="font-bold text-slate-900">{rec.data.receivedQty}</span></span>
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center justify-end gap-4 text-sm font-medium text-gray-700">
                                            {!required && (
                                                <label className="flex items-center gap-2">
                                                    Generate Serial:
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant={generating ? "default" : "outline"}
                                                        aria-pressed={generating}
                                                        className="min-w-[80px] h-8"
                                                        onClick={() => setGenerateMap((m) => ({ ...m, [rec.id]: !generating }))}
                                                    >
                                                        {generating ? "Yes" : "No"}
                                                    </Button>
                                                </label>
                                            )}
                                            {generating && (
                                                <label className="flex items-center gap-2">
                                                    Serial Mode:
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant={auto ? "default" : "outline"}
                                                        className={`min-w-[80px] h-8 ${auto ? "bg-blue-600 hover:bg-blue-700 text-white" : "border-amber-500 text-amber-600 hover:bg-amber-50"}`}
                                                        onClick={() => setAutoMap((m) => ({ ...m, [rec.id]: !auto }))}
                                                        disabled={auto && isCheckingSequence}
                                                    >
                                                        {auto && isCheckingSequence && <Loader2 className="w-3 h-3 animate-spin mr-1.5" />}
                                                        {auto ? "Auto" : "Manual"}
                                                    </Button>
                                                </label>
                                            )}
                                        </div>

                                        {!generating && (
                                            <p className="text-xs text-muted-foreground px-1">
                                                No serials will be generated. This lift will be saved as Skipped.
                                            </p>
                                        )}

                                        {generating && (
                                        <div className="grid grid-cols-12 gap-2 text-xs font-semibold text-gray-500 uppercase tracking-wide px-1 py-1 border-b">
                                            <div className="col-span-1 text-center">#</div>
                                            <div className="col-span-10">Serial No. *</div>
                                            <div className="col-span-1 text-center">QR</div>
                                        </div>
                                        )}

                                        <div className="space-y-2">
                                            {recEntries.map((entry, idx) => (
                                                <div key={idx} className="grid grid-cols-12 gap-2 items-center px-1">
                                                    <div className="col-span-1 text-center text-sm font-medium text-gray-500">
                                                        {idx + 1}
                                                    </div>
                                                    <div className="col-span-10">
                                                        <Input
                                                            value={entry.serialNo}
                                                            onChange={(e) => updateEntry(rec.id, idx, e.target.value)}
                                                            placeholder={auto ? "Auto-generated" : "Enter Serial Number"}
                                                            className={`h-8 text-sm ${auto ? "bg-slate-50 font-mono" : ""}`}
                                                            required
                                                            readOnly={auto}
                                                        />
                                                    </div>
                                                    <div className="col-span-1 flex justify-center">
                                                        <Popover>
                                                            <PopoverTrigger asChild>
                                                                <Button
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    className="h-8 w-8 p-0"
                                                                    onClick={() => handlePreview(rec.id, idx)}
                                                                    disabled={!entry.serialNo.trim()}
                                                                >
                                                                    <Eye className="h-4 w-4" />
                                                                </Button>
                                                            </PopoverTrigger>
                                                            <PopoverContent className="w-[420px] p-2 bg-white" side="left">
                                                                <div className="flex flex-col items-center gap-2">
                                                                    <span className="text-xs font-semibold text-gray-500">Label Preview</span>
                                                                    {previewContent[`${rec.id}_${idx}`] ? (
                                                                        <div
                                                                            dangerouslySetInnerHTML={{ __html: previewContent[`${rec.id}_${idx}`] }}
                                                                            className="border shadow-sm max-w-full"
                                                                        />
                                                                    ) : (
                                                                        <div className="flex items-center justify-center w-[400px] h-[190px] bg-slate-50 border border-dashed rounded text-slate-400">
                                                                            <Loader2 className="h-8 w-8 animate-spin" />
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </PopoverContent>
                                                        </Popover>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <DialogFooter className="shrink-0 pt-3 border-t">
                            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={!formValid || isSubmitting}>
                                {isSubmitting
                                    ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting...</>
                                    : `Submit (${selectedRecords.reduce((acc, rec) => acc + (entriesMap[rec.id]?.length || 0), 0)} serials, ${selectedRecords.filter((rec) => !isRecGenerating(rec)).length} skipped)`
                                }
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog open={directFormOpen} onOpenChange={setDirectFormOpen}>
                <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 overflow-hidden">
                    <DialogHeader className="p-6 pb-2 shrink-0 border-b">
                        <DialogTitle className="text-xl font-bold">Direct Serial Generation</DialogTitle>
                    </DialogHeader>

                    <form onSubmit={handleDirectSubmit} className="flex flex-col flex-1 overflow-hidden">
                        <div className="flex-1 overflow-y-auto p-6 space-y-6">
                            <div className="space-y-4">
                                <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider border-b pb-1">Product Details</h3>
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-1.5 col-span-2">
                                        <Label className="text-sm font-semibold text-slate-700">Item Name *</Label>
                                        <Combobox
                                            options={Object.keys(itemCodeMap)}
                                            value={directForm.itemName}
                                            onChange={(val) => setDirectForm(prev => ({ ...prev, itemName: val }))}
                                            placeholder="Search and select item"
                                            searchPlaceholder="Type item name..."
                                        />
                                    </div>
                                    <div className="space-y-1.5 col-span-2">
                                        <Label className="text-sm font-semibold text-slate-700">Vendor Name *</Label>
                                        <Combobox
                                            options={Object.keys(vendorCodes)}
                                            value={directForm.vendorName}
                                            onChange={(val) => setDirectForm(prev => ({ ...prev, vendorName: val }))}
                                            placeholder="Search and select vendor"
                                            searchPlaceholder="Type vendor name..."
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label className="text-sm font-semibold text-slate-700">Invoice Date *</Label>
                                        <Input
                                            type="date"
                                            value={directForm.invoiceDate}
                                            onChange={(e) => setDirectForm(prev => ({ ...prev, invoiceDate: e.target.value }))}
                                            className="h-9 bg-white border-slate-200 focus:ring-amber-500 focus:border-amber-500"
                                            required
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label className="text-sm font-semibold text-slate-700">Warranty (Months) *</Label>
                                        <Input
                                            type="number"
                                            min="0"
                                            value={directForm.duration}
                                            onChange={(e) => setDirectForm(prev => ({ ...prev, duration: e.target.value }))}
                                            placeholder="Warranty duration in months"
                                            className="h-9 bg-white border-slate-200 focus:ring-amber-500 focus:border-amber-500"
                                            required
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label className="text-sm font-semibold text-slate-700">Quantity *</Label>
                                        <Input
                                            type="number"
                                            value={directForm.quantity}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setDirectForm(prev => ({
                                                    ...prev,
                                                    quantity: val === "" ? "" : parseInt(val) || 0
                                                }));
                                            }}
                                            className="h-9 bg-white border-slate-200 focus:ring-amber-500 focus:border-amber-500"
                                            required
                                        />
                                    </div>
                                    <div className="space-y-1.5 flex flex-col justify-end">
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className="text-sm font-semibold text-slate-700">Serial Mode:</span>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant={directIsAutoMode ? "default" : "outline"}
                                                className={directIsAutoMode ? "bg-blue-600 hover:bg-blue-700 text-white min-w-[80px] h-8" : "border-amber-500 text-amber-600 hover:bg-amber-50 min-w-[80px] h-8"}
                                                onClick={() => setDirectIsAutoMode(!directIsAutoMode)}
                                                disabled={directIsAutoMode && directIsCheckingSequence && directEntries[0]?.serialNo?.includes("Loading...")}
                                            >
                                                {directIsAutoMode && directIsCheckingSequence ? (
                                                    <><Loader2 className="w-3 h-3 animate-spin mr-1.5" />Auto</>
                                                ) : (
                                                    directIsAutoMode ? "Auto" : "Manual"
                                                )}
                                            </Button>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-3 pt-2">
                                <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider border-b pb-1">Serial Numbers</h3>
                                <div className="grid grid-cols-12 gap-2 text-xs font-semibold text-gray-400 uppercase tracking-wide px-1 py-1">
                                    <div className="col-span-1 text-center">#</div>
                                    <div className="col-span-10">Serial No. *</div>
                                    <div className="col-span-1 text-center">QR</div>
                                </div>

                                <div className="space-y-2">
                                    {directEntries.map((entry, idx) => (
                                        <div key={idx} className="grid grid-cols-12 gap-2 items-center px-1">
                                            <div className="col-span-1 text-center text-sm font-medium text-gray-500">
                                                {idx + 1}
                                            </div>
                                            <div className="col-span-10">
                                                <Input
                                                    value={entry.serialNo}
                                                    onChange={(e) => updateDirectEntry(idx, e.target.value)}
                                                    placeholder={directIsAutoMode ? "Auto-generated" : "Enter Serial Number"}
                                                    className={`h-8 text-sm ${directIsAutoMode ? "bg-gray-50 font-mono" : ""}`}
                                                    required
                                                    readOnly={directIsAutoMode}
                                                />
                                            </div>
                                            <div className="col-span-1 flex justify-center">
                                                <Popover>
                                                    <PopoverTrigger asChild>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-8 w-8 p-0"
                                                            onClick={() => handleDirectPreview(idx)}
                                                            disabled={!entry.serialNo.trim() || !directForm.itemName}
                                                        >
                                                            <Eye className="h-4 w-4" />
                                                        </Button>
                                                    </PopoverTrigger>
                                                    <PopoverContent className="w-[420px] p-2 bg-white" side="left">
                                                        <div className="flex flex-col items-center gap-2">
                                                            <span className="text-xs font-semibold text-gray-500">Label Preview</span>
                                                            {directPreviewContent[idx] ? (
                                                                <div
                                                                    dangerouslySetInnerHTML={{ __html: directPreviewContent[idx] }}
                                                                    className="border shadow-sm max-w-full"
                                                                />
                                                            ) : (
                                                                <div className="flex items-center justify-center w-[400px] h-[190px] bg-slate-50 border border-dashed rounded text-slate-400">
                                                                    <Loader2 className="h-8 w-8 animate-spin" />
                                                                </div>
                                                            )}
                                                        </div>
                                                    </PopoverContent>
                                                </Popover>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <DialogFooter className="p-6 shrink-0 border-t">
                            <Button type="button" variant="outline" onClick={() => setDirectFormOpen(false)} disabled={isSubmitting}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={isSubmitting || directEntries.length === 0 || directEntries.some(e => e.serialNo.trim() === "" || e.serialNo.includes("Loading..."))}>
                                {isSubmitting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Submitting...</> : "Submit"}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* ── HISTORY DETAILS DIALOG ── */}
            <Dialog open={historyDialogOpen} onOpenChange={setHistoryDialogOpen}>
                <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col p-6">
                    <DialogHeader className="shrink-0 border-b pb-4">
                        <DialogTitle className="text-lg font-bold">Serial Details: {selectedHistoryRecord?.data?.indentNo}</DialogTitle>
                        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-gray-500">
                            <span>Item Name: <span className="font-semibold text-gray-900">{selectedHistoryRecord?.data?.itemName}</span></span>
                            <span>Item Code: <span className="font-semibold text-gray-900">{itemCodeMap[selectedHistoryRecord?.data?.itemName] || "N/A"}</span></span>
                            <span>Vendor Name: <span className="font-semibold text-gray-900">{selectedHistoryRecord?.data?.vendorName}</span></span>
                            <span>Lifts No: <span className="font-semibold text-gray-900">{selectedHistoryRecord?.data?.liftNo || "-"}</span></span>
                            <span>Invoice Date: <span className="font-semibold text-gray-900">{formatDateDash(selectedHistoryRecord?.data?.invoiceDate)}</span></span>
                            <span>Warranty Expiry: <span className="font-semibold text-gray-900">{formatDateDash(selectedHistoryRecord?.data?.warrantyExpiry)}</span></span>
                        </div>
                    </DialogHeader>

                    {/* QR and Serial list body */}
                    <div className="flex-1 overflow-y-auto py-4 space-y-4">
                        {selectedHistoryRecord?.data?.serials?.length === 0 ? (
                            <div className="text-center py-6 text-slate-400">
                                No serial numbers logged.
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {selectedHistoryRecord?.data?.serials?.map((s: any, idx: number) => {
                                    const itemName = selectedHistoryRecord?.data?.itemName || "";
                                    const itemCode = itemCodeMap[itemName] || "N/A";
                                    const productExpiry = selectedHistoryRecord?.data?.productExpiry || "";

                                    return (
                                        <div key={idx} className="flex flex-col items-center bg-white border p-3 rounded-lg shadow-sm">
                                            <div className="w-full flex items-center justify-between border-b pb-1.5 mb-2 text-xs font-semibold text-slate-500">
                                                <span>Label #{idx + 1}</span>
                                                <a
                                                    href={s.qrLink}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="text-blue-600 hover:underline flex items-center gap-0.5"
                                                >
                                                    Drive Image
                                                </a>
                                            </div>
                                            <LocalQRPreview
                                                itemName={itemName}
                                                itemCode={itemCode}
                                                serialNo={s.serialNo}
                                                expiryDate={productExpiry}
                                            />
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <DialogFooter className="shrink-0 pt-3 border-t flex items-center justify-between gap-4">
                        <Button
                            type="button"
                            variant="outline"
                            className="border-green-600 text-green-700 hover:bg-green-50 mr-auto"
                            onClick={handlePrintAllQRs}
                            disabled={isPrinting || selectedHistoryRecord?.data?.serials?.length === 0}
                        >
                            {isPrinting ? (
                                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Preparing...</>
                            ) : (
                                <><Printer className="w-4 h-4 mr-2" />Print QR Labels</>
                            )}
                        </Button>
                        <Button type="button" variant="outline" onClick={() => setHistoryDialogOpen(false)}>
                            Close
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
