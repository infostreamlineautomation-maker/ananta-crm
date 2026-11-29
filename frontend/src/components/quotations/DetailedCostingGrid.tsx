"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import {
  Check,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import {
  DetailedCostingComparisonColumn,
  DetailedCostingCustomColumn,
  DetailedCostingData,
  DetailedCostingQuantityTier,
  DetailedCostingRow,
  DetailedCostingRowComparisonItem,
} from "@/lib/types";
import { formatCurrency } from "@/lib/format";
import { Button } from "@/components/ui/Button";
import { useFormColumnWidths } from "@/lib/useFormColumnWidths";
import { FormResizableTh } from "@/components/ui/FormResizableTh";

const DETAILED_DEFAULT_WIDTHS: Record<string, number> = {
  sr_no: 48,
  item: 220,
  actions: 42,
};

function newRowId(): string {
  return `row_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
}

function newGroupId(): string {
  return `qty_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
}

export function formatCalculatedRate(num: number): string {
  if (num <= 0 || isNaN(num) || !isFinite(num)) return "";
  const rounded2 = Math.round(num * 100) / 100;
  if (Math.abs(num - rounded2) < 0.0001) {
    return num.toFixed(2);
  }
  return parseFloat(num.toFixed(4)).toString();
}

export function createBlankDetailedRow(itemName: string = ""): DetailedCostingRow {
  return {
    id: newRowId(),
    item_name: itemName,
    qty: "",
    rate: "",
    total: "",
    custom_fields: {},
    comparisons: {},
  };
}

