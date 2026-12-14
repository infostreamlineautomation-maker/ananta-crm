"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import {
  Ban,
  BarChart3,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderPlus,
  Layers,
  Loader2,
  Mail,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Upload,
  UserMinus,
  Users,
  X,
} from "lucide-react";
import { apiFetch, ApiError, getApiBaseUrl, Paginated } from "@/lib/api";
import {
  ExcelPreviewResponse,
  LeadActivityResponse,
  LeadImportSummary,
  MarketingLeadGroupItem,
  MarketingLeadItem,
  MarketingTemplate,
  RecentLeadImportBatch,
} from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Pagination";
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
  refreshSignal?: number;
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
  refreshSignal = 0,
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
  const [leadGroups, setLeadGroups] = useState<MarketingLeadGroupItem[]>([]);

  // Filters
  const [listFilter, setListFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [engagementFilter, setEngagementFilter] = useState("");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Saved Lead Groups modal (supports quick assign OR full searchable paginated lead picker)
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupAssignScope, setGroupAssignScope] = useState<"none" | "selected" | "filtered">("none");
  const [groupQuickLeadIds, setGroupQuickLeadIds] = useState<number[]>([]);
  const [groupQuickLeadLabel, setGroupQuickLeadLabel] = useState("");
  const [editingGroup, setEditingGroup] = useState<MarketingLeadGroupItem | null>(null);
  const [targetGroupId, setTargetGroupId] = useState<string>("new");
  const [groupFormName, setGroupFormName] = useState("");
  const [groupFormDesc, setGroupFormDesc] = useState("");
  const [groupFormColor, setGroupFormColor] = useState("#881337");
  const [savingGroup, setSavingGroup] = useState(false);
  // Paginated lead picker inside Create / Edit Group modal
  const [modalPickedLeadIds, setModalPickedLeadIds] = useState<number[]>([]);
  const [modalLeads, setModalLeads] = useState<MarketingLeadItem[]>([]);
  const [modalLeadsCount, setModalLeadsCount] = useState(0);
  const [modalLeadsPage, setModalLeadsPage] = useState(1);
  const [modalLeadsSearch, setModalLeadsSearch] = useState("");
  const [modalLeadsLoading, setModalLeadsLoading] = useState(false);

  // Per-lead 1-click activity timeline modal
  const [activityLead, setActivityLead] = useState<MarketingLeadItem | null>(null);
  const [activityData, setActivityData] = useState<LeadActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);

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
  const [importGroupIds, setImportGroupIds] = useState<number[]>([]);
  const [importQuickGroupName, setImportQuickGroupName] = useState("");
  const [creatingImportGroup, setCreatingImportGroup] = useState(false);
  const [importing, setImporting] = useState(false);
  const [lastImportSummary, setLastImportSummary] = useState<LeadImportSummary | null>(null);
  const [recentImports, setRecentImports] = useState<RecentLeadImportBatch[]>([]);
  const [revertingBatchId, setRevertingBatchId] = useState<number | null>(null);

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
  const [leadGroupIds, setLeadGroupIds] = useState<number[]>([]);
  const [leadQuickGroupName, setLeadQuickGroupName] = useState("");
  const [creatingLeadGroup, setCreatingLeadGroup] = useState(false);

  // 1-Click Individual Send modal
  const [directLead, setDirectLead] = useState<MarketingLeadItem | null>(null);
  const [directTemplateId, setDirectTemplateId] = useState<number | null>(null);
  const [directSubject, setDirectSubject] = useState("");
  const [directDisableCc, setDirectDisableCc] = useState(true);
  const [directAttachment, setDirectAttachment] = useState<File | null>(null);
  const [sendingDirect, setSendingDirect] = useState(false);

  const loadLists = useCallback(async () => {
    try {
      const [listsRes, grpRes, recRes] = await Promise.all([
        apiFetch<{ total: number; lists: { list_name: string; count: number }[] }>(
          "/api/marketing/leads/lists/"
        ),
        apiFetch<Paginated<MarketingLeadGroupItem> | MarketingLeadGroupItem[]>(
          "/api/marketing/lead-groups/?page_size=200"
        ),
        apiFetch<RecentLeadImportBatch[]>("/api/marketing/leads/recent-imports/").catch(() => []),
      ]);
      setTotalOrgLeads(listsRes.total || 0);
      setListBuckets(listsRes.lists || []);
      setLeadGroups(Array.isArray(grpRes) ? grpRes : grpRes.results || []);
      setRecentImports(Array.isArray(recRes) ? recRes : []);
    } catch {}
  }, []);

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("page_size", "50");
      if (listFilter) params.set("list_name", listFilter);
      if (groupFilter) params.set("lead_group", String(groupFilter));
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
  }, [page, listFilter, groupFilter, statusFilter, engagementFilter, search, toast]);

  const [groupsBarPage, setGroupsBarPage] = useState(1);
  const [activityDeliveriesPage, setActivityDeliveriesPage] = useState(1);
  const [activityEventsPage, setActivityEventsPage] = useState(1);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadLists();
      loadLeads();
    }
  }, [refreshSignal, loadLists, loadLeads]);

  useEffect(() => {
    setActivityDeliveriesPage(1);
    setActivityEventsPage(1);
  }, [activityLead?.id]);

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
        setImportGroupIds([]);
        setImportQuickGroupName("");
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
      if (importGroupIds.length > 0) {
        fd.append("group_ids", JSON.stringify(importGroupIds));
      }

      const summary = await apiFetch<LeadImportSummary>("/api/marketing/leads/import-excel/", {
        method: "POST",
        body: fd,
      });
      setLastImportSummary(summary);
      setImportModalOpen(false);
      setImportFile(null);
      setImportGroupIds([]);
      setImportQuickGroupName("");
      setPage(1);
      await Promise.all([loadLeads(), loadLists(), onRefreshWorkspace()]);
      toast.success(
        `Imported ${summary.created_count} new & updated ${summary.updated_count} leads into "${summary.list_name}"${
          summary.groups_added_count ? ` (${summary.groups_added_count} group${summary.groups_added_count > 1 ? "s" : ""})` : ""
        }.`
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Excel import failed.");
    } finally {
      setImporting(false);
    }
  }

  async function handleQuickCreateGroupForModal(
    rawName: string,
    setRawName: (v: string) => void,
    setSelected: React.Dispatch<React.SetStateAction<number[]>>,
    setBusy: (v: boolean) => void
  ) {
    const trimmed = rawName.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const created = await apiFetch<MarketingLeadGroupItem>("/api/marketing/lead-groups/", {
        method: "POST",
        body: JSON.stringify({ name: trimmed }),
      });
      setRawName("");
      setSelected((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      await Promise.all([loadLists(), onRefreshWorkspace()]);
      toast.success(`Group "${created.name}" created.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  }

  function renderOptionalGroupsPicker(opts: {
    title: string;
    subtitle: string;
    selectedIds: number[];
    setSelectedIds: React.Dispatch<React.SetStateAction<number[]>>;
    quickName: string;
    setQuickName: (v: string) => void;
    creating: boolean;
    setCreating: (v: boolean) => void;
    className?: string;
  }) {
    const {
      title,
      subtitle,
      selectedIds,
      setSelectedIds,
      quickName,
      setQuickName,
      creating,
      setCreating,
      className,
    } = opts;
    return (
      <div className={clsx("rounded-xl border border-border bg-surface-sunken/25 p-3 flex flex-col gap-2", className)}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-extrabold text-ink flex items-center gap-1.5">
              <FolderPlus className="h-3.5 w-3.5 text-primary-600" />
              {title}
            </p>
            <p className="text-[11px] text-ink-muted">{subtitle}</p>
          </div>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-[11px] font-semibold text-primary-600 hover:underline cursor-pointer shrink-0"
            >
              Clear ({selectedIds.length})
            </button>
          )}
        </div>

        <div className="rounded-lg border border-border bg-white max-h-36 overflow-y-auto divide-y divide-border/60">
          {leadGroups.length === 0 ? (
            <p className="px-3 py-2 text-xs text-ink-faint">
              No saved groups yet. You can create one below or skip this step.
            </p>
          ) : (
            leadGroups.map((g) => {
              const checked = selectedIds.includes(g.id);
              return (
                <label
                  key={g.id}
                  className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-surface-hover cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          checked ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                        )
                      }
                      className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                    />
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: g.color || "#881337" }}
                    />
                    <span className="font-semibold text-ink truncate">{g.name}</span>
                  </div>
                  <span className="text-[11px] text-ink-faint shrink-0">
                    {g.leads_count} lead{g.leads_count === 1 ? "" : "s"}
                  </span>
                </label>
              );
            })
          )}
        </div>

        {canManageGroups && (
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={quickName}
              onChange={(e) => setQuickName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleQuickCreateGroupForModal(quickName, setQuickName, setSelectedIds, setCreating);
                }
              }}
              placeholder="Optional: create a new group and select it..."
              className="h-8 flex-1 rounded-lg border border-border bg-white px-2.5 text-xs text-ink"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={creating}
              disabled={!quickName.trim()}
              onClick={() => handleQuickCreateGroupForModal(quickName, setQuickName, setSelectedIds, setCreating)}
            >
              <Plus className="h-3 w-3" /> New Group
            </Button>
          </div>
        )}
      </div>
    );
  }

  async function handleRevertImport(batchId: number, fileName?: string, listName?: string) {
    if (
      !window.confirm(
        `Revert Excel upload${fileName ? ` "${fileName}"` : ""}${
          listName ? ` (list: "${listName}")` : ""
        }? Newly added leads from this upload will be removed, updated leads restored, and group links undone.`
      )
    ) {
      return;
    }
    setRevertingBatchId(batchId);
    try {
      const res = await apiFetch<{
        ok: boolean;
        file_name: string;
        list_name: string;
        deleted_count: number;
        restored_count: number;
        unlinked_groups_count: number;
      }>("/api/marketing/leads/revert-import/", {
        method: "POST",
        body: JSON.stringify({ batch_id: batchId }),
      });
      if (lastImportSummary?.import_batch_id === batchId) {
        setLastImportSummary(null);
      }
      setSelectedIds([]);
      await Promise.all([loadLeads(), loadLists(), onRefreshWorkspace()]);
      toast.success(
        `Reverted "${res.file_name}": removed ${res.deleted_count} added contact(s) and restored ${res.restored_count} updated.`
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not revert Excel upload.");
    } finally {
      setRevertingBatchId(null);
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
      setLeadGroupIds((lead.groups || []).map((g) => g.id));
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
      setLeadGroupIds([]);
    }
    setLeadQuickGroupName("");
    setLeadModalOpen(true);
  }

  async function handleSaveSingleLead(e: React.FormEvent) {
    e.preventDefault();
    setSavingLead(true);
    try {
      const payload = { ...leadForm, group_ids: leadGroupIds };
      if (editingLead) {
        await apiFetch(`/api/marketing/leads/${editingLead.id}/`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        toast.success("Lead updated.");
      } else {
        await apiFetch("/api/marketing/leads/", {
          method: "POST",
          body: JSON.stringify(payload),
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
  if (groupFilter) exportParams.set("lead_group", String(groupFilter));
  if (statusFilter) exportParams.set("send_status", statusFilter);
  if (engagementFilter) exportParams.set("engagement", engagementFilter);
  if (search.trim()) exportParams.set("search", search.trim());

  async function openLeadActivity(lead: MarketingLeadItem) {
    setActivityLead(lead);
    setActivityData(null);
    setActivityLoading(true);
    try {
      const res = await apiFetch<LeadActivityResponse>(`/api/marketing/leads/${lead.id}/activity/`);
      setActivityData(res);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load lead activity.");
    } finally {
      setActivityLoading(false);
    }
  }

  const canManageGroups = canAdd || canEdit;

  const loadModalLeads = useCallback(async () => {
    if (!groupModalOpen) return;
    setModalLeadsLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(modalLeadsPage),
        page_size: "15",
      });
      if (modalLeadsSearch.trim()) qs.set("search", modalLeadsSearch.trim());
      const res = await apiFetch<Paginated<MarketingLeadItem>>(`/api/marketing/leads/?${qs.toString()}`);
      setModalLeads(res.results || []);
      setModalLeadsCount(res.count ?? (res.results || []).length);
    } catch {
      setModalLeads([]);
      setModalLeadsCount(0);
    } finally {
      setModalLeadsLoading(false);
    }
  }, [groupModalOpen, modalLeadsPage, modalLeadsSearch]);

  useEffect(() => {
    loadModalLeads();
  }, [loadModalLeads]);

  async function openGroupModal(opts: {
    scope: "none" | "selected" | "filtered";
    editGroup?: MarketingLeadGroupItem;
    overrideLeadIds?: number[];
    overrideLeadLabel?: string;
  }) {
    setGroupAssignScope(opts.scope);
    const quickIds = opts.overrideLeadIds ?? (opts.scope === "selected" ? selectedIds : []);
    setGroupQuickLeadIds(quickIds);
    setGroupQuickLeadLabel(opts.overrideLeadLabel || "");
    setModalLeadsPage(1);
    setModalLeadsSearch("");

    if (opts.editGroup) {
      setEditingGroup(opts.editGroup);
      setTargetGroupId(String(opts.editGroup.id));
      setGroupFormName(opts.editGroup.name);
      setGroupFormDesc(opts.editGroup.description || "");
      setGroupFormColor(opts.editGroup.color || "#881337");
      setModalPickedLeadIds([]);
      setGroupModalOpen(true);
      try {
        const res = await apiFetch<{ lead_ids: number[] }>(
          `/api/marketing/lead-groups/${opts.editGroup.id}/member-ids/`
        );
        setModalPickedLeadIds(res.lead_ids || []);
      } catch {}
    } else {
      setEditingGroup(null);
      setTargetGroupId(
        opts.scope !== "none" && leadGroups.length > 0
          ? String(leadGroups[0].id)
          : canAdd
            ? "new"
            : String(leadGroups[0]?.id || "new")
      );
      setGroupFormName("");
      setGroupFormDesc("");
      setGroupFormColor("#881337");
      setModalPickedLeadIds(quickIds);
      setGroupModalOpen(true);
    }
  }

  async function handleSaveGroupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSavingGroup(true);
    try {
      let grpId = editingGroup ? editingGroup.id : targetGroupId === "new" ? null : Number(targetGroupId);
      if (editingGroup) {
        await apiFetch(`/api/marketing/lead-groups/${editingGroup.id}/`, {
          method: "PATCH",
          body: JSON.stringify({
            name: groupFormName.trim(),
            description: groupFormDesc.trim(),
            color: groupFormColor,
          }),
        });
        await apiFetch(`/api/marketing/lead-groups/${editingGroup.id}/set-leads/`, {
          method: "POST",
          body: JSON.stringify({ lead_ids: modalPickedLeadIds }),
        });
        toast.success(`Updated "${groupFormName.trim()}" (${modalPickedLeadIds.length} lead(s)).`);
      } else if (!grpId) {
        if (!groupFormName.trim()) {
          toast.error("Please enter a group name.");
          setSavingGroup(false);
          return;
        }
        const created = await apiFetch<MarketingLeadGroupItem>("/api/marketing/lead-groups/", {
          method: "POST",
          body: JSON.stringify({
            name: groupFormName.trim(),
            description: groupFormDesc.trim(),
            color: groupFormColor,
          }),
        });
        grpId = created.id;
        if (groupAssignScope === "filtered") {
          const addRes = await apiFetch<{ added: number; group: MarketingLeadGroupItem }>(
            `/api/marketing/lead-groups/${grpId}/add-leads/`,
            {
              method: "POST",
              body: JSON.stringify({
                list_name: listFilter,
                send_status: statusFilter,
                engagement: engagementFilter,
                search: search.trim(),
              }),
            }
          );
          toast.success(`Created "${addRes.group.name}" with ${addRes.added} lead(s).`);
        } else if (modalPickedLeadIds.length > 0) {
          const addRes = await apiFetch<{ added: number; group: MarketingLeadGroupItem }>(
            `/api/marketing/lead-groups/${grpId}/add-leads/`,
            { method: "POST", body: JSON.stringify({ lead_ids: modalPickedLeadIds }) }
          );
          toast.success(`Created "${addRes.group.name}" with ${addRes.added} lead(s).`);
        } else {
          toast.success("Lead group created.");
        }
        setSelectedIds([]);
      } else if (groupAssignScope !== "none") {
        const bodyPayload =
          groupAssignScope === "selected"
            ? { lead_ids: groupQuickLeadIds }
            : {
                list_name: listFilter,
                send_status: statusFilter,
                engagement: engagementFilter,
                search: search.trim(),
              };
        const addRes = await apiFetch<{ added: number; group: MarketingLeadGroupItem }>(
          `/api/marketing/lead-groups/${grpId}/add-leads/`,
          { method: "POST", body: JSON.stringify(bodyPayload) }
        );
        toast.success(`Added ${addRes.added} lead(s) to "${addRes.group.name}".`);
        setSelectedIds([]);
      } else if (modalPickedLeadIds.length > 0) {
        const addRes = await apiFetch<{ added: number; group: MarketingLeadGroupItem }>(
          `/api/marketing/lead-groups/${grpId}/add-leads/`,
          { method: "POST", body: JSON.stringify({ lead_ids: modalPickedLeadIds }) }
        );
        toast.success(`Added ${addRes.added} lead(s) to "${addRes.group.name}".`);
      }

      setGroupModalOpen(false);
      await Promise.all([loadLists(), loadLeads()]);
      await onRefreshWorkspace();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save lead group.");
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleRemoveFromGroup(lead: MarketingLeadItem) {
    if (!groupFilter) return;
    try {
      await apiFetch(`/api/marketing/lead-groups/${groupFilter}/remove-leads/`, {
        method: "POST",
        body: JSON.stringify({ lead_ids: [lead.id] }),
      });
      toast.success(`Removed ${lead.name || lead.email} from group.`);
      await Promise.all([loadLists(), loadLeads()]);
      await onRefreshWorkspace();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not remove from group.");
    }
  }

  async function handleDeleteGroup(grp: MarketingLeadGroupItem) {
    if (!confirm(`Delete group "${grp.name}"? Leads inside it will NOT be deleted.`)) return;
    try {
      await apiFetch(`/api/marketing/lead-groups/${grp.id}/`, { method: "DELETE" });
      if (groupFilter === grp.id) setGroupFilter(null);
      toast.success("Lead group deleted.");
      await Promise.all([loadLists(), loadLeads()]);
      await onRefreshWorkspace();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete group.");
    }
  }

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
          {(canAdd || canDelete) && recentImports.length > 0 && !lastImportSummary && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={revertingBatchId === recentImports[0].id}
              onClick={() =>
                handleRevertImport(
                  recentImports[0].id,
                  recentImports[0].file_name,
                  recentImports[0].list_name
                )
              }
              title={`Revert mistaken upload: ${recentImports[0].file_name} (${recentImports[0].created_count} added)`}
            >
              <RotateCcw className="h-3.5 w-3.5 text-amber-600" /> Revert Last Excel
            </Button>
          )}
        </div>

        {/* Direct Bulk / All Send + Group CTAs */}
        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.length > 0 && canManageGroups && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => openGroupModal({ scope: "selected" })}
            >
              <FolderPlus className="h-3.5 w-3.5 text-primary-600" /> Add to Group ({selectedIds.length})
            </Button>
          )}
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
          {totalCount > 0 && (listFilter || statusFilter || engagementFilter || search.trim()) && canManageGroups && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => openGroupModal({ scope: "filtered" })}
            >
              <Layers className="h-3.5 w-3.5 text-primary-600" /> Save Filter as Group ({totalCount})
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
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Excel Import Summary ({lastImportSummary.list_name}):</strong>{" "}
            {lastImportSummary.created_count} added · {lastImportSummary.updated_count} updated ·{" "}
            {lastImportSummary.skipped_existing_count} unchanged · {lastImportSummary.suppressed_count}{" "}
            opted-out skipped · {lastImportSummary.invalid_count} invalid ignored.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {lastImportSummary.import_batch_id && (canAdd || canDelete) && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={revertingBatchId === lastImportSummary.import_batch_id}
                onClick={() =>
                  handleRevertImport(
                    lastImportSummary.import_batch_id!,
                    recentImports.find((b) => b.id === lastImportSummary.import_batch_id)?.file_name,
                    lastImportSummary.list_name
                  )
                }
              >
                <RotateCcw className="h-3.5 w-3.5 text-rose-600" /> Revert This Upload
              </Button>
            )}
            <button type="button" onClick={() => setLastImportSummary(null)} className="opacity-70 hover:opacity-100">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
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
                setGroupFilter(null);
                setPage(1);
                setSelectedIds([]);
              }}
              className={clsx(
                "rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer transition-colors",
                listFilter === b.list_name && !groupFilter
                  ? "bg-primary-500 border-primary-500 text-white"
                  : "bg-white border-border text-ink hover:bg-surface-hover"
              )}
            >
              {b.list_name || "Uncategorized"} ({b.count})
            </button>
          ))}
        </div>

        {/* Saved Lead Groups Bar */}
        <div className="w-full flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5">
          <span className="text-[11px] font-bold uppercase text-ink-faint mr-1 inline-flex items-center gap-1">
            <Layers className="h-3 w-3" /> Saved Groups ({leadGroups.length}):
          </span>
          {leadGroups
            .slice((groupsBarPage - 1) * 12, groupsBarPage * 12)
            .map((g) => {
            const active = groupFilter === g.id;
            return (
              <div key={g.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => {
                    setGroupFilter(active ? null : g.id);
                    setListFilter("");
                    setPage(1);
                    setSelectedIds([]);
                  }}
                  className={clsx(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold cursor-pointer transition-colors",
                    active
                      ? "bg-primary-500 border-primary-500 text-white"
                      : "bg-white border-border text-ink hover:bg-surface-hover"
                  )}
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: active ? "#fff" : g.color || "#881337" }}
                  />
                  <span>{g.name} ({g.leads_count})</span>
                </button>
                {active && canEdit && (
                  <button
                    type="button"
                    onClick={() => openGroupModal({ scope: "none", editGroup: g })}
                    className="ml-1 text-ink-faint hover:text-ink"
                    title="Edit group"
                  >
                    <Edit3 className="h-3 w-3" />
                  </button>
                )}
                {active && canDelete && (
                  <button
                    type="button"
                    onClick={() => handleDeleteGroup(g)}
                    className="ml-1 text-rose-500 hover:text-rose-700"
                    title="Delete group"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          {leadGroups.length > 12 && (
            <div className="inline-flex items-center gap-1 ml-1 text-[11px] text-ink-muted">
              <button
                type="button"
                disabled={groupsBarPage <= 1}
                onClick={() => setGroupsBarPage((p) => Math.max(1, p - 1))}
                className="rounded border border-border bg-white px-1.5 py-0.5 disabled:opacity-40 cursor-pointer"
              >
                ‹
              </button>
              <span>
                {groupsBarPage}/{Math.ceil(leadGroups.length / 12)}
              </span>
              <button
                type="button"
                disabled={groupsBarPage >= Math.ceil(leadGroups.length / 12)}
                onClick={() => setGroupsBarPage((p) => Math.min(Math.ceil(leadGroups.length / 12), p + 1))}
                className="rounded border border-border bg-white px-1.5 py-0.5 disabled:opacity-40 cursor-pointer"
              >
                ›
              </button>
            </div>
          )}
          {(canAdd || (canEdit && leadGroups.length > 0)) && (
            <button
              type="button"
              onClick={() => openGroupModal({ scope: "none" })}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border bg-white px-2.5 py-0.5 text-[11px] font-semibold text-primary-600 hover:bg-primary-50 cursor-pointer"
            >
              <Plus className="h-3 w-3" /> {canAdd ? "New Group" : "Add Leads to Group"}
            </button>
          )}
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
                          {lead.groups && lead.groups.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {lead.groups.map((grp) => (
                                <span
                                  key={grp.id}
                                  className="inline-flex items-center gap-1 rounded-full border border-border bg-white px-1.5 py-0.2 text-[10px] font-semibold text-ink"
                                >
                                  <span
                                    className="h-1.5 w-1.5 rounded-full"
                                    style={{ backgroundColor: grp.color || "#881337" }}
                                  />
                                  {grp.name}
                                </span>
                              ))}
                            </div>
                          )}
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
                              <button
                                type="button"
                                onClick={() => openLeadActivity(lead)}
                                title="Click to inspect full email open & click timeline"
                                className="text-left cursor-pointer group"
                              >
                                <span className={clsx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold uppercase group-hover:ring-2 group-hover:ring-primary-200", badge)}>
                                  {score === "hot" ? "Hot" : score === "warm" ? "Warm" : "Cold"}
                                </span>
                                <p className="mt-0.5 text-[10.5px] text-ink-faint group-hover:text-primary-600">
                                  {lead.total_opens || 0} opens · {lead.total_clicks || 0} clicks
                                </p>
                              </button>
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
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              title="View activity & open/click timeline"
                              onClick={() => openLeadActivity(lead)}
                            >
                              <BarChart3 className="h-3 w-3 text-primary-600" />
                            </Button>
                            {canManageGroups && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Add lead to a saved group"
                                onClick={() =>
                                  openGroupModal({
                                    scope: "selected",
                                    overrideLeadIds: [lead.id],
                                    overrideLeadLabel: lead.name || lead.email,
                                  })
                                }
                              >
                                <FolderPlus className="h-3 w-3 text-primary-600" />
                              </Button>
                            )}
                            {groupFilter && canEdit && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                title="Remove from this group"
                                onClick={() => handleRemoveFromGroup(lead)}
                              >
                                <UserMinus className="h-3 w-3 text-rose-600" />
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

            <Pagination
              count={totalCount}
              page={page}
              pageSize={50}
              onPageChange={setPage}
              itemName="contacts"
            />
          </>
        )}
      </Card>

      {/* MODAL 1: 2-STEP EXCEL / CSV COLUMN MAPPER & IMPORTER */}
      {importModalOpen && excelPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <Card className="w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5 gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-ink">
                  Import Leads from Excel / CSV — {excelPreview.filename}
                </h3>
                <p className="text-xs text-ink-muted">
                  Detected <strong>{excelPreview.total_rows}</strong> data row(s). Map your spreadsheet columns below.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => excelInputRef.current?.click()}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Change File
                </Button>
                <button type="button" onClick={() => setImportModalOpen(false)} className="text-ink-faint hover:text-ink">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <form onSubmit={handleConfirmExcelImport} className="flex-1 overflow-y-auto p-5 flex flex-col gap-4">
              {recentImports.length > 0 && (canAdd || canDelete) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 flex flex-col gap-1.5">
                  <p className="text-[11px] font-extrabold text-amber-900 flex items-center gap-1.5">
                    <RotateCcw className="h-3.5 w-3.5 text-amber-700" />
                    Recent Excel Uploads (Uploaded by mistake? Revert directly here)
                  </p>
                  <div className="flex flex-col gap-1 max-h-24 overflow-y-auto">
                    {recentImports.slice(0, 3).map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-white/90 border border-amber-200/70 px-2.5 py-1 text-[11px]"
                      >
                        <span className="text-ink truncate">
                          <strong>{b.file_name}</strong> → {b.list_name} ({b.created_count} added
                          {b.updated_count > 0 ? `, ${b.updated_count} updated` : ""})
                        </span>
                        <button
                          type="button"
                          disabled={revertingBatchId === b.id}
                          onClick={() => handleRevertImport(b.id, b.file_name, b.list_name)}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {revertingBatchId === b.id ? "Reverting..." : "Revert"}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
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

              {/* Optional Multi-Select Saved Groups List Box */}
              {renderOptionalGroupsPicker({
                title: "Add Imported Contacts to Saved Groups (Optional)",
                subtitle: "Select one or more groups if you want to organize these leads automatically. Not mandatory.",
                selectedIds: importGroupIds,
                setSelectedIds: setImportGroupIds,
                quickName: importQuickGroupName,
                setQuickName: setImportQuickGroupName,
                creating: creatingImportGroup,
                setCreating: setCreatingImportGroup,
              })}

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
          <Card className="w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 shadow-xl">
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

              {renderOptionalGroupsPicker({
                title: "Add to Saved Groups (Optional)",
                subtitle: "Select one or more groups from the list below. Not mandatory.",
                selectedIds: leadGroupIds,
                setSelectedIds: setLeadGroupIds,
                quickName: leadQuickGroupName,
                setQuickName: setLeadQuickGroupName,
                creating: creatingLeadGroup,
                setCreating: setCreatingLeadGroup,
                className: "sm:col-span-2",
              })}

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

      {/* MODAL: CREATE / SAVE TO LEAD GROUP */}
      {groupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-extrabold text-ink">
                {editingGroup
                  ? `Edit Group: ${editingGroup.name}`
                  : groupAssignScope === "selected"
                    ? groupQuickLeadLabel
                      ? `Add "${groupQuickLeadLabel}" to Group`
                      : `Add ${groupQuickLeadIds.length} Lead(s) to Group`
                    : groupAssignScope === "filtered"
                      ? `Save ${totalCount} Filtered Lead(s) to Group`
                      : "Create / Manage Lead Group"}
              </h3>
              <button type="button" onClick={() => setGroupModalOpen(false)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveGroupSubmit} className="flex flex-col gap-3 text-xs overflow-y-auto pr-1">
              {!editingGroup && leadGroups.length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Choose Group</label>
                  <select
                    value={targetGroupId}
                    onChange={(e) => setTargetGroupId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-border bg-white px-2.5 font-semibold"
                  >
                    {leadGroups.map((g) => (
                      <option key={g.id} value={String(g.id)}>
                        {g.name} ({g.leads_count} leads)
                      </option>
                    ))}
                    {canAdd && <option value="new">+ Create Brand New Group</option>}
                  </select>
                </div>
              )}

              {(editingGroup || targetGroupId === "new") && (
                <>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Group Name *</label>
                    <input
                      required
                      value={groupFormName}
                      onChange={(e) => setGroupFormName(e.target.value)}
                      placeholder="e.g. Pharma Packaging Buyers"
                      className="h-9 w-full rounded-lg border border-border px-3"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Description</label>
                    <input
                      value={groupFormDesc}
                      onChange={(e) => setGroupFormDesc(e.target.value)}
                      placeholder="Optional note about this segment"
                      className="h-9 w-full rounded-lg border border-border px-3"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Tag Color</label>
                    <div className="flex items-center gap-2">
                      {["#881337", "#2563EB", "#059669", "#D97706", "#7C3AED", "#475569"].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setGroupFormColor(hex)}
                          className={clsx(
                            "h-6 w-6 rounded-full border-2 cursor-pointer",
                            groupFormColor === hex ? "border-ink scale-110" : "border-transparent"
                          )}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}

              {(groupAssignScope === "none" || editingGroup) && (
                <div className="rounded-xl border border-border bg-surface-sunken/30 overflow-hidden flex flex-col">
                  <div className="px-3 py-2 border-b border-border bg-white flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-ink">
                      Select Leads for Group ({modalPickedLeadIds.length} selected)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setModalPickedLeadIds((prev) =>
                            Array.from(new Set([...prev, ...modalLeads.map((l) => l.id)]))
                          )
                        }
                        className="font-semibold text-primary-600 hover:underline cursor-pointer"
                      >
                        Select page
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalPickedLeadIds([])}
                        className="font-semibold text-ink-muted hover:underline cursor-pointer"
                      >
                        Clear all
                      </button>
                    </div>
                  </div>
                  <div className="p-2 border-b border-border bg-white">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                      <input
                        type="text"
                        value={modalLeadsSearch}
                        onChange={(e) => {
                          setModalLeadsSearch(e.target.value);
                          setModalLeadsPage(1);
                        }}
                        placeholder="Search leads by name, company, list, or email..."
                        className="h-8 w-full rounded-lg border border-border bg-white pl-8 pr-3 text-xs"
                      />
                    </div>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-border bg-white">
                    {modalLeadsLoading ? (
                      <div className="p-6 text-center text-ink-muted">
                        <Loader2 className="mx-auto mb-1 h-4 w-4 animate-spin text-primary-500" />
                        Loading leads...
                      </div>
                    ) : modalLeads.length === 0 ? (
                      <p className="p-6 text-center text-ink-muted">No matching leads found.</p>
                    ) : (
                      modalLeads.map((l) => {
                        const checked = modalPickedLeadIds.includes(l.id);
                        return (
                          <label
                            key={l.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-surface-hover cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setModalPickedLeadIds((prev) =>
                                    checked ? prev.filter((id) => id !== l.id) : [...prev, l.id]
                                  )
                                }
                                className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                              />
                              <span className="font-semibold text-ink truncate">{l.name || l.email}</span>
                              {l.company_name && (
                                <span className="text-ink-faint truncate">({l.company_name})</span>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-ink-muted shrink-0">{l.email}</span>
                          </label>
                        );
                      })
                    )}
                  </div>
                  <Pagination
                    count={modalLeadsCount}
                    page={modalLeadsPage}
                    pageSize={15}
                    onPageChange={setModalLeadsPage}
                    itemName="leads"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button type="button" variant="secondary" size="sm" onClick={() => setGroupModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={savingGroup}>
                  Save Group
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* MODAL: 1-CLICK LEAD ACTIVITY TIMELINE */}
      {activityLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden p-0 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5 bg-white">
              <div>
                <h3 className="text-sm font-extrabold text-ink">
                  Activity Timeline: {activityLead.name || activityLead.email}
                </h3>
                <p className="text-xs font-mono text-ink-muted">{activityLead.email}</p>
              </div>
              <button type="button" onClick={() => setActivityLead(null)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-4 bg-surface-sunken/25">
              {activityLoading || !activityData ? (
                <div className="p-10 text-center text-xs text-ink-muted">
                  <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-primary-500" /> Loading activity...
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-border bg-white overflow-hidden">
                    <div className="px-4 py-2 border-b border-border bg-surface-sunken/40 text-xs font-bold text-ink">
                      Emails &amp; Campaigns Sent ({activityData.deliveries.length})
                    </div>
                    {activityData.deliveries.length === 0 ? (
                      <p className="p-4 text-xs text-ink-muted">No campaign deliveries yet.</p>
                    ) : (
                      <>
                        <div className="divide-y divide-border">
                          {activityData.deliveries
                            .slice((activityDeliveriesPage - 1) * 10, activityDeliveriesPage * 10)
                            .map((d) => (
                            <div key={d.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                              <div className="min-w-0">
                                <p className="font-bold text-ink truncate">{d.campaign_name}</p>
                                <p className="text-[11px] text-ink-muted truncate">{d.subject}</p>
                                {d.error_message && (
                                  <p className="text-[10.5px] text-rose-600 truncate">{d.error_message}</p>
                                )}
                                {d.auto_reply_subject && (
                                  <p className="text-[10.5px] text-purple-700 truncate">Auto-Reply: {d.auto_reply_subject}</p>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <span className="inline-block rounded-full border border-border px-2 py-0.5 text-[10px] font-bold uppercase text-ink">
                                  {d.delivery_outcome || d.status}
                                </span>
                                <p className="mt-0.5 text-[10.5px] text-ink-faint">
                                  {d.opened_count} opens · {d.clicked_count} clicks
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                        {activityData.deliveries.length > 10 && (
                          <Pagination
                            count={activityData.deliveries.length}
                            page={activityDeliveriesPage}
                            pageSize={10}
                            onPageChange={setActivityDeliveriesPage}
                            itemName="deliveries"
                          />
                        )}
                      </>
                    )}
                  </div>

                  <div className="rounded-xl border border-border bg-white overflow-hidden">
                    <div className="px-4 py-2 border-b border-border bg-surface-sunken/40 text-xs font-bold text-ink">
                      Tracking Events ({activityData.events.length})
                    </div>
                    {activityData.events.length === 0 ? (
                      <p className="p-4 text-xs text-ink-muted">No open/click events recorded yet.</p>
                    ) : (
                      <>
                        <div className="divide-y divide-border">
                          {activityData.events
                            .slice((activityEventsPage - 1) * 10, activityEventsPage * 10)
                            .map((ev) => (
                            <div key={ev.id} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                              <div className="truncate">
                                <span className="uppercase text-[10px] font-bold mr-1.5 text-primary-600">{ev.event_type}</span>
                                <span className="text-ink-muted">{ev.device_type}</span>
                                {ev.link_url && <span className="ml-1.5 font-mono text-[11px] text-primary-600">{ev.link_url}</span>}
                              </div>
                              <span className="shrink-0 text-[10.5px] text-ink-faint">
                                {new Date(ev.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                              </span>
                            </div>
                          ))}
                        </div>
                        {activityData.events.length > 10 && (
                          <Pagination
                            count={activityData.events.length}
                            page={activityEventsPage}
                            pageSize={10}
                            onPageChange={setActivityEventsPage}
                            itemName="events"
                          />
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
