"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import {
  Ban,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Loader2,
  Mail,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { apiFetch, ApiError, getApiBaseUrl, Paginated } from "@/lib/api";
import {
  ExcelPreviewResponse,
  LeadImportSummary,
  MarketingLeadItem,
  MarketingTemplate,
} from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

const MAPPING_FIELDS: { key: string; label: string; required?: boolean }[] = [
  { key: "email", label: "Email Address *", required: true },
  { key: "name", label: "Contact Name" },
  { key: "company_name", label: "Company / Brand" },
  { key: "phone", label: "Phone / WhatsApp" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "tags", label: "Tags / Category" },
  { key: "notes", label: "Notes" },
];

interface LeadsBookTabProps {
  orgName: string;
  hasTemplates: boolean;
  smtpConfigured: boolean;
  templates: MarketingTemplate[];
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canSubmit: boolean;
  onRefreshWorkspace: () => Promise<void> | void;
  onSendSelectedLeads: (leads: MarketingLeadItem[]) => void;
  onSendAllOrFiltered: (opts: {
    scope: "all" | "filtered";
    listName: string;
    sendStatus: string;
    search: string;
    estimatedCount: number;
  }) => void;
  onRequestUploadTemplate: () => void;
}

export function LeadsBookTab({
  orgName,
  hasTemplates,
  smtpConfigured,
  templates,
  canAdd,
  canEdit,
  canDelete,
  canSubmit,
  onRefreshWorkspace,
  onSendSelectedLeads,
  onSendAllOrFiltered,
  onRequestUploadTemplate,
}: LeadsBookTabProps) {
  const toast = useToast();

  const [leads, setLeads] = useState<MarketingLeadItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [listBuckets, setListBuckets] = useState<{ list_name: string; count: number }[]>([]);
  const [totalOrgLeads, setTotalOrgLeads] = useState(0);

  // Filters
  const [listFilter, setListFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [engagementFilter, setEngagementFilter] = useState("");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Excel Importer modal
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [previewingExcel, setPreviewingExcel] = useState(false);
  const [excelPreview, setExcelPreview] = useState<ExcelPreviewResponse | null>(null);
  const [importSheet, setImportSheet] = useState("");
  const [importListName, setImportListName] = useState("");
  const [importHasHeader, setImportHasHeader] = useState(true);
  const [importMapping, setImportMapping] = useState<Record<string, number | null>>({});
  const [importUpdateExisting, setImportUpdateExisting] = useState(true);
  const [importing, setImporting] = useState(false);
  const [lastImportSummary, setLastImportSummary] = useState<LeadImportSummary | null>(null);

  // Add / Edit Single Lead modal
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<MarketingLeadItem | null>(null);
  const [leadForm, setLeadForm] = useState({
    email: "",
    name: "",
    company_name: "",
    phone: "",
    city: "",
    country: "",
    list_name: "Manual Entry",
    tags: "",
    notes: "",
  });
  const [savingLead, setSavingLead] = useState(false);

  // 1-Click Individual Send modal
  const [directLead, setDirectLead] = useState<MarketingLeadItem | null>(null);
  const [directTemplateId, setDirectTemplateId] = useState<number | null>(null);
  const [directSubject, setDirectSubject] = useState("");
  const [directDisableCc, setDirectDisableCc] = useState(true);
  const [directAttachment, setDirectAttachment] = useState<File | null>(null);
  const [sendingDirect, setSendingDirect] = useState(false);

  const loadLists = useCallback(async () => {
    try {
      const res = await apiFetch<{ total: number; lists: { list_name: string; count: number }[] }>(
        "/api/marketing/leads/lists/"
      );
      setTotalOrgLeads(res.total || 0);
      setListBuckets(res.lists || []);
    } catch {}
  }, []);

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("page_size", "50");
      if (listFilter) params.set("list_name", listFilter);
      if (statusFilter) params.set("send_status", statusFilter);
      if (engagementFilter) params.set("engagement", engagementFilter);
      if (search.trim()) params.set("search", search.trim());

      const res = await apiFetch<Paginated<MarketingLeadItem>>(
        `/api/marketing/leads/?${params.toString()}`
      );
      setLeads(res.results || []);
      setTotalCount(res.count || 0);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load leads.");
    } finally {
      setLoading(false);
    }
  }, [page, listFilter, statusFilter, engagementFilter, search, toast]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  useEffect(() => {
    loadLists();
  }, [loadLists]);

  const selectedOnPage = useMemo(
    () => leads.filter((l) => selectedIds.includes(l.id)),
    [leads, selectedIds]
  );

  const allOnPageSelected = leads.length > 0 && selectedOnPage.length === leads.length;

  async function runExcelPreview(file: File, requestedSheet?: string) {
    setPreviewingExcel(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (requestedSheet) fd.append("sheet_name", requestedSheet);
      const res = await apiFetch<ExcelPreviewResponse>("/api/marketing/leads/preview-excel/", {
        method: "POST",
        body: fd,
      });
      setExcelPreview(res);
      setImportSheet(res.sheet_name);
      setImportHasHeader(res.has_header);
      setImportMapping(res.mapping || {});
      if (!requestedSheet) {
        setImportListName(file.name.replace(/\.(xlsx|xlsm|xls|csv|txt)$/i, "") || "Imported Leads");
      }
      setImportModalOpen(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not read Excel/CSV file.");
    } finally {
      setPreviewingExcel(false);
    }
  }

  async function handleConfirmExcelImport(e: React.FormEvent) {
    e.preventDefault();
    if (!importFile) return;
    if (importMapping.email === null || importMapping.email === undefined) {
      toast.error("Please select which column contains Email addresses.");
      return;
    }

    setImporting(true);
    try {
      const fd = new FormData();
      fd.append("file", importFile);
      if (importSheet) fd.append("sheet_name", importSheet);
      fd.append("list_name", importListName.trim() || "Imported Leads");
      fd.append("has_header", String(importHasHeader));
      fd.append("update_existing", String(importUpdateExisting));
      fd.append("mapping", JSON.stringify(importMapping));

      const summary = await apiFetch<LeadImportSummary>("/api/marketing/leads/import-excel/", {
        method: "POST",
        body: fd,
      });
      setLastImportSummary(summary);
      setImportModalOpen(false);
      setImportFile(null);
      setPage(1);
      await Promise.all([loadLeads(), loadLists(), onRefreshWorkspace()]);
      toast.success(
        `Imported ${summary.created_count} new & updated ${summary.updated_count} leads into "${summary.list_name}".`
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Excel import failed.");
    } finally {
      setImporting(false);
    }
  }

  function openLeadForm(lead?: MarketingLeadItem) {
    if (lead) {
      setEditingLead(lead);
      setLeadForm({
        email: lead.email,
        name: lead.name,
        company_name: lead.company_name,
        phone: lead.phone,
        city: lead.city,
        country: lead.country,
        list_name: lead.list_name || "Manual Entry",
        tags: lead.tags,
        notes: lead.notes,
      });
    } else {
      setEditingLead(null);
      setLeadForm({
        email: "",
        name: "",
        company_name: "",
        phone: "",
        city: "",
        country: "",
        list_name: listFilter || "Manual Entry",
        tags: "",
        notes: "",
      });
    }
    setLeadModalOpen(true);
  }

  async function handleSaveSingleLead(e: React.FormEvent) {
    e.preventDefault();
    setSavingLead(true);
    try {
      if (editingLead) {
        await apiFetch(`/api/marketing/leads/${editingLead.id}/`, {
          method: "PATCH",
          body: JSON.stringify(leadForm),
        });
        toast.success("Lead updated.");
      } else {
        await apiFetch("/api/marketing/leads/", {
          method: "POST",
          body: JSON.stringify(leadForm),
        });
        toast.success("Lead added to Contacts Book.");
      }
      setLeadModalOpen(false);
      await Promise.all([loadLeads(), loadLists(), onRefreshWorkspace()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save lead.");
    } finally {
      setSavingLead(false);
    }
  }

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    if (!window.confirm(`Delete ${selectedIds.length} selected lead(s) from ${orgName}?`)) return;
    try {
      await apiFetch("/api/marketing/leads/bulk-delete/", {
        method: "POST",
        body: JSON.stringify({ ids: selectedIds }),
      });
      toast.success(`Deleted ${selectedIds.length} lead(s).`);
      setSelectedIds([]);
      await Promise.all([loadLeads(), loadLists(), onRefreshWorkspace()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete selected leads.");
    }
  }

  async function handleSuppressLead(lead: MarketingLeadItem) {
    if (!window.confirm(`Add ${lead.email} to Opt-Out / Suppression list?`)) return;
    try {
      await apiFetch(`/api/marketing/leads/${lead.id}/suppress/`, { method: "POST" });
      toast.success(`${lead.email} added to Opt-Out list.`);
      await onRefreshWorkspace();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not opt out email.");
    }
  }

  function openDirectSend(lead: MarketingLeadItem) {
    if (!hasTemplates) {
      toast.error(`Please upload an HTML template for ${orgName} first.`);
      onRequestUploadTemplate();
      return;
    }
    const def = templates.find((t) => t.is_default) || templates[0] || null;
    setDirectLead(lead);
    setDirectTemplateId(def?.id || null);
    setDirectSubject(def?.default_subject || `${orgName} Update`);
    setDirectDisableCc(true);
    setDirectAttachment(null);
  }

  async function handleConfirmDirectSend(e: React.FormEvent) {
    e.preventDefault();
    if (!directLead || !directTemplateId) return;
    setSendingDirect(true);
    try {
      const fd = new FormData();
      fd.append("template", String(directTemplateId));
      fd.append("subject", directSubject.trim());
      fd.append("disable_cc", String(directDisableCc));
      if (directAttachment) fd.append("attachment", directAttachment);

      const res = await apiFetch<{ ok: boolean; detail: string; lead: MarketingLeadItem }>(
        `/api/marketing/leads/${directLead.id}/send-individual/`,
        { method: "POST", body: fd }
      );
      toast.success(res.detail || `Email sent to ${directLead.email}`);
      setLeads((prev) => prev.map((x) => (x.id === res.lead.id ? res.lead : x)));
      setDirectLead(null);
      await onRefreshWorkspace();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to send individual email.");
    } finally {
      setSendingDirect(false);
    }
  }

  const exportParams = new URLSearchParams();
  if (listFilter) exportParams.set("list_name", listFilter);
  if (statusFilter) exportParams.set("send_status", statusFilter);
  if (search.trim()) exportParams.set("search", search.trim());

  const totalPages = Math.max(1, Math.ceil(totalCount / 50));

  return (
    <div className="flex flex-col gap-4">
      {/* Top Toolbar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3 border border-border">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xlsm,.csv,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) {
                setImportFile(f);
                runExcelPreview(f);
              }
            }}
          />
          {canAdd && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={previewingExcel}
              onClick={() => excelInputRef.current?.click()}
            >
              <FileSpreadsheet className="h-4 w-4" /> Upload Excel / CSV Leads
            </Button>
          )}
          {canAdd && (
            <Button type="button" variant="secondary" size="sm" onClick={() => openLeadForm()}>
              <Plus className="h-3.5 w-3.5" /> Add Single Contact
            </Button>
          )}
          <a
            href={`${getApiBaseUrl()}/api/marketing/leads/sample-excel/`}
            target="_blank"
            rel="noreferrer"
          >
            <Button type="button" variant="secondary" size="sm">
              <Download className="h-3.5 w-3.5" /> Sample .xlsx
            </Button>
          </a>
          {totalOrgLeads > 0 && (
            <a
              href={`${getApiBaseUrl()}/api/marketing/leads/export-excel/?${exportParams.toString()}`}
              target="_blank"
              rel="noreferrer"
            >
              <Button type="button" variant="secondary" size="sm">
                <Download className="h-3.5 w-3.5" /> Export Excel
              </Button>
            </a>
          )}
        </div>

        {/* Direct Bulk / All Send CTAs */}
        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.length > 0 && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                if (!hasTemplates) {
                  onRequestUploadTemplate();
                  return;
                }
                onSendSelectedLeads(selectedOnPage);
              }}
            >
              <Send className="h-3.5 w-3.5" /> Send Bulk to Selected ({selectedIds.length})
            </Button>
          )}
          {totalCount > 0 && canSubmit && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (!hasTemplates) {
                  onRequestUploadTemplate();
                  return;
                }
                const isFiltered = Boolean(listFilter || statusFilter || search.trim());
                onSendAllOrFiltered({
                  scope: isFiltered ? "filtered" : "all",
                  listName: listFilter,
                  sendStatus: statusFilter,
                  search: search.trim(),
                  estimatedCount: totalCount,
                });
              }}
            >
              <Users className="h-3.5 w-3.5" />
              {listFilter || statusFilter || search.trim()
                ? `Send to Filtered (${totalCount})`
                : `Send to All Leads (${totalOrgLeads})`}
            </Button>
          )}
        </div>
      </Card>

      {lastImportSummary && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span>
            <strong>Excel Import Summary ({lastImportSummary.list_name}):</strong>{" "}
            {lastImportSummary.created_count} added · {lastImportSummary.updated_count} updated ·{" "}
            {lastImportSummary.skipped_existing_count} unchanged · {lastImportSummary.suppressed_count}{" "}
            opted-out skipped · {lastImportSummary.invalid_count} invalid ignored.
          </span>
          <button type="button" onClick={() => setLastImportSummary(null)} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Segment Pills + Search + Status Filter */}
      <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3 border border-border">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setListFilter("");
              setPage(1);
              setSelectedIds([]);
            }}
            className={clsx(
              "rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer transition-colors",
              listFilter === ""
                ? "bg-primary-500 border-primary-500 text-white"
                : "bg-white border-border text-ink hover:bg-surface-hover"
            )}
          >
            All Lists ({totalOrgLeads})
          </button>
          {listBuckets.map((b) => (
            <button
              key={b.list_name}
              type="button"
              onClick={() => {
                setListFilter(b.list_name);
                setPage(1);
                setSelectedIds([]);
              }}
              className={clsx(
                "rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer transition-colors",
                listFilter === b.list_name
                  ? "bg-primary-500 border-primary-500 text-white"
                  : "bg-white border-border text-ink hover:bg-surface-hover"
              )}
            >
              {b.list_name || "Uncategorized"} ({b.count})
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, company, email, phone..."
              className="h-8 w-56 rounded-lg border border-border bg-white pl-8 pr-3 text-xs text-ink"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
              setSelectedIds([]);
            }}
            className="h-8 rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-ink"
          >
            <option value="">All Statuses</option>
            <option value="never_sent">Never Sent</option>
            <option value="sent">Previously Sent</option>
            <option value="failed">Failed Last Time</option>
          </select>
          <select
            value={engagementFilter}
            onChange={(e) => {
              setEngagementFilter(e.target.value);
              setPage(1);
              setSelectedIds([]);
            }}
            className="h-8 rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-ink"
          >
            <option value="">All Engagement</option>
            <option value="hot">Hot (Clicked)</option>
            <option value="warm">Warm (Opened)</option>
            <option value="cold">Cold (No Activity)</option>
          </select>
          {canDelete && selectedIds.length > 0 && (
            <Button type="button" variant="secondary" size="sm" onClick={handleBulkDelete}>
              <Trash2 className="h-3.5 w-3.5 text-rose-600" /> Delete ({selectedIds.length})
            </Button>
          )}
        </div>
      </Card>

      {/* Leads Data Table */}
      <Card className="overflow-hidden border border-border">
        {loading ? (
          <div className="p-12 text-center text-xs text-ink-muted">
            <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-primary-500" />
            Loading Excel leads...
          </div>
        ) : leads.length === 0 ? (
          <div className="p-12 text-center">
            <FileSpreadsheet className="mx-auto mb-2 h-8 w-8 text-ink-faint opacity-50" />
            <p className="text-sm font-bold text-ink">No lead contacts found for {orgName}</p>
            <p className="mt-1 text-xs text-ink-muted">
              Upload an Excel (<code className="font-mono">.xlsx</code>) or CSV file to store leads and send individually, in bulk, or to everyone.
            </p>
            {canAdd && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="mt-4"
                onClick={() => excelInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" /> Import Excel / CSV Sheet
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-sunken/50 border-b border-border text-[11px] font-bold uppercase text-ink-faint">
                  <tr>
                    <th className="px-3 py-2.5 w-9">
                      <input
                        type="checkbox"
                        checked={allOnPageSelected}
                        onChange={() =>
                          setSelectedIds(allOnPageSelected ? [] : leads.map((l) => l.id))
                        }
                        className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                      />
                    </th>
                    <th className="px-3 py-2.5">Contact &amp; Email</th>
                    <th className="px-3 py-2.5">Company / Location</th>
                    <th className="px-3 py-2.5">Phone</th>
                    <th className="px-3 py-2.5">List / Tags</th>
                    <th className="px-3 py-2.5">Engagement</th>
                    <th className="px-3 py-2.5">Send History</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {leads.map((lead) => {
                    const checked = selectedIds.includes(lead.id);
                    return (
                      <tr key={lead.id} className={clsx("hover:bg-surface-hover/50", checked && "bg-primary-50/30")}>
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedIds((prev) =>
                                checked ? prev.filter((id) => id !== lead.id) : [...prev, lead.id]
                              )
                            }
                            className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-bold text-ink">{lead.name || "—"}</p>
                          <p className="font-mono text-[11px] text-primary-600">{lead.email}</p>
                        </td>
                        <td className="px-3 py-2.5 text-ink-muted">
                          <p className="font-semibold text-ink">{lead.company_name || "—"}</p>
                          {(lead.city || lead.country) && (
                            <p className="text-[11px]">
                              {[lead.city, lead.country].filter(Boolean).join(", ")}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-ink-muted">
                          {lead.phone || "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="inline-block rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700">
                            {lead.list_name || "Imported"}
                          </span>
                          {lead.tags && (
                            <p className="mt-0.5 text-[10.5px] text-ink-faint">{lead.tags}</p>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {(() => {
                            const score = lead.engagement_score || ((lead.total_clicks || 0) > 0 ? "hot" : (lead.total_opens || 0) > 0 ? "warm" : "cold");
                            const badge =
                              score === "hot"
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : score === "warm"
                                  ? "bg-amber-50 text-amber-800 border-amber-200"
                                  : "bg-slate-100 text-slate-600 border-slate-200";
                            return (
                              <div>
                                <span className={clsx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold uppercase", badge)}>
                                  {score === "hot" ? "Hot" : score === "warm" ? "Warm" : "Cold"}
                                </span>
                                <p className="mt-0.5 text-[10.5px] text-ink-faint">
                                  {lead.total_opens || 0} opens · {lead.total_clicks || 0} clicks
                                </p>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-2.5">
                          {lead.emails_sent_count > 0 ? (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" /> Sent {lead.emails_sent_count}x
                              </span>
                              {lead.last_sent_at && (
                                <p className="mt-0.5 text-[10.5px] text-ink-faint">
                                  {new Date(lead.last_sent_at).toLocaleDateString("en-IN", {
                                    day: "numeric",
                                    month: "short",
                                  })}
                                </p>
                              )}
                            </div>
                          ) : lead.last_send_status === "failed" ? (
                            <span
                              className="inline-block rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10.5px] font-bold text-rose-700"
                              title={lead.last_send_error}
                            >
                              Failed
                            </span>
                          ) : (
                            <span className="text-[11px] text-ink-faint">Never sent</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canSubmit && (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={!smtpConfigured}
                                title={!smtpConfigured ? "Configure SMTP in Settings first" : "Send email to this lead"}
                                onClick={() => openDirectSend(lead)}
                              >
                                <Mail className="h-3 w-3" /> Send Mail
                              </Button>
                            )}
                            {canEdit && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Edit lead"
                                onClick={() => openLeadForm(lead)}
                              >
                                <Edit3 className="h-3 w-3" />
                              </Button>
                            )}
                            {canEdit && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Opt-out / Suppress email"
                                onClick={() => handleSuppressLead(lead)}
                              >
                                <Ban className="h-3 w-3 text-amber-600" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs text-ink-muted">
                <span>
                  Page {page} of {totalPages} ({totalCount} matching contacts)
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      {/* MODAL 1: 2-STEP EXCEL / CSV COLUMN MAPPER & IMPORTER */}
      {importModalOpen && excelPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <Card className="w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div>
                <h3 className="text-sm font-extrabold text-ink">
                  Import Leads from Excel / CSV — {excelPreview.filename}
                </h3>
                <p className="text-xs text-ink-muted">
                  Detected <strong>{excelPreview.total_rows}</strong> data row(s). Map your spreadsheet columns below.
                </p>
              </div>
              <button type="button" onClick={() => setImportModalOpen(false)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmExcelImport} className="flex-1 overflow-y-auto p-5 flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">
                    List / Folder Name
                  </label>
                  <input
                    type="text"
                    value={importListName}
                    onChange={(e) => setImportListName(e.target.value)}
                    placeholder="e.g. Exhibition Leads 2026"
                    className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-ink"
                  />
                </div>
                {excelPreview.sheets.length > 1 && (
                  <div>
                    <label className="block text-xs font-semibold text-ink-muted mb-1">
                      Excel Worksheet
                    </label>
                    <select
                      value={importSheet}
                      onChange={(e) => {
                        setImportSheet(e.target.value);
                        if (importFile) runExcelPreview(importFile, e.target.value);
                      }}
                      className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                    >
                      {excelPreview.sheets.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="flex flex-col justify-end gap-1.5">
                  <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={importHasHeader}
                      onChange={(e) => setImportHasHeader(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                    />
                    First row is column headers
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={importUpdateExisting}
                      onChange={(e) => setImportUpdateExisting(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                    />
                    Update details if email already exists
                  </label>
                </div>
              </div>

              {/* Column Mapper Grid */}
              <div>
                <p className="text-xs font-extrabold text-ink mb-2">Column Mapping</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {MAPPING_FIELDS.map((mf) => (
                    <div key={mf.key}>
                      <label className="block text-[11px] font-semibold text-ink-muted mb-1">
                        {mf.label}
                      </label>
                      <select
                        value={importMapping[mf.key] ?? ""}
                        onChange={(e) =>
                          setImportMapping((prev) => ({
                            ...prev,
                            [mf.key]: e.target.value === "" ? null : Number(e.target.value),
                          }))
                        }
                        className="h-8 w-full rounded-lg border border-border bg-white px-2 text-xs text-ink"
                      >
                        <option value="">— Skip —</option>
                        {excelPreview.headers.map((h, idx) => (
                          <option key={idx} value={idx}>
                            {h} (Col {idx + 1})
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sample Rows Preview */}
              {excelPreview.sample_rows.length > 0 && (
                <div>
                  <p className="text-xs font-extrabold text-ink mb-1.5">First Rows Preview</p>
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-surface-sunken/60 border-b border-border font-bold text-ink-faint">
                        <tr>
                          {excelPreview.headers.map((h, i) => (
                            <th key={i} className="px-2.5 py-1.5 whitespace-nowrap">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border bg-white">
                        {excelPreview.sample_rows.map((row, ri) => (
                          <tr key={ri}>
                            {excelPreview.headers.map((_, ci) => (
                              <td key={ci} className="px-2.5 py-1.5 text-ink whitespace-nowrap max-w-[180px] truncate">
                                {row[ci] || "—"}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <Button type="button" variant="secondary" size="sm" onClick={() => setImportModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={importing}>
                  <Upload className="h-3.5 w-3.5" /> Import Contacts
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* MODAL 2: ADD / EDIT SINGLE CONTACT */}
      {leadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-lg p-5 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-extrabold text-ink">
                {editingLead ? "Edit Lead Contact" : "Add Lead Contact"}
              </h3>
              <button type="button" onClick={() => setLeadModalOpen(false)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSingleLead} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-ink-muted mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={leadForm.email}
                  onChange={(e) => setLeadForm((s) => ({ ...s, email: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Contact Name</label>
                <input
                  type="text"
                  value={leadForm.name}
                  onChange={(e) => setLeadForm((s) => ({ ...s, name: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Company</label>
                <input
                  type="text"
                  value={leadForm.company_name}
                  onChange={(e) => setLeadForm((s) => ({ ...s, company_name: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Phone</label>
                <input
                  type="text"
                  value={leadForm.phone}
                  onChange={(e) => setLeadForm((s) => ({ ...s, phone: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">List Name</label>
                <input
                  type="text"
                  value={leadForm.list_name}
                  onChange={(e) => setLeadForm((s) => ({ ...s, list_name: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">City</label>
                <input
                  type="text"
                  value={leadForm.city}
                  onChange={(e) => setLeadForm((s) => ({ ...s, city: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Tags</label>
                <input
                  type="text"
                  value={leadForm.tags}
                  onChange={(e) => setLeadForm((s) => ({ ...s, tags: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2 border-t border-border">
                <Button type="button" variant="secondary" size="sm" onClick={() => setLeadModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={savingLead}>
                  Save Contact
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* MODAL 3: 1-CLICK INDIVIDUAL SEND (WITH TEMPLATE SELECTOR) */}
      {directLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <Card className="w-full max-w-lg p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-extrabold text-ink">
                  Send Individual Email
                </h3>
                <p className="text-xs text-ink-muted">
                  To: <strong className="text-ink">{directLead.name || directLead.company_name || directLead.email}</strong>{" "}
                  (<span className="font-mono">{directLead.email}</span>)
                </p>
              </div>
              <button type="button" onClick={() => setDirectLead(null)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmDirectSend} className="flex flex-col gap-3">
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">
                  Select Email Template *
                </label>
                <select
                  value={directTemplateId || ""}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setDirectTemplateId(id);
                    const t = templates.find((x) => x.id === id);
                    if (t?.default_subject) setDirectSubject(t.default_subject);
                  }}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-ink"
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.file_name}){t.is_default ? " — Default" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">
                  Email Subject *
                </label>
                <input
                  type="text"
                  required
                  value={directSubject}
                  onChange={(e) => setDirectSubject(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-ink"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">
                  Attachment (Optional PDF / Brochure)
                </label>
                <input
                  type="file"
                  onChange={(e) => setDirectAttachment(e.target.files?.[0] || null)}
                  className="w-full rounded-lg border border-border bg-surface-sunken/30 p-1.5 text-xs text-ink"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={directDisableCc}
                  onChange={(e) => setDirectDisableCc(e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-primary-500)]"
                />
                No CC (--no-cc)
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button type="button" variant="secondary" size="sm" onClick={() => setDirectLead(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={sendingDirect}>
                  <Send className="h-3.5 w-3.5" /> Send Now
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