export function createBlankQuantityTier(
  qty: string = "1000",
  totalAmount: string = "0.00",
  unitRate: string = "0.00",
  notes: string = ""
): DetailedCostingQuantityTier {
  return {
    id: `tier_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    qty,
    total_amount: totalAmount,
    unit_rate: unitRate,
    include_in_whatsapp: true,
    notes,
  };
}

export function createInitialDetailedCostingData(
  initialJobTitle: string = ""
): DetailedCostingData {
  const defaultGrpId = "qty_default_1";
  return {
    job_title: initialJobTitle || "",
    total_qty: "500",
    col_item_label: "Item",
    col_qty_label: "Qty.",
    col_rate_label: "Rate",
    col_total_label: "Total Amount",
    custom_columns: [],
    comparison_columns: [
      {
        id: defaultGrpId,
        qty: "500",
        total_cost: "0.00",
        cost_per_unit: "0.00",
        margin_percent: "0",
        margin_amount: "0.00",
        client_rate: "0.00",
        client_subtotal: "0.00",
      },
    ],
    rows: [
      createBlankDetailedRow(),
      createBlankDetailedRow(),
      createBlankDetailedRow(),
      createBlankDetailedRow(),
    ],
    total_cost: "0.00",
    cost_per_unit: "0.00",
    margin_percent: "0",
    client_rate: "0.00",
    client_subtotal: "0.00",
    costing_notes: "",
    quantity_tiers: [],
  };
}

export const DEFAULT_COMMON_PROCESS_TEMPLATES = [
  "Paper",
  "Printing",
  "Matt Lamination",
  "Gloss Lamination",
  "Creasing",
  "Die Punching",
  "Binding",
  "Spot UV / Foil",
  "Transportation",
];

export const STORAGE_KEY_QUICK_PROCESSES = "ananta_crm_costing_quick_processes";

/**
 * Normalizes quantity groups and row cell mappings for legacy and current schemas.
 */
function resolveGroupsAndRows(source: DetailedCostingData): {
  groups: DetailedCostingComparisonColumn[];
  rows: DetailedCostingRow[];
} {
  const rawRows =
    source.rows && source.rows.length > 0 ? source.rows : [createBlankDetailedRow()];
  const existingGroups = source.comparison_columns || [];

  if (existingGroups.length > 0) {
    const firstId = existingGroups[0].id;
    const normalizedRows = rawRows.map((r) => {
      const comps = { ...(r.comparisons || {}) };
      if (!comps[firstId] && (r.qty || r.rate || (r.total && parseFloat(r.total) > 0))) {
        comps[firstId] = {
          qty: r.qty || "",
          rate: r.rate || "",
          total: r.total || "",
        };
      }
      return { ...r, comparisons: comps };
    });
    return { groups: existingGroups, rows: normalizedRows };
  }

  // Migrate legacy single-sheet (+ optional bulk_quotes) into side-by-side Quantity Groups
  const baseGrpId = "qty_default_1";
  const baseQty = source.total_qty && parseFloat(source.total_qty) > 0 ? source.total_qty : "500";
  const migratedGroups: DetailedCostingComparisonColumn[] = [
    {
      id: baseGrpId,
      qty: baseQty,
      total_cost: source.total_cost || "0.00",
      cost_per_unit: source.cost_per_unit || "0.00",
      margin_percent: source.margin_percent || "0",
      margin_amount: "0.00",
      client_rate: source.client_rate || "0.00",
      client_subtotal: source.client_subtotal || source.total_cost || "0.00",
    },
  ];

  const legacyBulkQuotes = source.bulk_quotes || [];
  legacyBulkQuotes.forEach((bq) => {
    migratedGroups.push({
      id: bq.id || newGroupId(),
      qty: bq.target_qty || "1000",
      total_cost: bq.total_cost || "0.00",
      cost_per_unit: bq.cost_per_unit || "0.00",
      margin_percent: bq.margin_percent || "0",
      margin_amount: "0.00",
      client_rate: bq.client_rate || "0.00",
      client_subtotal: bq.client_subtotal || bq.total_cost || "0.00",
    });
  });

  const normalizedRows = rawRows.map((r, idx) => {
    const comps: Record<string, DetailedCostingRowComparisonItem> = {
      ...(r.comparisons || {}),
      [baseGrpId]: {
        qty: r.qty || "",
        rate: r.rate || "",
        total: r.total && parseFloat(r.total) !== 0 ? r.total : "",
      },
    };
    legacyBulkQuotes.forEach((bq, bIdx) => {
      const grpId = migratedGroups[bIdx + 1].id;
      const bRow = bq.rows?.[idx];
      if (bRow) {
        comps[grpId] = {
          qty: bRow.qty || "",
          rate: bRow.rate || "",
          total: bRow.total && parseFloat(bRow.total) !== 0 ? bRow.total : "",
        };
      }
    });
    return { ...r, comparisons: comps };
  });

  return { groups: migratedGroups, rows: normalizedRows };
}

function getCellValue(
  row: DetailedCostingRow,
  groupId: string
): DetailedCostingRowComparisonItem {
  return row.comparisons?.[groupId] || { qty: "", rate: "", total: "" };
}

function computeCellTotal(cell: DetailedCostingRowComparisonItem): number {
  const q = parseFloat(cell.qty || "0") || 0;
  const r = parseFloat(cell.rate || "0") || 0;
  if (q > 0) {
    return q * r;
  }
  return parseFloat(cell.total || "0") || 0;
}

/**
 * Universal builder for Detailed Costing WhatsApp proposals.
 * Formats checked comparison tiers when available, or batch rate.
 */
export function buildDetailedCostingWhatsappMessage(
  data: DetailedCostingData,
  clientName: string = "Sir/Madam",
  city: string = "",
  jobSubject: string = "",
  orgName: string = "Meewa Industries"
): string {
  const jobTitle = data.job_title || jobSubject || "Job";
  const totalQtyNum = parseFloat(data.total_qty || "0") || 0;
  const totalCost = parseFloat(data.total_cost || "0") || 0;
  const unitCost = parseFloat(data.cost_per_unit || "0") || 0;
  const clientRate = parseFloat(data.client_rate || "0") || unitCost;
  const clientSubtotal = parseFloat(data.client_subtotal || data.total_cost || "0") || 0;

  const lines: string[] = [];
  lines.push("Dear.");
  lines.push(`*${clientName}*`);
  if (city && city.trim()) lines.push(city.trim());
  lines.push("");
  lines.push(`Quotation Costing For : *${jobTitle.trim()}*`);
  lines.push("");

  const checkedTiers = (data.quantity_tiers || []).filter(
    (t) => t.include_in_whatsapp !== false
  );

  if (checkedTiers.length > 0) {
    lines.push(`📦 *Quantity & Rate Comparison:*`);
    checkedTiers.forEach((t) => {
      const q = Number(t.qty || 0).toLocaleString();
      const r = parseFloat(t.unit_rate || "0").toFixed(2);
      const tot = parseFloat(t.total_amount || "0").toFixed(2);
      const noteStr = t.notes?.trim() ? ` _(${t.notes.trim()})_` : "";
      lines.push(`• *${q} pcs* ➜ Rate: *Rs. ${r}* / pc (Total: Rs. ${tot})${noteStr}`);
    });
    lines.push("");
  } else {
    if (totalQtyNum > 0 && clientRate > 0) {
      lines.push(`📦 *Quantity:* ${totalQtyNum.toLocaleString()} pcs`);
      lines.push(`🏷️ *Product Rate:* Rs. ${clientRate.toFixed(2)}/- + GST per pc`);
    }
    lines.push(
      `💰 *Total Amount:* Rs. ${
        clientSubtotal > 0 ? clientSubtotal.toFixed(2) : totalCost.toFixed(2)
      }`
    );
    lines.push("");
  }

  if (data.costing_notes?.trim()) {
    lines.push(`📝 *Specifications:* ${data.costing_notes.trim()}`);
    lines.push("");
  }

  lines.push("Thank you... Thank you.... Very much...");
  return lines.join("\n");
}

/**
 * WhatsApp proposal with full internal production breakdown.
 */
export function buildDetailedCostingWhatsappWithBreakdown(
  data: DetailedCostingData,
  clientName: string = "Sir/Madam",
  city: string = "",
  jobSubject: string = "",
  orgName: string = "Meewa Industries"
): string {
  const base = buildDetailedCostingWhatsappMessage(data, clientName, city, jobSubject, orgName);
  const activeRows = (data.rows || []).filter(
    (r) => r.item_name && r.item_name.trim().length > 0
  );
  if (activeRows.length === 0) return base;

  const parts = base.split("Thank you... Thank you.... Very much...");
  const lines: string[] = [];
  lines.push(parts[0].trimEnd());
  lines.push("");
  lines.push(`📊 *Production Breakdown:*`);
  activeRows.forEach((r) => {
    const q = r.qty || "1";
    const rt = r.rate || "0";
    const tot = r.total || "0";
    lines.push(`• ${r.item_name.trim()}: ${q} × Rs. ${rt} = Rs. ${tot}`);
  });
  lines.push("─────────────────────────────");
  lines.push("Thank you... Thank you.... Very much...");
  return lines.join("\n");
}

interface DetailedCostingGridProps {
  data: DetailedCostingData;
  currencyCode?: string;
  onChange: (updated: DetailedCostingData) => void;
  readOnly?: boolean;
}

export function DetailedCostingGrid({
  data,
  currencyCode = "INR",
  onChange,
  readOnly = false,
}: DetailedCostingGridProps) {
  const toast = useToast();
  const [editingHeaderKey, setEditingHeaderKey] = useState<string | null>(null);
  const [headerTempText, setHeaderTempText] = useState("");
  const [newColName, setNewColName] = useState("");
  const [isAddingCol, setIsAddingCol] = useState(false);

  // Add Bulk Qty inline popover state
  const [isAddingBulkQty, setIsAddingBulkQty] = useState(false);
  const [newBulkQtyInput, setNewBulkQtyInput] = useState("");
  const [copyPrevOnAdd, setCopyPrevOnAdd] = useState(true);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupQtyTemp, setGroupQtyTemp] = useState("");

  // Quick Add Common Process Rows state (customizable: add/remove/persist)
  const [quickProcesses, setQuickProcesses] = useState<string[]>(() => {
    if (data.custom_process_templates && data.custom_process_templates.length > 0) {
      return data.custom_process_templates;
    }
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(STORAGE_KEY_QUICK_PROCESSES);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      } catch {
        // fallback to defaults
      }
    }
    return DEFAULT_COMMON_PROCESS_TEMPLATES;
  });
  const [isAddingProcess, setIsAddingProcess] = useState(false);
  const [newProcessInput, setNewProcessInput] = useState("");
  const [isManagingProcesses, setIsManagingProcesses] = useState(false);
  const [showQuickProcesses, setShowQuickProcesses] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("ananta_crm_show_quick_processes");
        if (saved !== null) return saved === "true";
      } catch {}
    }
    return true;
  });

  function toggleQuickProcesses() {
    setShowQuickProcesses((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("ananta_crm_show_quick_processes", String(next));
        } catch {}
      }
      return next;
    });
  }

  useEffect(() => {
    if (data.custom_process_templates && data.custom_process_templates.length > 0) {
      setQuickProcesses(data.custom_process_templates);
    }
  }, [data.custom_process_templates]);

  function handleSaveNewProcess() {
    const clean = newProcessInput.trim();
    if (!clean) return;
    if (quickProcesses.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      toast.error(`"${clean}" is already in your quick process list.`);
      return;
    }
    const updated = [...quickProcesses, clean];
    setQuickProcesses(updated);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STORAGE_KEY_QUICK_PROCESSES, JSON.stringify(updated));
      } catch {}
    }
    updateDataAndRecalculate({ custom_process_templates: updated });
    setNewProcessInput("");
    setIsAddingProcess(false);
    toast.success(`Added "${clean}" to quick processes.`);
  }

  function handleRemoveQuickProcess(nameToRemove: string) {
    const updated = quickProcesses.filter((p) => p !== nameToRemove);
    setQuickProcesses(updated);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STORAGE_KEY_QUICK_PROCESSES, JSON.stringify(updated));
      } catch {}
    }
    updateDataAndRecalculate({ custom_process_templates: updated });
    toast.success(`Removed "${nameToRemove}" from quick processes.`);
  }

  function handleResetQuickProcesses() {
    setQuickProcesses(DEFAULT_COMMON_PROCESS_TEMPLATES);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(
          STORAGE_KEY_QUICK_PROCESSES,
          JSON.stringify(DEFAULT_COMMON_PROCESS_TEMPLATES)
        );
      } catch {}
    }
    updateDataAndRecalculate({ custom_process_templates: DEFAULT_COMMON_PROCESS_TEMPLATES });
    toast.success("Reset quick processes to default templates.");
  }

  const customCols = data.custom_columns || [];
  const { groups, rows } = useMemo(() => resolveGroupsAndRows(data), [data]);
  const colGrid = useFormColumnWidths("detailed_costing_excel_grid", DETAILED_DEFAULT_WIDTHS, 50);

  const detailedTotalWidth = useMemo(() => {
    const customSum = customCols.reduce((sum, c) => sum + colGrid.getWidth(c.key, 125), 0);
    const groupsSum = groups.reduce(
      (sum, g) =>
        sum +
        colGrid.getWidth(`g_${g.id}_qty`, 88) +
        colGrid.getWidth(`g_${g.id}_rate`, 92) +
        colGrid.getWidth(`g_${g.id}_total`, 116),
      0
    );
    return (
      colGrid.getWidth("sr_no") +
      colGrid.getWidth("item") +
      customSum +
      groupsSum +
      (readOnly ? 0 : 42)
    );
  }, [customCols, groups, colGrid, readOnly]);

  /**
   * Recomputes every row's totals and every Quantity Group's footer totals,
   * keeping margin_percent <-> margin_amount, Group 1 summary fields, and
   * quantity_tiers (for WhatsApp & Print PDF) synchronized.
   */
  function commitRecalculated(
    nextRows: DetailedCostingRow[],
    nextGroups: DetailedCostingComparisonColumn[],
    extraPartial: Partial<DetailedCostingData> = {},
    marginSourceByGroup: Record<string, "percent" | "amount"> = {}
  ) {
    const firstGroupId = nextGroups[0]?.id;

    // 1. Recompute each row's per-group cells (cascading auto-copied cells from previous group) and sync Group 1 onto root row fields
    const computedRows: DetailedCostingRow[] = nextRows.map((r) => {
      const nextComps: Record<string, DetailedCostingRowComparisonItem> = {};
      nextGroups.forEach((g, gIdx) => {
        const cell = getCellValue(r, g.id);
        if (gIdx > 0 && cell.is_custom === false) {
          const prevCell = nextComps[nextGroups[gIdx - 1].id];
          nextComps[g.id] = {
            qty: prevCell?.qty ?? "",
            rate: prevCell?.rate ?? "",
            total: prevCell?.total ?? "",
            is_custom: false,
          };
          return;
        }

        const q = parseFloat(cell.qty || "0") || 0;
        const rowTot = computeCellTotal(cell);

        nextComps[g.id] = {
          qty: cell.qty ?? "",
          rate: cell.rate ?? "",
          // Keep user's lump-sum entry clean when q === 0, or formatted q*rate
          total:
            q > 0
              ? rowTot > 0
                ? rowTot.toFixed(2)
                : ""
              : cell.total ?? "",
          is_custom: gIdx === 0 ? true : cell.is_custom ?? true,
        };
      });

      const primaryCell = firstGroupId ? nextComps[firstGroupId] : undefined;
      const primaryTotal = primaryCell ? computeCellTotal(primaryCell) : 0;

      return {
        ...r,
        qty: primaryCell?.qty || "",
        rate: primaryCell?.rate || "",
        total: primaryTotal > 0 ? primaryTotal.toFixed(2) : "0.00",
        comparisons: nextComps,
      };
    });

    // 2. Compute per-group base totals, per-pc cost, two-way margin, and final client totals
    const computedGroups: DetailedCostingComparisonColumn[] = nextGroups.map((g) => {
      const groupBaseTotal = computedRows.reduce(
        (sum, r) => sum + computeCellTotal(getCellValue(r, g.id)),
        0
      );
      const batchQty = parseFloat(g.qty || "0") || 0;
      const costPerPc = batchQty > 0 ? groupBaseTotal / batchQty : 0;

      const source = marginSourceByGroup[g.id];
      let marginPctStr = g.margin_percent ?? "0";
      let marginAmtStr = g.margin_amount ?? "0.00";
      let marginPctNum = parseFloat(marginPctStr) || 0;
      let marginAmtNum = parseFloat(marginAmtStr) || 0;

      if (source === "amount") {
        // User edited Margin Rs. -> recalculate Margin %
        marginPctNum = groupBaseTotal > 0 ? (marginAmtNum / groupBaseTotal) * 100 : 0;
        marginPctStr = marginAmtNum > 0 && groupBaseTotal > 0 ? marginPctNum.toFixed(2) : "0";
      } else {
        // Default / Percent edited / Row changed: compute Margin Rs. from Margin %
        marginAmtNum = groupBaseTotal * (marginPctNum / 100);
        marginAmtStr = marginAmtNum > 0 ? marginAmtNum.toFixed(2) : "0.00";
      }

      const clientTotal = groupBaseTotal + marginAmtNum;
      const clientRate = batchQty > 0 ? clientTotal / batchQty : 0;

      return {
        ...g,
        total_cost: groupBaseTotal.toFixed(2),
        cost_per_unit: costPerPc.toFixed(2),
        margin_percent: marginPctStr,
        margin_amount: marginAmtStr,
        client_rate: clientRate.toFixed(2),
        client_subtotal: clientTotal.toFixed(2),
      };
    });

    const primaryGroup = computedGroups[0];

    const quantityTiers: DetailedCostingQuantityTier[] = computedGroups.map((g) => ({
      id: g.id,
      qty: g.qty || "0",
      total_amount: g.client_subtotal || g.total_cost || "0.00",
      unit_rate: g.client_rate || g.cost_per_unit || "0.00",
      margin_percent: g.margin_percent || "0",
      include_in_whatsapp: true,
      notes: "",
    }));

    const nextData: DetailedCostingData = {
      ...data,
      ...extraPartial,
      rows: computedRows,
      comparison_columns: computedGroups,
      selected_comparison_id: primaryGroup?.id || null,
      bulk_quotes: [],
      total_qty: primaryGroup?.qty || "",
      total_cost: primaryGroup?.total_cost || "0.00",
      cost_per_unit: primaryGroup?.cost_per_unit || "0.00",
      margin_percent: primaryGroup?.margin_percent || "0",
      client_rate: primaryGroup?.client_rate || "0.00",
      client_subtotal: primaryGroup?.client_subtotal || "0.00",
      quantity_tiers: quantityTiers,
    };

    onChange(nextData);
  }

  function updateDataAndRecalculate(partial: Partial<DetailedCostingData>) {
    commitRecalculated(
      partial.rows ?? rows,
      partial.comparison_columns ?? groups,
      partial
    );
  }

  // Row modifications
  function handleRowItemChange(rowIndex: number, val: string) {
    const updatedRows = [...rows];
    updatedRows[rowIndex] = { ...updatedRows[rowIndex], item_name: val };
    commitRecalculated(updatedRows, groups);
  }

  function handleCustomFieldChange(rowIndex: number, colKey: string, val: string) {
    const updatedRows = [...rows];
    const currentRow = updatedRows[rowIndex];
    updatedRows[rowIndex] = {
      ...currentRow,
      custom_fields: {
        ...(currentRow.custom_fields || {}),
        [colKey]: val,
      },
    };
    commitRecalculated(updatedRows, groups);
  }

  function handleGroupCellChange(
    rowIndex: number,
    groupId: string,
    field: "qty" | "rate" | "total",
    val: string
  ) {
    const updatedRows = [...rows];
    const currentRow = updatedRows[rowIndex];
    const cell = getCellValue(currentRow, groupId);
    let nextCell: DetailedCostingRowComparisonItem = { ...cell };

    if (field === "total") {
      const q = parseFloat(cell.qty || "0") || 0;
      const tot = parseFloat(val || "0") || 0;
      const nextRate =
        q > 0 ? (tot > 0 ? formatCalculatedRate(tot / q) : "") : cell.rate;
      nextCell = {
        ...cell,
        rate: nextRate,
        total: val,
        is_custom: true,
      };
    } else if (field === "rate") {
      const q = parseFloat(cell.qty || "0") || 0;
      const r = parseFloat(val || "0") || 0;
      const tot = q * r;
      nextCell = {
        ...cell,
        rate: val,
        total: q > 0 ? (tot > 0 ? tot.toFixed(2) : "") : cell.total,
        is_custom: true,
      };
    } else if (field === "qty") {
      const q = parseFloat(val || "0") || 0;
      const r = parseFloat(cell.rate || "0") || 0;
      const tot = q * r;
      nextCell = {
        ...cell,
        qty: val,
        total: q > 0 ? (tot > 0 ? tot.toFixed(2) : "") : cell.total,
        is_custom: true,
      };
    }

    updatedRows[rowIndex] = {
      ...currentRow,
      comparisons: {
        ...(currentRow.comparisons || {}),
        [groupId]: nextCell,
      },
    };
    commitRecalculated(updatedRows, groups);
  }

  function handleGroupMarginChange(
    groupId: string,
    mode: "percent" | "amount",
    val: string
  ) {
    const nextGroups = groups.map((g) => {
      if (g.id !== groupId) return g;
      return mode === "percent"
        ? { ...g, margin_percent: val }
        : { ...g, margin_amount: val };
    });
    commitRecalculated(rows, nextGroups, {}, { [groupId]: mode });
  }

  function handleAddRow(itemName: string = "") {
    if (itemName) {
      const firstEmptyIdx = rows.findIndex((r) => {
        const hasName = r.item_name && r.item_name.trim() !== "";
        const hasValues = groups.some((g) => {
          const c = getCellValue(r, g.id);
          return Boolean(c.qty || c.rate || (c.total && parseFloat(c.total) !== 0));
        });
        return !hasName && !hasValues;
      });
      if (firstEmptyIdx !== -1) {
        const updatedRows = [...rows];
        updatedRows[firstEmptyIdx] = {
          ...updatedRows[firstEmptyIdx],
          item_name: itemName,
        };
        commitRecalculated(updatedRows, groups);
        toast.success(`Added "${itemName}" row to costing sheet.`);
        return;
      }
    }
    const newRow = createBlankDetailedRow(itemName);
    groups.forEach((g, gIdx) => {
      if (gIdx > 0 && rows.some((r) => r.comparisons?.[g.id]?.is_custom === false)) {
        newRow.comparisons = {
          ...(newRow.comparisons || {}),
          [g.id]: { qty: "", rate: "", total: "", is_custom: false },
        };
      }
    });
    const updatedRows = [...rows, newRow];
    commitRecalculated(updatedRows, groups);
    if (itemName) {
      toast.success(`Added "${itemName}" row to costing sheet.`);
    }
  }

  function handleDeleteRow(index: number) {
    if (rows.length <= 1) {
      commitRecalculated([createBlankDetailedRow()], groups);
      return;
    }
    const updatedRows = rows.filter((_, i) => i !== index);
    commitRecalculated(updatedRows, groups);
  }

  // Quantity Group management (+ Add Bulk Qty, Copy Prev, Edit Qty header, Delete Group)
  function handleAddBulkQtyGroup() {
    const cleanQty = newBulkQtyInput.trim();
    const numQty = parseFloat(cleanQty);
    if (!cleanQty || isNaN(numQty) || numQty <= 0) {
      toast.error("Please enter a valid quantity (e.g. 1000, 2000).");
      return;
    }
    const grpId = newGroupId();
    const prevGroup = groups[groups.length - 1];
    const newGroup: DetailedCostingComparisonColumn = {
      id: grpId,
      qty: cleanQty,
      total_cost: "0.00",
      cost_per_unit: "0.00",
      margin_percent: copyPrevOnAdd ? prevGroup?.margin_percent || "0" : "0",
      margin_amount: "0.00",
      client_rate: "0.00",
      client_subtotal: "0.00",
    };

    const updatedRows = rows.map((r) => {
      const seed =
        copyPrevOnAdd && prevGroup
          ? getCellValue(r, prevGroup.id)
          : { qty: "", rate: "", total: "" };
      return {
        ...r,
        comparisons: {
          ...(r.comparisons || {}),
          [grpId]: {
            qty: seed.qty || "",
            rate: seed.rate || "",
            total: seed.total || "",
            is_custom: !copyPrevOnAdd,
          },
        },
      };
    });

    setNewBulkQtyInput("");
    setIsAddingBulkQty(false);
    commitRecalculated(updatedRows, [...groups, newGroup]);
    const prevLabel = prevGroup ? Number(prevGroup.qty || 0).toLocaleString() : "";
    toast.success(
      copyPrevOnAdd && prevLabel
        ? `Added ${Number(cleanQty).toLocaleString()} Qty. (copied from ${prevLabel} Qty. until edited).`
        : `Added ${Number(cleanQty).toLocaleString()} Qty. group.`
    );
  }

  function handleCopyFromPreviousGroup(gIdx: number) {
    if (gIdx <= 0) return;
    const prevGroup = groups[gIdx - 1];
    const targetGroup = groups[gIdx];
    const updatedRows = rows.map((r) => {
      const seed = getCellValue(r, prevGroup.id);
      return {
        ...r,
        comparisons: {
          ...(r.comparisons || {}),
          [targetGroup.id]: {
            qty: seed.qty || "",
            rate: seed.rate || "",
            total: seed.total || "",
            is_custom: false,
          },
        },
      };
    });
    const nextGroups = groups.map((g, idx) =>
      idx === gIdx ? { ...g, margin_percent: prevGroup.margin_percent || "0" } : g
    );
    commitRecalculated(updatedRows, nextGroups);
    toast.success(
      `Copied values from ${Number(prevGroup.qty || 0).toLocaleString()} Qty. into ${Number(targetGroup.qty || 0).toLocaleString()} Qty. (auto-synced until edited).`
    );
  }

  function handleSaveGroupQty(groupId: string) {
    const clean = groupQtyTemp.trim();
    if (!clean || isNaN(parseFloat(clean)) || parseFloat(clean) <= 0) {
      setEditingGroupId(null);
      return;
    }
    const nextGroups = groups.map((g) => (g.id === groupId ? { ...g, qty: clean } : g));
    setEditingGroupId(null);
    commitRecalculated(rows, nextGroups);
  }

  function handleDeleteGroup(groupId: string) {
    if (groups.length <= 1) return;
    const target = groups.find((g) => g.id === groupId);
    const nextGroups = groups.filter((g) => g.id !== groupId);
    const nextRows = rows.map((r) => {
      const copy = { ...(r.comparisons || {}) };
      delete copy[groupId];
      return { ...r, comparisons: copy };
    });
    commitRecalculated(nextRows, nextGroups);
    toast.success(`Removed ${Number(target?.qty || 0).toLocaleString()} Qty. group.`);
  }

  // Header label edits & Custom columns
  function handleStartEditHeader(key: string, currentLabel: string) {
    if (readOnly) return;
    setEditingHeaderKey(key);
    setHeaderTempText(currentLabel);
  }

  function handleSaveHeaderEdit(key: string) {
    const clean = headerTempText.trim();
    if (!clean) {
      setEditingHeaderKey(null);
      return;
    }
    if (key === "item") {
      updateDataAndRecalculate({ col_item_label: clean });
    } else if (key === "qty") {
      updateDataAndRecalculate({ col_qty_label: clean });
    } else if (key === "rate") {
      updateDataAndRecalculate({ col_rate_label: clean });
    } else if (key === "total") {
      updateDataAndRecalculate({ col_total_label: clean });
    } else {
      const updatedCustom = customCols.map((c) =>
        c.key === key ? { ...c, label: clean } : c
      );
      updateDataAndRecalculate({ custom_columns: updatedCustom });
    }
    setEditingHeaderKey(null);
  }

  function handleAddCustomColumn() {
    const clean = newColName.trim();
    if (!clean) return;
    const newKey = `col_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const updatedCustom: DetailedCostingCustomColumn[] = [
      ...customCols,
      { key: newKey, label: clean },
    ];
    setNewColName("");
    setIsAddingCol(false);
    updateDataAndRecalculate({ custom_columns: updatedCustom });
  }

  function handleDeleteCustomColumn(key: string) {
    const updatedCustom = customCols.filter((c) => c.key !== key);
    const updatedRows = rows.map((r) => {
      const copy = { ...(r.custom_fields || {}) };
      delete copy[key];
      return { ...r, custom_fields: copy };
    });
    commitRecalculated(updatedRows, groups, { custom_columns: updatedCustom });
  }

  const colItemLabel = data.col_item_label || "Item";
  const colQtyLabel = data.col_qty_label || "Qty.";
  const colRateLabel =
    !data.col_rate_label || data.col_rate_label === "Rate / pc" ? "Rate" : data.col_rate_label;
  const colTotalLabel = data.col_total_label || "Total Amount";

  return (
    <div className="flex flex-col gap-3.5">
      {/* Quick Add Common Processes Recommendation Stripe (Default unhidden, toggleable) */}
      {!readOnly && showQuickProcesses && (
        <div className="rounded-xl border border-border bg-surface-sunken/40 px-4 py-2.5 shadow-2xs flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-ink uppercase tracking-wide">
              Quick Add Common Process Rows:
            </span>
            <div className="flex items-center gap-2">
              {!isAddingProcess && (
                <button
                  type="button"
                  onClick={() => setIsAddingProcess(true)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-bold text-primary-600 hover:text-primary-700 cursor-pointer"
                  title="Add a custom process to this quick list"
                >
                  <Plus className="h-3 w-3" />
                  <span>Add</span>
                </button>
              )}
              <span className="text-border">|</span>
              <button
                type="button"
                onClick={() => setIsManagingProcesses((prev) => !prev)}
                className={clsx(
                  "inline-flex items-center gap-1 text-[11px] font-semibold transition cursor-pointer",
                  isManagingProcesses
                    ? "text-amber-800 font-bold underline"
                    : "text-ink-muted hover:text-ink"
                )}
                title={isManagingProcesses ? "Finish managing" : "Remove processes from this quick list"}
              >
                {isManagingProcesses ? "Done" : "Manage / Remove"}
              </button>
              <span className="text-border">|</span>
              <button
                type="button"
                onClick={toggleQuickProcesses}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-ink transition cursor-pointer"
                title="Hide Quick Add process suggestions"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span>Hide</span>
              </button>
            </div>
          </div>

          {isAddingProcess && (
            <div className="flex items-center gap-1.5 p-1 rounded-lg border border-primary-300 bg-white shadow-2xs max-w-md">
              <input
                type="text"
                value={newProcessInput}
                onChange={(e) => setNewProcessInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSaveNewProcess();
                  } else if (e.key === "Escape") {
                    setIsAddingProcess(false);
                    setNewProcessInput("");
                  }
                }}
                placeholder="e.g. UV Varnish, Box Making, Embossing..."
                className="flex-1 text-xs px-2 py-1 border border-border rounded focus:border-primary-500 focus:outline-none"
                autoFocus
              />
              <button
                type="button"
                onClick={handleSaveNewProcess}
                className="px-2.5 py-1 text-xs font-bold text-white bg-primary-600 hover:bg-primary-700 rounded transition cursor-pointer"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAddingProcess(false);
                  setNewProcessInput("");
                }}
                className="p-1 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {quickProcesses.map((tmpl) => (
              <div
                key={tmpl}
                className={clsx(
                  "group inline-flex items-center rounded-md border text-[11px] font-medium transition shadow-2xs",
                  isManagingProcesses
                    ? "border-amber-400 bg-amber-50 text-amber-950 font-semibold"
                    : "border-border bg-surface hover:bg-surface-hover hover:border-primary-400 text-ink"
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isManagingProcesses) {
                      handleRemoveQuickProcess(tmpl);
                    } else {
                      handleAddRow(tmpl);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 cursor-pointer"
                  title={
                    isManagingProcesses
                      ? `Click to remove "${tmpl}" from quick list`
                      : `Add "${tmpl}" process row to table`
                  }
                >
                  {!isManagingProcesses && <Plus className="h-3 w-3 text-primary-600" />}
                  <span>{tmpl}</span>
                </button>

                {isManagingProcesses ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveQuickProcess(tmpl);
                    }}
                    className="pr-1.5 pl-0.5 text-red-600 hover:text-red-800 transition cursor-pointer"
                    title={`Remove "${tmpl}" from quick list`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveQuickProcess(tmpl);
                    }}
                    className="opacity-0 group-hover:opacity-100 pr-1 pl-0.5 text-neutral-400 hover:text-red-600 transition cursor-pointer"
                    title={`Remove "${tmpl}" from quick list`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {isManagingProcesses && (
            <div className="flex items-center justify-between pt-1 border-t border-border/50 text-[10.5px]">
              <span className="text-amber-800">
                Click ✕ on any process to remove it from quick list.
              </span>
              <button
                type="button"
                onClick={handleResetQuickProcesses}
                className="text-ink-muted hover:text-ink underline cursor-pointer"
              >
                Reset Defaults
              </button>
            </div>
          )}
        </div>
      )}

      {/* Detailed Costing Sheet Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-sunken/40 px-5 py-2.5 rounded-lg">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-bold text-ink">Detailed Costing Sheet</span>
          <span className="text-[11px] font-semibold text-ink-muted bg-surface px-2 py-0.5 rounded-full border border-border">
            {rows.filter((r) => r.item_name && r.item_name.trim()).length} processes entered
          </span>
          <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
            {groups.length} {groups.length === 1 ? "qty tier" : "qty tiers"}
          </span>
          {!readOnly && !showQuickProcesses && (
            <button
              type="button"
              onClick={toggleQuickProcesses}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-primary-700 hover:border-primary-300 transition cursor-pointer"
              title="Show Quick Add Common Process Rows"
            >
              <Eye className="h-3 w-3 text-primary-600" />
              <span>Quick Add Processes</span>
            </button>
          )}
        </div>

        {/* Action Buttons: Add Column, Add Bulk Qty, Add Row */}
        {!readOnly && (
          <div className="flex items-center gap-2 flex-wrap">
            {isAddingCol ? (
              <div className="flex items-center gap-1.5 bg-white border border-primary-500 rounded-md p-1 shadow-xs">
                <input
                  type="text"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCustomColumn();
                    }
                    if (e.key === "Escape") setIsAddingCol(false);
                  }}
                  autoFocus
                  placeholder="Column name (e.g. Size)"
                  className="text-xs px-2 py-1 text-ink focus:outline-none w-36"
                />
                <button
                  type="button"
                  onClick={handleAddCustomColumn}
                  className="p-1 rounded bg-primary-600 text-white hover:bg-primary-700 transition cursor-pointer"
                  title="Add column"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddingCol(false)}
                  className="p-1 rounded text-ink-muted hover:text-ink hover:bg-surface-sunken transition cursor-pointer"
                  title="Cancel"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setIsAddingCol(true)}
                className="text-xs h-8 gap-1.5 border-border hover:border-primary-400"
              >
                <Plus className="h-3.5 w-3.5 text-primary-600" />
                <span>Add Column</span>
              </Button>
            )}

            {isAddingBulkQty ? (
              <div className="flex items-center gap-2 bg-white border border-emerald-500 rounded-md px-2 py-1 shadow-xs">
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={newBulkQtyInput}
                  onChange={(e) => setNewBulkQtyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddBulkQtyGroup();
                    }
                    if (e.key === "Escape") {
                      setIsAddingBulkQty(false);
                      setNewBulkQtyInput("");
                    }
                  }}
                  autoFocus
                  placeholder="Bulk Qty (e.g. 1000)"
                  className="text-xs px-1.5 py-0.5 text-ink focus:outline-none w-28 font-mono"
                />
                <label
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted cursor-pointer select-none border-l border-border pl-2"
                  title={`Copy values from ${Number(groups[groups.length - 1]?.qty || 0).toLocaleString()} Qty. until changed`}
                >
                  <input
                    type="checkbox"
                    checked={copyPrevOnAdd}
                    onChange={(e) => setCopyPrevOnAdd(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-border text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <span>Copy prev</span>
                </label>
                <button
                  type="button"
                  onClick={handleAddBulkQtyGroup}
                  className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 transition cursor-pointer"
                  title="Add bulk quantity group"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingBulkQty(false);
                    setNewBulkQtyInput("");
                  }}
                  className="p-1 rounded text-ink-muted hover:text-ink hover:bg-surface-sunken transition cursor-pointer"
                  title="Cancel"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setIsAddingBulkQty(true)}
                className="text-xs h-8 gap-1.5 border-emerald-300 bg-emerald-50/50 hover:bg-emerald-100/60 text-emerald-800 font-bold"
                title="Add another side-by-side Quantity group (Qty., Rate, Total Amount)"
              >
                <Layers className="h-3.5 w-3.5 text-emerald-600" />
                <span>+ Add Bulk Qty</span>
              </Button>
            )}

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => handleAddRow()}
              className="text-xs h-8 gap-1.5 border-border hover:border-primary-400"
            >
              <Plus className="h-3.5 w-3.5 text-primary-600" />
              <span>Add Row</span>
            </Button>

            {colGrid.hasCustomWidths && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={colGrid.resetAllWidths}
                className="text-xs h-8 gap-1 border-border text-ink-muted hover:text-ink"
                title="Reset column widths to default"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset Widths</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Spreadsheet Table matching Excel Side-by-Side Quantity Group Layout */}
      <div className="overflow-x-auto rounded-lg border border-border shadow-2xs bg-white">
        <table
          style={{ width: `${detailedTotalWidth}px`, minWidth: "100%" }}
          className="table-fixed text-left text-xs border-collapse"
        >
          <colgroup>
            <col style={{ width: `${colGrid.getWidth("sr_no")}px` }} />
            <col style={{ width: `${colGrid.getWidth("item")}px` }} />
            {customCols.map((c) => (
              <col key={c.key} style={{ width: `${colGrid.getWidth(c.key, 125)}px` }} />
            ))}
            {groups.map((g) => (
              <Fragment key={g.id}>
                <col style={{ width: `${colGrid.getWidth(`g_${g.id}_qty`, 88)}px` }} />
                <col style={{ width: `${colGrid.getWidth(`g_${g.id}_rate`, 92)}px` }} />
                <col style={{ width: `${colGrid.getWidth(`g_${g.id}_total`, 116)}px` }} />
              </Fragment>
            ))}
            {!readOnly && <col style={{ width: "42px" }} />}
          </colgroup>

          <thead>
            {/* Tier 1 Header: Sr. No., Item, Custom Cols, plus each "500 Qty." / "1000 Qty." banner */}
            <tr className="border-b border-border bg-surface-sunken/70 text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              <FormResizableTh
                colKey="sr_no"
                rowSpan={2}
                width={colGrid.getWidth("sr_no")}
                isResizing={colGrid.resizingKey === "sr_no"}
                onResizeStart={colGrid.startResize}
                onResetWidth={colGrid.resetWidth}
                className="px-2 py-2 text-center border-r border-border align-bottom"
              >
                Sr. No.
              </FormResizableTh>

              <FormResizableTh
                colKey="item"
                rowSpan={2}
                width={colGrid.getWidth("item")}
                isResizing={colGrid.resizingKey === "item"}
                onResizeStart={colGrid.startResize}
                onResetWidth={colGrid.resetWidth}
                className="px-3 py-2 border-r border-border align-bottom"
              >
                {editingHeaderKey === "item" ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={headerTempText}
                      onChange={(e) => setHeaderTempText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveHeaderEdit("item");
                        if (e.key === "Escape") setEditingHeaderKey(null);
                      }}
                      autoFocus
                      className="bg-white text-ink text-xs px-2 py-0.5 rounded border border-primary-500 font-medium w-full"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveHeaderEdit("item")}
                      className="p-1 text-primary-700 hover:bg-primary-50 rounded"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between group">
                    <span
                      onClick={() => handleStartEditHeader("item", colItemLabel)}
                      className="cursor-pointer hover:text-primary-700 flex items-center gap-1.5"
                      title="Click to rename column header"
                    >
                      {colItemLabel}
                      {!readOnly && (
                        <Edit2 className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity text-primary-600" />
                      )}
                    </span>
                  </div>
                )}
              </FormResizableTh>

              {customCols.map((c) => (
                <FormResizableTh
                  key={c.key}
                  colKey={c.key}
                  rowSpan={2}
                  width={colGrid.getWidth(c.key, 125)}
                  isResizing={colGrid.resizingKey === c.key}
                  onResizeStart={colGrid.startResize}
                  onResetWidth={colGrid.resetWidth}
                  className="px-2.5 py-2 text-center border-r border-border align-bottom"
                >
                  {editingHeaderKey === c.key ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={headerTempText}
                        onChange={(e) => setHeaderTempText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleSaveHeaderEdit(c.key);
                          if (e.key === "Escape") setEditingHeaderKey(null);
                        }}
                        autoFocus
                        className="bg-white text-ink text-xs px-1.5 py-0.5 rounded border border-primary-500 font-medium w-full"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveHeaderEdit(c.key)}
                        className="p-1 text-primary-700 hover:bg-primary-50 rounded"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between group">
                      <span
                        onClick={() => handleStartEditHeader(c.key, c.label)}
                        className="cursor-pointer hover:text-primary-700 truncate"
                        title="Click to rename column header"
                      >
                        {c.label}
                      </span>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCustomColumn(c.key)}
                          className="p-0.5 text-ink-muted hover:text-red-600 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Delete column"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </FormResizableTh>
              ))}

              {/* Quantity Group Headers: e.g. "500 Qty.", "1000 Qty.", "2000 Qty." */}
              {groups.map((grp, gIdx) => {
                const isEditingThisGrp = editingGroupId === grp.id;
                const displayQty = grp.qty ? Number(grp.qty).toLocaleString() : "0";
                const prevGrp = gIdx > 0 ? groups[gIdx - 1] : null;
                const prevDisplayQty = prevGrp?.qty ? Number(prevGrp.qty).toLocaleString() : "";

                let copiedCount = 0;
                let customCount = 0;
                if (gIdx > 0) {
                  rows.forEach((r) => {
                    const c = getCellValue(r, grp.id);
                    if (c.is_custom === false) copiedCount += 1;
                    else if (c.qty || c.rate || (c.total && parseFloat(c.total) !== 0)) customCount += 1;
                  });
                }

                return (
                  <th
                    key={grp.id}
                    colSpan={3}
                    className={clsx(
                      "px-2.5 py-1.5 text-center border-r-2 border-border",
                      gIdx % 2 === 0
                        ? "bg-rose-50/70 text-red-700 border-b border-rose-200"
                        : "bg-emerald-50/70 text-emerald-800 border-b border-emerald-200"
                    )}
                  >
                    {isEditingThisGrp ? (
                      <div className="inline-flex items-center gap-1 bg-white rounded border border-primary-500 px-1.5 py-0.5">
                        <input
                          type="number"
                          min="1"
                          step="any"
                          value={groupQtyTemp}
                          onChange={(e) => setGroupQtyTemp(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleSaveGroupQty(grp.id);
                            }
                            if (e.key === "Escape") setEditingGroupId(null);
                          }}
                          autoFocus
                          className="w-20 text-center font-mono text-xs text-ink focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveGroupQty(grp.id)}
                          className="text-primary-700 hover:bg-primary-50 rounded p-0.5 cursor-pointer"
                          title="Save Qty"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-0.5 group relative">
                        <div className="flex items-center justify-center gap-1.5 w-full relative">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                              if (readOnly) return;
                              setEditingGroupId(grp.id);
                              setGroupQtyTemp(grp.qty || "500");
                            }}
                            className={clsx(
                              "inline-flex items-center gap-1 font-extrabold text-[12px] tracking-tight normal-case",
                              readOnly ? "cursor-default" : "cursor-pointer hover:underline"
                            )}
                            title={readOnly ? `${displayQty} Qty.` : "Click to change batch quantity"}
                          >
                            <span>{displayQty} Qty.</span>
                            {!readOnly && (
                              <Edit2 className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                            )}
                          </button>
                          {!readOnly && gIdx > 0 && (
                            <button
                              type="button"
                              onClick={() => handleCopyFromPreviousGroup(gIdx)}
                              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white/90 px-1.5 py-0.5 text-[9.5px] font-bold normal-case text-amber-900 hover:bg-amber-50 hover:border-amber-400 transition cursor-pointer shadow-2xs"
                              title={`Copy all row values & margin from ${prevDisplayQty} Qty. (stays synced until edited)`}
                            >
                              <Copy className="h-2.5 w-2.5" />
                              <span>Copy {prevDisplayQty}</span>
                            </button>
                          )}
                          {!readOnly && groups.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteGroup(grp.id)}
                              className="absolute right-0 p-0.5 rounded text-neutral-400 hover:text-red-600 hover:bg-white/80 opacity-0 group-hover:opacity-100 transition cursor-pointer"
                              title={`Remove ${displayQty} Qty. group`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        {gIdx > 0 && (
                          <span
                            className={clsx(
                              "text-[9.5px] font-semibold normal-case tracking-normal leading-tight",
                              copiedCount > 0 ? "text-amber-800" : "text-ink-faint"
                            )}
                          >
                            {copiedCount > 0 && customCount === 0
                              ? `Copied from ${prevDisplayQty} Qty. (until edited)`
                              : copiedCount > 0 && customCount > 0
                              ? `Copied from ${prevDisplayQty} Qty. · ${customCount} edited`
                              : `Custom values (click Copy ${prevDisplayQty} to sync)`}
                          </span>
                        )}
                      </div>
                    )}
                  </th>
                );
              })}

              {!readOnly && (
                <th rowSpan={2} className="w-[42px] px-1.5 py-2 text-center align-bottom">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>

            {/* Tier 2 Sub-Headers: Qty. | Rate | Total Amount under each Quantity Group */}
            <tr className="border-b-2 border-border bg-surface-sunken/50 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">
              {groups.map((grp) => {
                const qKey = `g_${grp.id}_qty`;
                const rKey = `g_${grp.id}_rate`;
                const tKey = `g_${grp.id}_total`;
                return (
                  <Fragment key={grp.id}>
                    <FormResizableTh
                      colKey={qKey}
                      width={colGrid.getWidth(qKey, 88)}
                      isResizing={colGrid.resizingKey === qKey}
                      onResizeStart={colGrid.startResize}
                      onResetWidth={colGrid.resetWidth}
                      className="px-2 py-1.5 text-right border-r border-border"
                    >
                      {colQtyLabel}
                    </FormResizableTh>
                    <FormResizableTh
                      colKey={rKey}
                      width={colGrid.getWidth(rKey, 92)}
                      isResizing={colGrid.resizingKey === rKey}
                      onResizeStart={colGrid.startResize}
                      onResetWidth={colGrid.resetWidth}
                      className="px-2 py-1.5 text-right border-r border-border"
                    >
                      {colRateLabel}
                    </FormResizableTh>
                    <FormResizableTh
                      colKey={tKey}
                      width={colGrid.getWidth(tKey, 116)}
                      isResizing={colGrid.resizingKey === tKey}
                      onResizeStart={colGrid.startResize}
                      onResetWidth={colGrid.resetWidth}
                      className="px-2 py-1.5 text-right border-r-2 border-border"
                    >
                      {colTotalLabel}
                    </FormResizableTh>
                  </Fragment>
                );
              })}
            </tr>
          </thead>

          {/* Table Body */}
          <tbody className="divide-y divide-border">
            {rows.map((row, index) => {
              const isEven = index % 2 === 0;
              return (
                <tr
                  key={row.id || index}
                  className={clsx(
                    "hover:bg-primary-50/20 transition-colors group",
                    isEven ? "bg-white" : "bg-surface-sunken/20"
                  )}
                >
                  {/* Sr. No. */}
                  <td className="p-2 border-r border-border text-center text-ink-muted font-medium">
                    {index + 1}
                  </td>

                  {/* Item / Process Name */}
                  <td className="p-1.5 border-r border-border">
                    <input
                      type="text"
                      value={row.item_name}
                      disabled={readOnly}
                      onChange={(e) => handleRowItemChange(index, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && index === rows.length - 1 && !readOnly) {
                          handleAddRow();
                        }
                      }}
                      placeholder="e.g. Paper, Print..."
                      className="w-full font-medium text-ink bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-border/80 focus:border-primary-500 rounded px-2 py-1 text-xs focus:outline-none transition shadow-none focus:ring-1 focus:ring-primary-100"
                    />
                  </td>

                  {/* Custom Columns */}
                  {customCols.map((c) => (
                    <td key={c.key} className="p-1.5 border-r border-border">
                      <input
                        type="text"
                        value={row.custom_fields?.[c.key] || ""}
                        disabled={readOnly}
                        onChange={(e) => handleCustomFieldChange(index, c.key, e.target.value)}
                        placeholder="—"
                        className="w-full text-center text-ink bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-border/80 focus:border-primary-500 rounded px-2 py-1 text-xs focus:outline-none transition"
                      />
                    </td>
                  ))}

                  {/* Quantity Group Triplets: Qty. | Rate | Total Amount */}
                  {groups.map((grp, gIdx) => {
                    const cell = getCellValue(row, grp.id);
                    const isAutoCopied =
                      gIdx > 0 &&
                      cell.is_custom === false &&
                      Boolean(cell.qty || cell.rate || (cell.total && parseFloat(cell.total) !== 0));
                    const prevDisplayQty =
                      gIdx > 0 && groups[gIdx - 1]?.qty
                        ? Number(groups[gIdx - 1].qty).toLocaleString()
                        : "";
                    const copyTitle = isAutoCopied
                      ? `Copied from ${prevDisplayQty} Qty. — change any value to customize`
                      : undefined;

                    return (
                      <Fragment key={grp.id}>
                        <td
                          className={clsx(
                            "p-1 border-r border-border",
                            isAutoCopied && "bg-amber-50/45"
                          )}
                        >
                          <input
                            type="number"
                            step="any"
                            value={cell.qty}
                            disabled={readOnly}
                            onChange={(e) =>
                              handleGroupCellChange(index, grp.id, "qty", e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && index === rows.length - 1 && !readOnly) {
                                handleAddRow();
                              }
                            }}
                            placeholder="0"
                            title={copyTitle}
                            className={clsx(
                              "w-full text-right font-mono bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-border/80 focus:border-primary-500 rounded px-1.5 py-1 text-xs focus:outline-none transition",
                              isAutoCopied ? "italic text-amber-900/90" : "text-ink"
                            )}
                          />
                        </td>
                        <td
                          className={clsx(
                            "p-1 border-r border-border",
                            isAutoCopied && "bg-amber-50/45"
                          )}
                        >
                          <input
                            type="number"
                            step="any"
                            value={cell.rate}
                            disabled={readOnly}
                            onChange={(e) =>
                              handleGroupCellChange(index, grp.id, "rate", e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && index === rows.length - 1 && !readOnly) {
                                handleAddRow();
                              }
                            }}
                            placeholder="0.00"
                            title={copyTitle}
                            className={clsx(
                              "w-full text-right font-mono bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-border/80 focus:border-primary-500 rounded px-1.5 py-1 text-xs focus:outline-none transition",
                              isAutoCopied ? "italic text-amber-900/90" : "text-ink"
                            )}
                          />
                        </td>
                        <td
                          className={clsx(
                            "p-1 border-r-2 border-border",
                            isAutoCopied ? "bg-amber-50/60" : "bg-surface-sunken/20"
                          )}
                        >
                          <input
                            type="number"
                            step="any"
                            value={cell.total ?? ""}
                            disabled={readOnly}
                            onChange={(e) =>
                              handleGroupCellChange(index, grp.id, "total", e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && index === rows.length - 1 && !readOnly) {
                                handleAddRow();
                              }
                            }}
                            placeholder="0.00"
                            className={clsx(
                              "w-full text-right font-mono font-bold bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-border/80 focus:border-primary-500 rounded px-1.5 py-1 text-xs focus:outline-none transition",
                              isAutoCopied ? "italic text-amber-900/90" : "text-ink"
                            )}
                            title={
                              copyTitle ||
                              "Total process amount (updates Rate if Qty > 0, or kept as lump sum)"
                            }
                          />
                        </td>
                      </Fragment>
                    );
                  })}

                  {/* Delete Row */}
                  {!readOnly && (
                    <td className="p-1 text-center">
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(index)}
                        className="p-1 rounded text-ink-faint hover:text-red-600 hover:bg-red-50 transition opacity-0 group-hover:opacity-100 cursor-pointer"
                        title="Delete row"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>

          {/* Excel-Style 5-Row Footer per Quantity Group */}
          <tfoot className="text-xs">
            {/* Row 1: Total Amount (Base Cost) */}
            <tr className="border-t-2 border-border bg-surface-sunken/70">
              <td
                colSpan={2 + customCols.length}
                className="px-3 py-2 text-right font-extrabold uppercase tracking-wide text-ink border-r border-border"
              >
                Total
              </td>
              {groups.map((grp) => {
                const baseTot = parseFloat(grp.total_cost || "0") || 0;
                return (
                  <Fragment key={grp.id}>
                    <td
                      colSpan={2}
                      className="px-2.5 py-2 text-right font-bold text-ink-muted border-r border-border"
                    >
                      Total Amount
                    </td>
                    <td className="px-2.5 py-2 text-right font-extrabold font-mono text-red-700 border-r-2 border-border tnum">
                      {formatCurrency(baseTot, currencyCode, 2)}
                    </td>
                  </Fragment>
                );
              })}
              {!readOnly && <td className="px-1.5 py-2" />}
            </tr>

            {/* Row 2: Per Pic. Rate (Base Cost / pc) */}
            <tr className="border-t border-border bg-white">
              <td
                colSpan={2 + customCols.length}
                className="px-3 py-1.5 border-r border-border"
              />
              {groups.map((grp) => {
                const costPerPc = parseFloat(grp.cost_per_unit || "0") || 0;
                return (
                  <Fragment key={grp.id}>
                    <td
                      colSpan={2}
                      className="px-2.5 py-1.5 text-right font-semibold text-ink-muted border-r border-border"
                    >
                      Per Pic. Rate
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-bold font-mono text-ink border-r-2 border-border tnum">
                      {formatCurrency(costPerPc, currencyCode, 2)}
                    </td>
                  </Fragment>
                );
              })}
              {!readOnly && <td className="px-1.5 py-1.5" />}
            </tr>

            {/* Row 3: Margin % (Editable per Quantity Group, two-way synced with Margin Rs.) */}
            <tr className="border-t border-border bg-surface-sunken/30">
              <td
                colSpan={2 + customCols.length}
                className="px-3 py-1.5 border-r border-border"
              />
              {groups.map((grp) => (
                <Fragment key={grp.id}>
                  <td
                    colSpan={2}
                    className="px-2.5 py-1.5 text-right font-semibold text-ink border-r border-border"
                  >
                    Margin %
                  </td>
                  <td className="p-1 border-r-2 border-border">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      disabled={readOnly}
                      value={grp.margin_percent ?? "0"}
                      onChange={(e) =>
                        handleGroupMarginChange(grp.id, "percent", e.target.value)
                      }
                      placeholder="0"
                      className="w-full text-right font-mono text-xs font-semibold text-ink bg-white border border-border rounded px-2 py-1 focus:border-primary-500 focus:outline-none"
                    />
                  </td>
                </Fragment>
              ))}
              {!readOnly && <td className="px-1.5 py-1.5" />}
            </tr>

            {/* Row 4: Margin Rs. (Editable per Quantity Group, two-way synced with Margin %) */}
            <tr className="border-t border-border bg-white">
              <td
                colSpan={2 + customCols.length}
                className="px-3 py-1.5 border-r border-border"
              />
              {groups.map((grp) => (
                <Fragment key={grp.id}>
                  <td
                    colSpan={2}
                    className="px-2.5 py-1.5 text-right font-semibold text-ink border-r border-border"
                  >
                    Margin Rs.
                  </td>
                  <td className="p-1 border-r-2 border-border">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      disabled={readOnly}
                      value={grp.margin_amount ?? "0.00"}
                      onChange={(e) =>
                        handleGroupMarginChange(grp.id, "amount", e.target.value)
                      }
                      placeholder="0.00"
                      className="w-full text-right font-mono text-xs font-semibold text-ink bg-white border border-border rounded px-2 py-1 focus:border-primary-500 focus:outline-none"
                    />
                  </td>
                </Fragment>
              ))}
              {!readOnly && <td className="px-1.5 py-1.5" />}
            </tr>

            {/* Row 5: Total (Final Client Total + Client Per Pc Rate) */}
            <tr className="border-t-2 border-border bg-primary-50/40">
              <td
                colSpan={2 + customCols.length}
                className="px-3 py-2 border-r border-border"
              />
              {groups.map((grp) => {
                const clientTotal = parseFloat(grp.client_subtotal || grp.total_cost || "0") || 0;
                const clientRate = parseFloat(grp.client_rate || grp.cost_per_unit || "0") || 0;
                return (
                  <Fragment key={grp.id}>
                    <td
                      colSpan={2}
                      className="px-2.5 py-2 text-right border-r border-border"
                    >
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        <span className="text-[10.5px] font-mono font-bold text-emerald-700 tnum">
                          ({formatCurrency(clientRate, currencyCode, 2)}/pc)
                        </span>
                        <span className="font-extrabold uppercase tracking-wide text-primary-700">
                          Total :
                        </span>
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-right font-black font-mono text-primary-700 text-[13px] border-r-2 border-border tnum">
                      {formatCurrency(clientTotal, currencyCode, 2)}
                    </td>
                  </Fragment>
                );
              })}
              {!readOnly && <td className="px-1.5 py-2" />}
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Costing Production Specs & Internal Notes */}
      <div className="rounded-xl border border-border bg-surface-sunken/40 p-4 shadow-2xs flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary-600" />
          <label className="text-xs font-bold text-ink uppercase tracking-wide">
            Production Specs &amp; Internal Notes
          </label>
        </div>
        <textarea
          rows={2}
          disabled={readOnly}
          value={data.costing_notes || ""}
          onChange={(e) => updateDataAndRecalculate({ costing_notes: e.target.value })}
          placeholder="e.g. Paper 300 GSM Art Card, 4-color offset printing, plate size 20x30, matte thermal lamination front only, punch die ready with vendor..."
          className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink placeholder:italic placeholder:text-ink-faint focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-100 transition shadow-2xs resize-y"
        />
      </div>
    </div>
  );
}
