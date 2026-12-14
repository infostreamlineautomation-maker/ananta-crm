"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import {
  AlertTriangle,
  Ban,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FolderPlus,
  History,
  Layers,
  LayoutDashboard,
  Loader2,
  Mail,
  Monitor,
  Paperclip,
  Pause,
  PenLine,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Smartphone,
  Star,
  Trash2,
  Upload,
  Users,
  X,
  Zap,
} from "lucide-react";
import { apiFetch, ApiError, getApiBaseUrl, Paginated } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useOrganization } from "@/lib/organization-context";
import { MODULES } from "@/lib/modules";
import {
  DnsCheckResponse,
  MarketingCampaign,
  MarketingDomainBlockItem,
  MarketingLeadGroupItem,
  MarketingLeadItem,
  MarketingSuppressionItem,
  MarketingTemplate,
  MarketingWorkspace,
} from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Pagination";
import { useToast } from "@/components/ui/Toast";
import { LeadsBookTab } from "@/components/marketing/LeadsBookTab";
import { AutomationsTab } from "@/components/marketing/AutomationsTab";
import { MarketingDashboardTab } from "@/components/marketing/MarketingDashboardTab";
import { CampaignAnalyticsModal } from "@/components/marketing/CampaignAnalyticsModal";
import { CampaignRerunModal } from "@/components/marketing/CampaignRerunModal";
import {
  CustomMailComposerModal,
  wrapCustomHtmlForPreview,
} from "@/components/marketing/CustomMailComposerModal";

type TabKey = "dashboard" | "send" | "leads" | "templates" | "campaigns" | "automations" | "suppressions";

const CAMPAIGN_BADGES: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  sending: "bg-blue-50 text-blue-700 border-blue-200",
  paused: "bg-amber-50 text-amber-800 border-amber-200",
  completed: "bg-emerald-50 text-emerald-700 border-emerald-200",
  failed: "bg-rose-50 text-rose-700 border-rose-200",
  cancelled: "bg-slate-100 text-slate-500 border-slate-200",
};

export default function MarketingPage() {
  const toast = useToast();
  const { user, can, isClientUser } = useAuth();
  const { activeOrganization } = useOrganization();

  const [tab, setTab] = useState<TabKey>("dashboard");
  const [workspace, setWorkspace] = useState<MarketingWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Campaign list, filters & suppressions (all paginated)
  const [campaigns, setCampaigns] = useState<MarketingCampaign[]>([]);
  const [campaignPage, setCampaignPage] = useState(1);
  const [campaignTotalCount, setCampaignTotalCount] = useState(0);
  const [campaignTypeFilter, setCampaignTypeFilter] = useState<"bulk" | "scheduled" | "all">("bulk");
  const [campaignSearch, setCampaignSearch] = useState("");
  const [templatesRows, setTemplatesRows] = useState<MarketingTemplate[]>([]);
  const [tplPage, setTplPage] = useState(1);
  const [tplTotalCount, setTplTotalCount] = useState(0);
  const [tplSearch, setTplSearch] = useState("");
  const [suppressions, setSuppressions] = useState<MarketingSuppressionItem[]>([]);
  const [supPage, setSupPage] = useState(1);
  const [supTotalCount, setSupTotalCount] = useState(0);
  const [supSearch, setSupSearch] = useState("");
  const [blockedDomains, setBlockedDomains] = useState<MarketingDomainBlockItem[]>([]);
  const [blockPage, setBlockPage] = useState(1);
  const [blockTotalCount, setBlockTotalCount] = useState(0);
  const [blockSearch, setBlockSearch] = useState("");

  // Composer state
  const [contentMode, setContentMode] = useState<"template" | "custom">("template");
  const [customHtml, setCustomHtml] = useState("");
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [tplDropdownOpen, setTplDropdownOpen] = useState(false);
  const [tplDropdownSearch, setTplDropdownSearch] = useState("");
  const tplDropdownRef = useRef<HTMLDivElement>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [campaignName, setCampaignName] = useState("");
  const [subject, setSubject] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [ccEmails, setCcEmails] = useState("");
  const [bccEmails, setBccEmails] = useState("");
  const [disableCc, setDisableCc] = useState(true);
  const [delaySeconds, setDelaySeconds] = useState("2.0");
  const [showAdvancedDelivery, setShowAdvancedDelivery] = useState(false);
  const [trackOpens, setTrackOpens] = useState(true);
  const [trackClicks, setTrackClicks] = useState(true);
  const [includeUnsubscribe, setIncludeUnsubscribe] = useState(true);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [scheduleSend, setScheduleSend] = useState(false);
  const [scheduledFor, setScheduledFor] = useState("");

  // Recipients builder
  const [selectedClientIds, setSelectedClientIds] = useState<number[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [selectedLeadGroupIds, setSelectedLeadGroupIds] = useState<number[]>([]);
  const [clientSearch, setClientSearch] = useState("");
  const [clientPickerPage, setClientPickerPage] = useState(1);
  const [showCrmClientsDrawer, setShowCrmClientsDrawer] = useState(false);
  const [manualEmails, setManualEmails] = useState("");
  const [manualEmailInput, setManualEmailInput] = useState("");
  const [saveManualToLeads, setSaveManualToLeads] = useState(true);

  // Excel Leads Book target inside Send Campaign
  const [leadTargetMode, setLeadTargetMode] = useState<"none" | "selected" | "all" | "filtered">("none");
  const [selectedBookLeads, setSelectedBookLeads] = useState<MarketingLeadItem[]>([]);
  const [leadFilterConfig, setLeadFilterConfig] = useState<{
    listName: string;
    sendStatus: string;
    search: string;
    estimatedCount: number;
  }>({ listName: "", sendStatus: "", search: "", estimatedCount: 0 });

  // Quick actions & Preview
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [smtpChecking, setSmtpChecking] = useState(false);
  const [smtpResult, setSmtpResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testTargetEmail, setTestTargetEmail] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [launching, setLaunching] = useState(false);

  // Template upload / edit modal
  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<MarketingTemplate | null>(null);
  const [tplName, setTplName] = useState("");
  const [tplSubject, setTplSubject] = useState("");
  const [tplIsDefault, setTplIsDefault] = useState(true);
  const [tplFile, setTplFile] = useState<File | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);
  const [previewModalTpl, setPreviewModalTpl] = useState<MarketingTemplate | null>(null);

  // Campaign Analytics & Re-Run modals
  const [analyticsCampaign, setAnalyticsCampaign] = useState<MarketingCampaign | null>(null);
  const [rerunCampaign, setRerunCampaign] = useState<MarketingCampaign | null>(null);
  const [rerunSegment, setRerunSegment] = useState("unopened");
  const [dnsChecking, setDnsChecking] = useState(false);
  const [dnsResult, setDnsResult] = useState<DnsCheckResponse | null>(null);

  // Selected contacts inspector modal (Eye button) + manual exclusions
  const [recipientsModalOpen, setRecipientsModalOpen] = useState(false);
  const [recipientsModalSearch, setRecipientsModalSearch] = useState("");
  const [recipientsModalPage, setRecipientsModalPage] = useState(1);
  const [scopeLeadsPreview, setScopeLeadsPreview] = useState<MarketingLeadItem[]>([]);
  const [groupLeadsPreview, setGroupLeadsPreview] = useState<MarketingLeadItem[]>([]);
  const [scopeLeadsLoading, setScopeLeadsLoading] = useState(false);
  const [excludedEmails, setExcludedEmails] = useState<string[]>([]);
  const [showExcludedInModal, setShowExcludedInModal] = useState(false);
  const [showPreviewGroupBox, setShowPreviewGroupBox] = useState(false);
  const [previewTargetGroupIds, setPreviewTargetGroupIds] = useState<number[]>([]);
  const [quickGroupName, setQuickGroupName] = useState("");
  const [creatingQuickGroup, setCreatingQuickGroup] = useState(false);
  const [assigningPreviewGroups, setAssigningPreviewGroups] = useState(false);

  // Suppression & Blocked Domains quick add
  const [newSuppressEmail, setNewSuppressEmail] = useState("");
  const [newSuppressReason, setNewSuppressReason] = useState<"manual" | "unsubscribed" | "bounced">("manual");
  const [newSuppressNotes, setNewSuppressNotes] = useState("");
  const [newBlockDomain, setNewBlockDomain] = useState("");
  const [newBlockReason, setNewBlockReason] = useState<"policy_not_allowed" | "spam_risk" | "internal_domain" | "manual">("policy_not_allowed");
  const [newBlockNotes, setNewBlockNotes] = useState("");

  const attachInputRef = useRef<HTMLInputElement>(null);

  const canView = !isClientUser && (Boolean(user?.is_superuser) || can(MODULES.MARKETING, "view"));
  const canAdd = Boolean(user?.is_superuser) || can(MODULES.MARKETING, "add");
  const canEdit = Boolean(user?.is_superuser) || can(MODULES.MARKETING, "edit");
  const canDelete = Boolean(user?.is_superuser) || can(MODULES.MARKETING, "delete");
  const canSubmit = Boolean(user?.is_superuser) || can(MODULES.MARKETING, "submit");

  const loadWorkspace = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setErrorMsg(null);
    try {
      const ws = await apiFetch<MarketingWorkspace>("/api/marketing/workspace/");
      setWorkspace(ws);
      setReplyTo((prev) => prev || ws.smtp.reply_to || ws.smtp.from_email || "");
      setTestTargetEmail((prev) => prev || ws.smtp.smtp_user || user?.email || "");

      if (ws.templates.length > 0) {
        const def = ws.templates.find((t) => t.is_default) || ws.templates[0];
        setSelectedTemplateId((prev) =>
          prev && ws.templates.some((t) => t.id === prev) ? prev : def.id
        );
        setSubject((prev) => prev || def.default_subject || `${ws.organization.name} Updates`);
      } else {
        setSelectedTemplateId(null);
        setContentMode("custom");
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Could not load Marketing workspace.");
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [user?.email]);

  const loadCampaigns = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ page: String(campaignPage), page_size: "20" });
      if (campaignTypeFilter === "bulk") qs.set("exclude_direct", "1");
      if (campaignTypeFilter === "scheduled") qs.set("status", "scheduled");
      if (campaignSearch.trim()) qs.set("search", campaignSearch.trim());
      const res = await apiFetch<Paginated<MarketingCampaign>>(`/api/marketing/campaigns/?${qs.toString()}`);
      setCampaigns(res.results || []);
      setCampaignTotalCount(res.count ?? (res.results || []).length);
    } catch {}
  }, [campaignPage, campaignTypeFilter, campaignSearch]);

  const loadTemplatesPage = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ page: String(tplPage), page_size: "12" });
      if (tplSearch.trim()) qs.set("search", tplSearch.trim());
      const res = await apiFetch<Paginated<MarketingTemplate> | MarketingTemplate[]>(
        `/api/marketing/templates/?${qs.toString()}`
      );
      if (Array.isArray(res)) {
        setTemplatesRows(res);
        setTplTotalCount(res.length);
      } else {
        setTemplatesRows(res.results || []);
        setTplTotalCount(res.count ?? (res.results || []).length);
      }
    } catch {}
  }, [tplPage, tplSearch]);

  const loadSuppressions = useCallback(async () => {
    try {
      const supQs = new URLSearchParams({ page: String(supPage), page_size: "20" });
      if (supSearch.trim()) supQs.set("search", supSearch.trim());
      const blkQs = new URLSearchParams({ page: String(blockPage), page_size: "20" });
      if (blockSearch.trim()) blkQs.set("search", blockSearch.trim());
      const [supRes, domRes] = await Promise.all([
        apiFetch<Paginated<MarketingSuppressionItem>>(`/api/marketing/suppressions/?${supQs.toString()}`),
        apiFetch<Paginated<MarketingDomainBlockItem> | MarketingDomainBlockItem[]>(
          `/api/marketing/domain-blocks/?${blkQs.toString()}`
        ),
      ]);
      setSuppressions(supRes.results || []);
      setSupTotalCount(supRes.count ?? (supRes.results || []).length);
      if (Array.isArray(domRes)) {
        setBlockedDomains(domRes);
        setBlockTotalCount(domRes.length);
      } else {
        setBlockedDomains(domRes.results || []);
        setBlockTotalCount(domRes.count ?? (domRes.results || []).length);
      }
    } catch {}
  }, [supPage, supSearch, blockPage, blockSearch]);

  useEffect(() => {
    if (!canView) {
      setLoading(false);
      return;
    }
    setSubject("");
    setSmtpResult(null);
    setCampaignPage(1);
    setTplPage(1);
    setSupPage(1);
    setBlockPage(1);
    loadWorkspace();
    loadCampaigns();
    loadTemplatesPage();
    loadSuppressions();
  }, [canView, activeOrganization?.id, loadWorkspace, loadCampaigns, loadTemplatesPage, loadSuppressions]);

  // Strict zero-lag polling: ONLY runs on `/marketing` while a campaign is actively "sending" AND tab is visible
  const hasSendingCampaign = useMemo(
    () => campaigns.some((c) => c.status === "sending"),
    [campaigns]
  );

  useEffect(() => {
    if (!hasSendingCampaign || !canView) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadCampaigns();
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [hasSendingCampaign, canView, loadCampaigns]);

  useEffect(() => {
    if (!tplDropdownOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (tplDropdownRef.current && !tplDropdownRef.current.contains(e.target as Node)) {
        setTplDropdownOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setTplDropdownOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [tplDropdownOpen]);

  const activeTemplate = useMemo(
    () => workspace?.templates.find((t) => t.id === selectedTemplateId) || workspace?.templates[0] || null,
    [workspace, selectedTemplateId]
  );

  const filteredClients = useMemo(() => {
    const list = workspace?.clients || [];
    const q = clientSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.client_name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.company_name.toLowerCase().includes(q)
    );
  }, [workspace?.clients, clientSearch]);

  const dropdownFilteredTemplates = useMemo(() => {
    const list = workspace?.templates || [];
    const q = tplDropdownSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.file_name.toLowerCase().includes(q) ||
        (t.default_subject || "").toLowerCase().includes(q)
    );
  }, [workspace?.templates, tplDropdownSearch]);

  const manualEmailList = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of manualEmails.split(/[\r\n,;\s]+/)) {
      const clean = raw.trim().toLowerCase();
      if (clean && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }, [manualEmails]);

  const manualEmailsCount = manualEmailList.length;

  const suppressedEmailSet = useMemo(
    () => new Set(suppressions.map((s) => s.email.trim().toLowerCase())),
    [suppressions]
  );

  const blockedDomainSet = useMemo(
    () => new Set(blockedDomains.map((d) => d.domain.trim().toLowerCase())),
    [blockedDomains]
  );

  function addManualEmailsFromText(raw: string): boolean {
    const tokens = raw
      .split(/[\r\n,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.length === 0) return false;
    const valid: string[] = [];
    const invalid: string[] = [];
    for (const tok of tokens) {
      if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(tok)) {
        valid.push(tok);
      } else {
        invalid.push(tok);
      }
    }
    if (valid.length > 0) {
      const merged = Array.from(new Set([...manualEmailList, ...valid]));
      setManualEmails(merged.join("\n"));
    }
    if (invalid.length > 0) {
      toast.error(`Skipped invalid email${invalid.length > 1 ? "s" : ""}: ${invalid.slice(0, 3).join(", ")}`);
    }
    return valid.length > 0;
  }

  function removeManualEmail(emailToRemove: string) {
    const target = emailToRemove.toLowerCase();
    const next = manualEmailList.filter((e) => e !== target);
    setManualEmails(next.join("\n"));
  }

  const excludedLeadCount = useMemo(() => {
    if (leadTargetMode !== "all" && leadTargetMode !== "filtered") return 0;
    if (scopeLeadsPreview.length > 0) {
      const set = new Set(excludedEmails);
      return scopeLeadsPreview.filter((l) => set.has(l.email.toLowerCase())).length;
    }
    return excludedEmails.length;
  }, [leadTargetMode, scopeLeadsPreview, excludedEmails]);

  const effectiveAllLeadsCount = Math.max(
    0,
    (workspace?.leads_count || 0) - (leadTargetMode === "all" ? excludedLeadCount : 0)
  );
  const effectiveFilteredLeadsCount = Math.max(
    0,
    leadFilterConfig.estimatedCount - (leadTargetMode === "filtered" ? excludedLeadCount : 0)
  );

  const estimatedRecipientsCount = useMemo(() => {
    const idSet = new Set(selectedClientIds);
    for (const gid of selectedGroupIds) {
      const g = workspace?.client_groups.find((x) => x.id === gid);
      if (g) g.client_ids.forEach((cid) => idSet.add(cid));
    }
    let leadsBookCount = 0;
    if (leadTargetMode === "selected") {
      leadsBookCount = selectedBookLeads.length;
    } else if (leadTargetMode === "all") {
      leadsBookCount = workspace?.leads_count || 0;
    } else if (leadTargetMode === "filtered") {
      leadsBookCount = leadFilterConfig.estimatedCount;
    }
    let leadGroupsCount = 0;
    for (const lgid of selectedLeadGroupIds) {
      const lg = workspace?.lead_groups?.find((x) => x.id === lgid);
      if (lg) leadGroupsCount += lg.leads_count || 0;
    }
    const rawTotal = idSet.size + leadsBookCount + leadGroupsCount + manualEmailsCount;
    return Math.max(0, rawTotal - excludedEmails.length);
  }, [
    selectedClientIds,
    selectedGroupIds,
    selectedLeadGroupIds,
    workspace?.client_groups,
    workspace?.lead_groups,
    workspace?.leads_count,
    leadTargetMode,
    selectedBookLeads.length,
    leadFilterConfig.estimatedCount,
    manualEmailsCount,
    excludedEmails.length,
  ]);

  const openRecipientsPreview = useCallback(async () => {
    setRecipientsModalSearch("");
    setRecipientsModalPage(1);
    setShowExcludedInModal(false);
    setShowPreviewGroupBox(false);
    setPreviewTargetGroupIds([]);
    setQuickGroupName("");
    setRecipientsModalOpen(true);
    const shouldFetchScope = leadTargetMode === "all" || leadTargetMode === "filtered";
    const shouldFetchLeadGroups = selectedLeadGroupIds.length > 0;
    if (shouldFetchScope || shouldFetchLeadGroups) {
      setScopeLeadsLoading(true);
      try {
        const tasks: Promise<void>[] = [];
        if (shouldFetchScope) {
          const params = new URLSearchParams({ page_size: "200" });
          if (leadTargetMode === "filtered") {
            if (leadFilterConfig.listName) params.set("list_name", leadFilterConfig.listName);
            if (leadFilterConfig.sendStatus) params.set("send_status", leadFilterConfig.sendStatus);
            if (leadFilterConfig.search) params.set("search", leadFilterConfig.search);
          }
          tasks.push(
            apiFetch<Paginated<MarketingLeadItem>>(`/api/marketing/leads/?${params.toString()}`)
              .then((res) => setScopeLeadsPreview(res.results || []))
              .catch(() => setScopeLeadsPreview([]))
          );
        } else {
          setScopeLeadsPreview([]);
        }
        if (shouldFetchLeadGroups) {
          tasks.push(
            Promise.all(
              selectedLeadGroupIds.map((gid) =>
                apiFetch<Paginated<MarketingLeadItem>>(`/api/marketing/leads/?lead_group=${gid}&page_size=200`)
                  .then((r) => r.results || [])
                  .catch(() => [])
              )
            ).then((lists) => setGroupLeadsPreview(lists.flat()))
          );
        } else {
          setGroupLeadsPreview([]);
        }
        await Promise.all(tasks);
      } finally {
        setScopeLeadsLoading(false);
      }
    } else {
      setScopeLeadsPreview([]);
      setGroupLeadsPreview([]);
    }
  }, [leadTargetMode, leadFilterConfig, selectedLeadGroupIds]);

  async function handleQuickCreatePreviewGroup() {
    const trimmed = quickGroupName.trim();
    if (!trimmed) return;
    setCreatingQuickGroup(true);
    try {
      const created = await apiFetch<MarketingLeadGroupItem>("/api/marketing/lead-groups/", {
        method: "POST",
        body: JSON.stringify({ name: trimmed }),
      });
      setQuickGroupName("");
      setPreviewTargetGroupIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      await loadWorkspace({ silent: true });
      toast.success(`Group "${created.name}" created.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not create group.");
    } finally {
      setCreatingQuickGroup(false);
    }
  }

  async function handleAssignPreviewContactsToGroups() {
    if (previewTargetGroupIds.length === 0) {
      toast.error("Select at least one group first.");
      return;
    }
    const excludedSet = new Set(excludedEmails.map((e) => e.toLowerCase()));
    const targetContacts = resolvedPreviewContacts.filter((c) => !excludedSet.has(c.email.toLowerCase()));
    if (targetContacts.length === 0) {
      toast.error("No contacts available to add.");
      return;
    }
    setAssigningPreviewGroups(true);
    try {
      const res = await apiFetch<{ ok: boolean; contacts_count: number; groups_count: number }>(
        "/api/marketing/lead-groups/assign-contacts/",
        {
          method: "POST",
          body: JSON.stringify({
            group_ids: previewTargetGroupIds,
            contacts: targetContacts.map((c) => ({
              lead_id: c.leadId,
              email: c.email,
              name: c.name,
              company_name: c.company,
              phone: c.phone,
              list_name: c.listName,
            })),
          }),
        }
      );
      await loadWorkspace({ silent: true });
      setShowPreviewGroupBox(false);
      setPreviewTargetGroupIds([]);
      toast.success(`Added ${res.contacts_count} contact(s) to ${res.groups_count} group(s).`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add contacts to group.");
    } finally {
      setAssigningPreviewGroups(false);
    }
  }

  const resolvedPreviewContacts = useMemo(() => {
    const items: {
      key: string;
      email: string;
      name: string;
      company: string;
      phone: string;
      listName: string;
      source: "Excel Lead" | "CRM Client" | "CSV File" | "Manual";
      leadId?: number;
      clientId?: number;
    }[] = [];
    const seen = new Set<string>();

    const excelList =
      leadTargetMode === "selected"
        ? selectedBookLeads
        : leadTargetMode === "all" || leadTargetMode === "filtered"
        ? scopeLeadsPreview
        : [];
    for (const l of excelList) {
      const em = l.email.toLowerCase();
      if (seen.has(em)) continue;
      seen.add(em);
      items.push({
        key: `lead-${l.id}`,
        email: l.email,
        name: l.name,
        company: l.company_name,
        phone: l.phone,
        listName: l.list_name || "Leads Book",
        source: "Excel Lead",
        leadId: l.id,
      });
    }

    for (const l of groupLeadsPreview) {
      const em = l.email.toLowerCase();
      if (seen.has(em)) continue;
      seen.add(em);
      items.push({
        key: `lg-${l.id}`,
        email: l.email,
        name: l.name,
        company: l.company_name,
        phone: l.phone,
        listName: "Lead Group",
        source: "Excel Lead",
        leadId: l.id,
      });
    }

    const clientIdSet = new Set(selectedClientIds);
    for (const gid of selectedGroupIds) {
      const g = workspace?.client_groups.find((x) => x.id === gid);
      if (g) g.client_ids.forEach((cid) => clientIdSet.add(cid));
    }
    for (const c of workspace?.clients || []) {
      if (!clientIdSet.has(c.id)) continue;
      const em = c.email.toLowerCase();
      if (seen.has(em)) continue;
      seen.add(em);
      items.push({
        key: `client-${c.id}`,
        email: c.email,
        name: c.client_name,
        company: c.company_name,
        phone: "",
        listName: "CRM Clients",
        source: "CRM Client",
        clientId: c.id,
      });
    }

    for (const tok of manualEmails.split(/[\r\n,;\s]+/).map((s) => s.trim())) {
      if (!tok.includes("@") || !tok.includes(".")) continue;
      const em = tok.toLowerCase();
      if (seen.has(em)) continue;
      seen.add(em);
      items.push({
        key: `manual-${em}`,
        email: tok,
        name: "",
        company: "",
        phone: "",
        listName: "Manual Entry",
        source: "Manual",
      });
    }

    const q = recipientsModalSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (x) =>
        x.email.toLowerCase().includes(q) ||
        x.name.toLowerCase().includes(q) ||
        x.company.toLowerCase().includes(q) ||
        x.listName.toLowerCase().includes(q)
    );
  }, [
    leadTargetMode,
    selectedBookLeads,
    scopeLeadsPreview,
    groupLeadsPreview,
    selectedClientIds,
    selectedGroupIds,
    workspace?.client_groups,
    workspace?.clients,
    manualEmails,
    recipientsModalSearch,
  ]);

  function openUploadModal(existing?: MarketingTemplate) {
    if (existing) {
      setEditingTpl(existing);
      setTplName(existing.name);
      setTplSubject(existing.default_subject);
      setTplIsDefault(existing.is_default);
      setTplFile(null);
    } else {
      setEditingTpl(null);
      setTplName("");
      setTplSubject("");
      setTplIsDefault(!workspace?.has_templates);
      setTplFile(null);
    }
    setTplModalOpen(true);
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!tplName.trim()) {
      toast.error("Please enter a template name.");
      return;
    }
    if (!editingTpl && !tplFile) {
      toast.error("Please choose an .html template file.");
      return;
    }

    setSavingTpl(true);
    try {
      const fd = new FormData();
      fd.append("name", tplName.trim());
      fd.append("default_subject", tplSubject.trim());
      fd.append("is_default", String(tplIsDefault));
      if (tplFile) fd.append("html_file", tplFile);

      if (editingTpl) {
        await apiFetch(`/api/marketing/templates/${editingTpl.id}/`, {
          method: "PATCH",
          body: fd,
        });
        toast.success("Template updated.");
      } else {
        await apiFetch("/api/marketing/templates/", {
          method: "POST",
          body: fd,
        });
        toast.success("HTML template uploaded to email_templates.");
      }
      setTplModalOpen(false);
      await Promise.all([loadWorkspace(), loadTemplatesPage()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save HTML template.");
    } finally {
      setSavingTpl(false);
    }
  }

  async function handleSetDefault(tpl: MarketingTemplate) {
    try {
      await apiFetch(`/api/marketing/templates/${tpl.id}/set-default/`, { method: "POST" });
      toast.success(`"${tpl.name}" set as default template.`);
      await Promise.all([loadWorkspace(), loadTemplatesPage()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not set default template.");
    }
  }

  async function handleDeleteTemplate(tpl: MarketingTemplate) {
    if (!window.confirm(`Delete template "${tpl.name}"? Existing campaign logs stay intact.`)) return;
    try {
      await apiFetch(`/api/marketing/templates/${tpl.id}/`, { method: "DELETE" });
      toast.success("Template deleted.");
      await Promise.all([loadWorkspace(), loadTemplatesPage()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete template.");
    }
  }

  async function handleVerifySmtp() {
    setSmtpChecking(true);
    setSmtpResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string; from_display?: string }>(
        "/api/marketing/campaigns/verify-smtp/",
        { method: "POST" }
      );
      setSmtpResult({ ok: true, text: `${res.message} (${res.from_display || ""})` });
      toast.success("SMTP connection verified!");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "SMTP verification failed.";
      setSmtpResult({ ok: false, text: msg });
      toast.error(msg);
    } finally {
      setSmtpChecking(false);
    }
  }

  async function handleSendTestEmail(e: React.FormEvent) {
    e.preventDefault();
    const isCustom = contentMode === "custom";
    if (isCustom && !customHtml.trim()) {
      toast.error("Please write custom email content first.");
      return;
    }
    if (!isCustom && !activeTemplate) return;
    setSendingTest(true);
    try {
      const fd = new FormData();
      if (isCustom) {
        fd.append("custom_html", customHtml);
        fd.append("subject", subject.trim() || "Test Custom Email");
      } else {
        fd.append("template", String(activeTemplate!.id));
        fd.append("subject", subject.trim() || activeTemplate!.default_subject || "Test Campaign Email");
      }
      fd.append("recipient_email", testTargetEmail.trim());
      if (attachmentFile) fd.append("attachment", attachmentFile);

      const res = await apiFetch<{ detail: string }>("/api/marketing/campaigns/send-test/", {
        method: "POST",
        body: fd,
      });
      toast.success(res.detail || "Test email sent.");
      setTestModalOpen(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not send test email.");
    } finally {
      setSendingTest(false);
    }
  }

  async function handleCreateCampaign(launchNow: boolean, isScheduled = false) {
    const isCustom = contentMode === "custom";
    if (isCustom && !customHtml.trim()) {
      toast.error("Please write custom email content using Write Custom Mail first.");
      setCustomModalOpen(true);
      return;
    }
    if (!isCustom && !activeTemplate) {
      toast.error("Please select an HTML template or switch to Write Custom Mail.");
      return;
    }

    // Commit any typed email sitting inside the manual chip input
    let finalManualList = [...manualEmailList];
    const pendingRaw = manualEmailInput.trim();
    if (pendingRaw) {
      const extraValid = pendingRaw
        .split(/[\r\n,;\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s));
      if (extraValid.length > 0) {
        finalManualList = Array.from(new Set([...finalManualList, ...extraValid]));
        setManualEmails(finalManualList.join("\n"));
        setManualEmailInput("");
      }
    }

    const effectiveEstimatedTotal =
      estimatedRecipientsCount + Math.max(0, finalManualList.length - manualEmailList.length);

    if (effectiveEstimatedTotal === 0) {
      toast.error("Select Lead Groups, Leads Book contacts, CRM clients, or add manual recipient emails.");
      return;
    }
    if (isScheduled && !scheduledFor) {
      toast.error("Please select a date & time to schedule this campaign.");
      return;
    }
    const contentLabel = isCustom ? "Custom Email" : activeTemplate!.name;
    if (
      launchNow &&
      effectiveEstimatedTotal > 10 &&
      !window.confirm(
        `Launch email campaign to ${effectiveEstimatedTotal} recipient(s) using "${contentLabel}"?`
      )
    ) {
      return;
    }

    setLaunching(true);
    try {
      const fd = new FormData();
      if (isCustom) {
        fd.append("custom_html", customHtml);
        fd.append("custom_template_name", "Custom Email");
        fd.append("name", campaignName.trim() || `Custom Email (${new Date().toLocaleDateString("en-IN")})`);
        fd.append("subject", subject.trim() || `${workspace?.organization.name || "Company"} Updates`);
      } else {
        fd.append("template", String(activeTemplate!.id));
        fd.append("name", campaignName.trim() || `${activeTemplate!.name} (${new Date().toLocaleDateString("en-IN")})`);
        fd.append("subject", subject.trim() || activeTemplate!.default_subject || `${workspace?.organization.name} Updates`);
      }
      if (replyTo.trim()) fd.append("reply_to", replyTo.trim());
      if (ccEmails.trim()) fd.append("cc_emails", ccEmails.trim());
      if (bccEmails.trim()) fd.append("bcc_emails", bccEmails.trim());
      fd.append("disable_cc", String(disableCc));
      fd.append("delay_seconds", delaySeconds || "2.0");
      fd.append("track_opens", String(trackOpens));
      fd.append("track_clicks", String(trackClicks));
      fd.append("include_unsubscribe", String(includeUnsubscribe));
      fd.append("launch_now", String(launchNow));
      if (isScheduled && scheduledFor) {
        fd.append("scheduled_for", new Date(scheduledFor).toISOString());
      }
      if (selectedLeadGroupIds.length > 0) {
        fd.append("lead_group_ids", JSON.stringify(selectedLeadGroupIds));
      }
      if (leadTargetMode === "selected" && selectedBookLeads.length > 0) {
        fd.append("lead_ids", JSON.stringify(selectedBookLeads.map((l) => l.id)));
      } else if (leadTargetMode === "all") {
        fd.append("lead_scope", "all");
      } else if (leadTargetMode === "filtered") {
        fd.append("lead_scope", "filtered");
        if (leadFilterConfig.listName) fd.append("lead_list_name", leadFilterConfig.listName);
        if (leadFilterConfig.sendStatus) fd.append("lead_send_status", leadFilterConfig.sendStatus);
        if (leadFilterConfig.search) fd.append("lead_search", leadFilterConfig.search);
      }
      if (selectedClientIds.length > 0) fd.append("client_ids", JSON.stringify(selectedClientIds));
      if (selectedGroupIds.length > 0) fd.append("group_ids", JSON.stringify(selectedGroupIds));
      if (excludedEmails.length > 0) fd.append("excluded_emails", JSON.stringify(excludedEmails));
      if (finalManualList.length > 0) {
        fd.append("manual_emails", finalManualList.join("\n"));
        fd.append("save_manual_to_leads", saveManualToLeads ? "true" : "false");
      }
      if (attachmentFile) fd.append("attachment", attachmentFile);

      const res = await apiFetch<MarketingCampaign & { suppressed_skipped?: number; domain_blocked_skipped?: number }>(
        "/api/marketing/campaigns/",
        {
          method: "POST",
          body: fd,
        }
      );

      toast.success(
        launchNow
          ? `Campaign launched to ${res.total_recipients} contact(s)!`
          : isScheduled
            ? `Campaign scheduled for ${res.total_recipients} contact(s).`
            : "Campaign saved as draft."
      );
      setCampaignName("");
      setManualEmails("");
      setManualEmailInput("");
      setSelectedClientIds([]);
      setSelectedGroupIds([]);
      setSelectedLeadGroupIds([]);
      setLeadTargetMode("none");
      setSelectedBookLeads([]);
      setExcludedEmails([]);
      setScheduleSend(false);
      if (finalManualList.length > 0 && saveManualToLeads) {
        await loadWorkspace();
      }
      setScheduledFor("");
      setAttachmentFile(null);
      await loadCampaigns();
      setTab("campaigns");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not create campaign.");
    } finally {
      setLaunching(false);
    }
  }

  async function campaignAction(camp: MarketingCampaign, actionName: "launch" | "pause" | "cancel" | "retry-failed") {
    try {
      await apiFetch(`/api/marketing/campaigns/${camp.id}/${actionName}/`, { method: "POST" });
      toast.success(`Campaign ${actionName.replace("-", " ")} requested.`);
      await loadCampaigns();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Action failed.");
    }
  }

  function openCampaignAnalytics(camp: MarketingCampaign) {
    setAnalyticsCampaign(camp);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function openRerunModal(camp: MarketingCampaign, defaultSeg = "unopened") {
    setRerunSegment(defaultSeg);
    setRerunCampaign(camp);
  }

  async function handleCloneIntoComposer(camp: MarketingCampaign) {
    try {
      const res = await apiFetch<{
        name: string;
        template: number | null;
        custom_html?: string;
        subject: string;
        reply_to: string;
        cc_emails: string;
        bcc_emails: string;
        disable_cc: boolean;
        delay_seconds: string;
        track_opens: boolean;
        track_clicks: boolean;
        include_unsubscribe: boolean;
        client_ids: number[];
        lead_ids: number[];
        manual_emails: string;
      }>(`/api/marketing/campaigns/${camp.id}/clone-payload/`);

      setCampaignName(res.name);
      if (res.template) {
        setSelectedTemplateId(res.template);
        setContentMode("template");
      } else if (res.custom_html) {
        setCustomHtml(res.custom_html);
        setContentMode("custom");
      }
      setSubject(res.subject);
      setReplyTo(res.reply_to || "");
      setCcEmails(res.cc_emails || "");
      setBccEmails(res.bcc_emails || "");
      setDisableCc(res.disable_cc);
      setDelaySeconds(res.delay_seconds || "2.0");
      setTrackOpens(res.track_opens);
      setTrackClicks(res.track_clicks);
      setIncludeUnsubscribe(res.include_unsubscribe);
      setSelectedClientIds(res.client_ids || []);
      setManualEmails(res.manual_emails || "");
      setManualEmailInput("");
      if (res.lead_ids && res.lead_ids.length > 0) {
        const leadsPage = await apiFetch<Paginated<MarketingLeadItem>>("/api/marketing/leads/?page_size=200");
        const leadSet = new Set(res.lead_ids);
        const matchedLeads = (leadsPage.results || []).filter((l) => leadSet.has(l.id));
        if (matchedLeads.length > 0) {
          setSelectedBookLeads(matchedLeads);
          setLeadTargetMode("selected");
        }
      }
      setTab("send");
      toast.success(`Loaded "${camp.name}" into Send Campaign composer.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load campaign into composer.");
    }
  }

  async function handleDeleteCampaign(camp: MarketingCampaign) {
    if (!confirm(`Delete campaign "${camp.name}" and its tracking logs?`)) return;
    try {
      await apiFetch(`/api/marketing/campaigns/${camp.id}/`, { method: "DELETE" });
      toast.success("Campaign removed.");
      await loadCampaigns();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete campaign.");
    }
  }

  async function handleCheckDns() {
    setDnsChecking(true);
    try {
      const res = await apiFetch<DnsCheckResponse>("/api/marketing/campaigns/check-dns/", { method: "POST" });
      setDnsResult(res);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "DNS check failed.");
    } finally {
      setDnsChecking(false);
    }
  }

  async function handleAddBlockedDomain(e: React.FormEvent) {
    e.preventDefault();
    if (!newBlockDomain.trim()) return;
    try {
      await apiFetch("/api/marketing/domain-blocks/", {
        method: "POST",
        body: JSON.stringify({
          domain: newBlockDomain.trim(),
          reason: newBlockReason,
          notes: newBlockNotes.trim(),
        }),
      });
      toast.success("Restricted domain added.");
      setNewBlockDomain("");
      setNewBlockNotes("");
      await loadSuppressions();
      await loadWorkspace();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not block domain.");
    }
  }

  async function handleDeleteBlockedDomain(item: MarketingDomainBlockItem) {
    try {
      await apiFetch(`/api/marketing/domain-blocks/${item.id}/`, { method: "DELETE" });
      toast.success("Removed domain restriction.");
      await loadSuppressions();
      await loadWorkspace();
    } catch {}
  }

  async function handleAddSuppression(e: React.FormEvent) {
    e.preventDefault();
    if (!newSuppressEmail.trim()) return;
    try {
      await apiFetch("/api/marketing/suppressions/", {
        method: "POST",
        body: JSON.stringify({
          email: newSuppressEmail.trim(),
          reason: newSuppressReason,
          notes: newSuppressNotes.trim(),
        }),
      });
      toast.success("Added to suppression list.");
      setNewSuppressEmail("");
      setNewSuppressNotes("");
      await loadSuppressions();
      await loadWorkspace();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add email.");
    }
  }

  async function handleDeleteSuppression(item: MarketingSuppressionItem) {
    try {
      await apiFetch(`/api/marketing/suppressions/${item.id}/`, { method: "DELETE" });
      toast.success("Removed from suppression list.");
      await loadSuppressions();
      await loadWorkspace();
    } catch {}
  }

  if (loading) {
    return (
      <Card className="p-16 text-center text-sm text-ink-muted">
        <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-primary-500" />
        Loading Marketing workspace...
      </Card>
    );
  }

  if (!canView || isClientUser) {
    return (
      <Card className="p-12 text-center">
        <p className="text-sm font-bold text-ink">Access Restricted</p>
        <p className="mt-1 text-xs text-ink-muted">
          You need Marketing view permission to access email campaigns.
        </p>
      </Card>
    );
  }

  if (errorMsg || !workspace) {
    return (
      <Card className="p-10 text-center">
        <p className="text-sm font-bold text-rose-600">{errorMsg || "Unable to load Marketing module."}</p>
        <Button type="button" variant="secondary" size="sm" className="mt-4" onClick={() => loadWorkspace()}>
          Retry
        </Button>
      </Card>
    );
  }

  const orgName = workspace.organization.name;
  const hasTemplates = workspace.has_templates;

  return (
    <div className="flex flex-col gap-5">
      {/* Top Organization Context & SMTP Status Bar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-4 border border-border">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600 border border-primary-100">
            <Mail className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-extrabold text-ink">{orgName} — Email Marketing</h1>
              {hasTemplates ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                  <CheckCircle2 className="h-3 w-3" /> {workspace.templates.length} Template(s) Active
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-300 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                  <AlertTriangle className="h-3 w-3" /> No Template Configured
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-ink-muted truncate">
              {workspace.smtp.configured ? (
                <>
                  SMTP: <span className="font-semibold text-ink">{workspace.smtp.smtp_host}:{workspace.smtp.smtp_port}</span>
                  {" · "}Sender:{" "}
                  <span className="font-semibold text-ink">
                    {workspace.smtp.from_name} &lt;{workspace.smtp.from_email}&gt;
                  </span>
                </>
              ) : (
                <span className="text-amber-700 font-semibold">
                  SMTP credentials not configured for {orgName}.{" "}
                  <Link href="/settings?tab=email" className="underline text-primary-600">
                    Configure in Settings
                  </Link>
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSubmit && workspace.smtp.configured && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={smtpChecking}
              onClick={handleVerifySmtp}
            >
              Verify SMTP
            </Button>
          )}
          {canSubmit && (hasTemplates || customHtml.trim().length > 0) && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setTestModalOpen(true)}
            >
              <Send className="h-3.5 w-3.5" /> Send Test Email
            </Button>
          )}
          {canAdd && (
            <Button type="button" variant="primary" size="sm" onClick={() => openUploadModal()}>
              <Upload className="h-3.5 w-3.5" /> Add HTML Template
            </Button>
          )}
        </div>
      </Card>

      {smtpResult && (
        <div
          className={clsx(
            "rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2",
            smtpResult.ok
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          )}
        >
          <span>{smtpResult.text}</span>
          <button type="button" onClick={() => setSmtpResult(null)} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {analyticsCampaign ? (
        <CampaignAnalyticsModal
          campaign={analyticsCampaign}
          backLabel={tab === "dashboard" ? "Dashboard" : "Campaigns"}
          canSubmit={canSubmit}
          canAdd={canAdd}
          onClose={() => setAnalyticsCampaign(null)}
          onRequestRerun={(c, seg) => {
            setAnalyticsCampaign(null);
            openRerunModal(c, seg);
          }}
          onGroupCreated={loadWorkspace}
        />
      ) : (
        <>
          {/* Navigation Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-border bg-white p-1 shadow-2xs flex-wrap">
          {(
            [
              { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
              { id: "send", label: "Send Campaign", icon: Send },
              {
                id: "leads",
                label: `Leads Book (${workspace.leads_count ?? 0})`,
                icon: FileSpreadsheet,
              },
              { id: "templates", label: `Templates (${tplTotalCount || workspace.templates.length})`, icon: FileCode2 },
              { id: "campaigns", label: `Campaigns (${campaignTotalCount})`, icon: History },
              { id: "automations", label: "Auto-Replies", icon: Zap },
              { id: "suppressions", label: `Opt-Out List (${supTotalCount})`, icon: Ban },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={clsx(
                  "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer",
                  tab === item.id ? "bg-primary-500 text-white shadow-xs" : "text-ink-muted hover:text-ink"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            loadWorkspace();
            loadCampaigns();
            loadTemplatesPage();
            loadSuppressions();
            setRefreshTick((n) => n + 1);
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* TAB 0: MARKETING EXECUTIVE DASHBOARD */}
      {tab === "dashboard" && (
        <MarketingDashboardTab
          orgName={orgName}
          refreshSignal={refreshTick}
          onNavigateTab={setTab}
          onOpenCampaignAnalytics={openCampaignAnalytics}
        />
      )}

      {/* TAB 1: SEND CAMPAIGN (OR EMPTY TEMPLATE PROMPT FOR ANANTA) */}
      {tab === "send" && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Column: Campaign Settings & Audience */}
            <div className="lg:col-span-6 flex flex-col gap-4">
              <Card className="p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-ink">1. Email Content &amp; Details</h2>
                  <div className="inline-flex rounded-lg border border-border bg-surface-sunken/50 p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setContentMode("template")}
                      className={clsx(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors cursor-pointer",
                        contentMode === "template"
                          ? "bg-white text-primary-600 shadow-2xs"
                          : "text-ink-muted hover:text-ink"
                      )}
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      Saved Templates {hasTemplates ? `(${workspace.templates.length})` : ""}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContentMode("custom");
                        if (!customHtml.trim()) {
                          setCustomModalOpen(true);
                        }
                      }}
                      className={clsx(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors cursor-pointer",
                        contentMode === "custom"
                          ? "bg-white text-primary-600 shadow-2xs"
                          : "text-ink-muted hover:text-ink"
                      )}
                    >
                      <PenLine className="h-3.5 w-3.5" />
                      Write Custom Mail
                    </button>
                  </div>
                </div>

                {contentMode === "template" ? (
                  !hasTemplates ? (
                    <div className="rounded-xl border border-dashed border-border bg-surface-sunken/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-ink">No saved HTML templates for {orgName}</p>
                        <p className="mt-0.5 text-[11px] text-ink-muted">
                          Upload an <code className="font-mono">.html</code> template or compose a custom email directly.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canAdd && (
                          <Button type="button" variant="secondary" size="sm" onClick={() => openUploadModal()}>
                            <Upload className="h-3.5 w-3.5" /> Upload Template
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setContentMode("custom");
                            setCustomModalOpen(true);
                          }}
                        >
                          <PenLine className="h-3.5 w-3.5" /> Write Custom Mail
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div ref={tplDropdownRef} className="relative">
                        <label className="block text-xs font-semibold text-ink-muted mb-1">
                          HTML Template
                        </label>
                        <button
                          type="button"
                          onClick={() => setTplDropdownOpen((o) => !o)}
                          aria-expanded={tplDropdownOpen}
                          className={clsx(
                            "h-9 w-full rounded-lg border bg-white px-3 text-left text-xs font-semibold text-ink flex items-center justify-between gap-2 transition-colors cursor-pointer",
                            tplDropdownOpen
                              ? "border-primary-500 ring-2 ring-primary-500/20"
                              : "border-border hover:border-border-strong"
                          )}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <FileCode2 className="h-3.5 w-3.5 text-primary-600 shrink-0" />
                            <span className="truncate">
                              {activeTemplate ? activeTemplate.name : "Select HTML template..."}
                            </span>
                          </span>
                          <ChevronDown
                            className={clsx(
                              "h-3.5 w-3.5 text-ink-faint shrink-0 transition-transform",
                              tplDropdownOpen && "rotate-180"
                            )}
                          />
                        </button>

                        {tplDropdownOpen && (
                          <div className="absolute left-0 right-0 z-30 mt-1.5 rounded-xl border border-border bg-white shadow-xl overflow-hidden">
                            {workspace.templates.length > 4 && (
                              <div className="border-b border-border/70 p-2 bg-surface-sunken/30">
                                <div className="relative">
                                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                                  <input
                                    type="text"
                                    value={tplDropdownSearch}
                                    onChange={(e) => setTplDropdownSearch(e.target.value)}
                                    placeholder="Search templates..."
                                    className="h-8 w-full rounded-lg border border-border bg-white pl-8 pr-2.5 text-xs text-ink outline-none focus:border-primary-500"
                                  />
                                </div>
                              </div>
                            )}

                            <div className="max-h-60 overflow-y-auto divide-y divide-border/50">
                              {dropdownFilteredTemplates.length === 0 ? (
                                <p className="px-3 py-4 text-center text-xs text-ink-faint">
                                  No templates match "{tplDropdownSearch}".
                                </p>
                              ) : (
                                dropdownFilteredTemplates.map((t) => {
                                  const selected = t.id === activeTemplate?.id;
                                  return (
                                    <button
                                      key={t.id}
                                      type="button"
                                      onClick={() => {
                                        setSelectedTemplateId(t.id);
                                        setContentMode("template");
                                        if (t.default_subject) setSubject(t.default_subject);
                                        setTplDropdownOpen(false);
                                        setTplDropdownSearch("");
                                      }}
                                      className={clsx(
                                        "w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer",
                                        selected ? "bg-primary-50/70" : "hover:bg-surface-hover"
                                      )}
                                    >
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className="text-xs font-bold text-ink truncate">{t.name}</span>
                                          {t.is_default && (
                                            <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-700 shrink-0">
                                              Default
                                            </span>
                                          )}
                                        </div>
                                        <p className="font-mono text-[10.5px] text-ink-faint truncate">
                                          {t.file_name}
                                        </p>
                                      </div>
                                      {selected && <Check className="h-3.5 w-3.5 text-primary-600 shrink-0" />}
                                    </button>
                                  );
                                })
                              )}
                            </div>

                            <div className="border-t border-border bg-surface-sunken/30 p-1.5 flex items-center justify-between gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setTplDropdownOpen(false);
                                  setTplDropdownSearch("");
                                  setContentMode("custom");
                                  setCustomModalOpen(true);
                                }}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold text-primary-600 hover:bg-primary-50 cursor-pointer"
                              >
                                <PenLine className="h-3.5 w-3.5" /> + Write Custom Mail...
                              </button>
                              {canAdd && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTplDropdownOpen(false);
                                    openUploadModal();
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold text-ink-muted hover:bg-surface-hover cursor-pointer"
                                  title="Upload new .html file"
                                >
                                  <Upload className="h-3 w-3" /> Upload
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-ink-muted mb-1">
                          Campaign Label
                        </label>
                        <input
                          type="text"
                          value={campaignName}
                          onChange={(e) => setCampaignName(e.target.value)}
                          placeholder="e.g. December Export Outreach"
                          className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                        />
                      </div>
                    </div>
                  )
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="rounded-xl border border-primary-200 bg-primary-50/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-ink flex items-center gap-1.5">
                          <PenLine className="h-3.5 w-3.5 text-primary-600" />
                          {customHtml.trim() ? "Custom Email Content Ready" : "Custom Email Composer"}
                        </p>
                        <p className="text-[11px] text-ink-muted truncate">
                          {customHtml.trim()
                            ? `${customHtml.replace(/<[^>]+>/g, " ").trim().slice(0, 80) || "HTML body ready"}...`
                            : "Compose a rich custom email with merge tags, tracked CTA buttons, or raw HTML."}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant={customHtml.trim() ? "secondary" : "primary"}
                        size="sm"
                        onClick={() => setCustomModalOpen(true)}
                      >
                        <PenLine className="h-3.5 w-3.5" />
                        {customHtml.trim() ? "Edit Mail Content" : "Open Composer"}
                      </Button>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-ink-muted mb-1">
                        Campaign Label
                      </label>
                      <input
                        type="text"
                        value={campaignName}
                        onChange={(e) => setCampaignName(e.target.value)}
                        placeholder="e.g. Quick Custom Product Announcement"
                        className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                      />
                    </div>
                  </div>
                )}

                  <div>
                    <label className="block text-xs font-semibold text-ink-muted mb-1">
                      Email Subject *
                    </label>
                    <input
                      type="text"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Enter email subject line..."
                      className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-ink"
                    />
                  </div>

                  {/* Collapsible Advanced Delivery Options */}
                  <div className="rounded-lg border border-border bg-surface-sunken/25 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedDelivery((v) => !v)}
                      className="flex w-full items-center justify-between text-xs font-bold text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <span>
                        Advanced Delivery Options (Reply-To, Delay: {delaySeconds}s, {disableCc ? "No CC" : "CC/BCC Set"})
                      </span>
                      {showAdvancedDelivery ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </button>

                    {showAdvancedDelivery && (
                      <div className="mt-3 pt-3 border-t border-border/60 flex flex-col gap-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-ink-muted mb-1">
                              Reply-To Email
                            </label>
                            <input
                              type="email"
                              value={replyTo}
                              onChange={(e) => setReplyTo(e.target.value)}
                              placeholder={workspace.smtp.reply_to || "sales@..."}
                              className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-ink-muted mb-1">
                              Delay Between Mails (s)
                            </label>
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max="60"
                              value={delaySeconds}
                              onChange={(e) => setDelaySeconds(e.target.value)}
                              className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                            />
                          </div>
                          <div className="flex items-end pb-1">
                            <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                              <input
                                type="checkbox"
                                checked={disableCc}
                                onChange={(e) => setDisableCc(e.target.checked)}
                                className="h-4 w-4 accent-[var(--color-primary-500)]"
                              />
                              No CC (--no-cc)
                            </label>
                          </div>
                        </div>

                        {!disableCc && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-semibold text-ink-muted mb-1">
                                CC Emails (comma-separated)
                              </label>
                              <input
                                type="text"
                                value={ccEmails}
                                onChange={(e) => setCcEmails(e.target.value)}
                                placeholder="sales@..."
                                className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-ink-muted mb-1">
                                BCC Emails (comma-separated)
                              </label>
                              <input
                                type="text"
                                value={bccEmails}
                                onChange={(e) => setBccEmails(e.target.value)}
                                placeholder="archive@..."
                                className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Attachment */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-sunken/30 px-3 py-2">
                    <div className="flex items-center gap-2 text-xs text-ink-muted truncate">
                      <Paperclip className="h-3.5 w-3.5 shrink-0" />
                      {attachmentFile ? (
                        <span className="font-semibold text-ink truncate">
                          {attachmentFile.name} ({(attachmentFile.size / 1024).toFixed(1)} KB)
                        </span>
                      ) : (
                        <span>Optional attachment (Catalog / Brochure PDF)</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={attachInputRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                      />
                      {attachmentFile && (
                        <button
                          type="button"
                          onClick={() => setAttachmentFile(null)}
                          className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => attachInputRef.current?.click()}
                      >
                        Choose File
                      </Button>
                    </div>
                  </div>

                  {/* Email Tracking Options */}
                  <div className="rounded-lg border border-border bg-surface-sunken/30 px-3 py-2.5 flex flex-wrap items-center gap-4 text-xs">
                    <span className="font-bold text-ink">Tracking:</span>
                    <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-ink">
                      <input
                        type="checkbox"
                        checked={trackOpens}
                        onChange={(e) => setTrackOpens(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                      />
                      Track Opens (1x1 Pixel)
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-ink">
                      <input
                        type="checkbox"
                        checked={trackClicks}
                        onChange={(e) => setTrackClicks(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                      />
                      Track Link Clicks
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-ink">
                      <input
                        type="checkbox"
                        checked={includeUnsubscribe}
                        onChange={(e) => setIncludeUnsubscribe(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                      />
                      Include Unsubscribe Link
                    </label>
                  </div>
                </Card>

                {/* Audience Card */}
                <Card className="p-5 flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-ink">2. Select Recipients</h2>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-primary-50 border border-primary-100 px-2.5 py-0.5 text-xs font-bold text-primary-700">
                        ~{estimatedRecipientsCount} recipient(s)
                      </span>
                      {estimatedRecipientsCount > 0 && (
                        <button
                          type="button"
                          onClick={openRecipientsPreview}
                          title="View selected contacts"
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-white px-2.5 py-0.5 text-xs font-semibold text-ink hover:bg-surface-hover cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5 text-primary-600" />
                          <span>View</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Excel Leads Book Selector */}
                  <div className="rounded-xl border border-border bg-primary-50/25 p-3.5 flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-extrabold text-ink">
                        <FileSpreadsheet className="h-4 w-4 text-primary-600" />
                        <span>Excel Leads Book ({workspace.leads_count ?? 0} total)</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab("leads")}
                        className="text-xs font-bold text-primary-600 hover:underline cursor-pointer"
                      >
                        Open / Upload Excel →
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLeadTargetMode("none")}
                        className={clsx(
                          "rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer",
                          leadTargetMode === "none"
                            ? "bg-primary-500 border-primary-500 text-white"
                            : "bg-white border-border text-ink-muted hover:text-ink"
                        )}
                      >
                        None
                      </button>
                      {(workspace.leads_count ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setLeadTargetMode("all");
                            setScopeLeadsPreview([]);
                          }}
                          className={clsx(
                            "rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer",
                            leadTargetMode === "all"
                              ? "bg-primary-500 border-primary-500 text-white"
                              : "bg-white border-border text-ink hover:bg-surface-hover"
                          )}
                        >
                          All Active Leads ({effectiveAllLeadsCount})
                        </button>
                      )}
                      {selectedBookLeads.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setLeadTargetMode("selected")}
                          className={clsx(
                            "rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer",
                            leadTargetMode === "selected"
                              ? "bg-primary-500 border-primary-500 text-white"
                              : "bg-white border-border text-ink hover:bg-surface-hover"
                          )}
                        >
                          Selected Bulk ({selectedBookLeads.length})
                        </button>
                      )}
                      {(workspace.lead_lists || []).map((ll) => {
                        const isThis =
                          leadTargetMode === "filtered" && leadFilterConfig.listName === ll.list_name;
                        return (
                          <button
                            key={ll.list_name}
                            type="button"
                            onClick={() => {
                              setLeadTargetMode("filtered");
                              setScopeLeadsPreview([]);
                              setLeadFilterConfig({
                                listName: ll.list_name,
                                sendStatus: "",
                                search: "",
                                estimatedCount: ll.count,
                              });
                            }}
                            className={clsx(
                              "rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer",
                              isThis
                                ? "bg-primary-500 border-primary-500 text-white"
                                : "bg-white border-border text-ink hover:bg-surface-hover"
                            )}
                          >
                            {ll.list_name || "Imported"} ({isThis ? effectiveFilteredLeadsCount : ll.count})
                          </button>
                        );
                      })}
                    </div>

                    {leadTargetMode === "selected" && selectedBookLeads.length > 0 && (
                      <div className="flex items-center justify-between gap-2 text-[11.5px] text-ink-muted bg-white rounded-lg border border-border px-2.5 py-1.5">
                        <span className="truncate">
                          {selectedBookLeads
                            .slice(0, 3)
                            .map((l) => l.name || l.email)
                            .join(", ")}
                          {selectedBookLeads.length > 3 ? ` +${selectedBookLeads.length - 3} more` : ""}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={openRecipientsPreview}
                            title="View selected contacts"
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-sunken/40 px-2 py-0.5 text-[11px] font-semibold text-ink hover:bg-surface-hover cursor-pointer"
                          >
                            <Eye className="h-3 w-3 text-primary-600" /> View
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBookLeads([]);
                              setLeadTargetMode("none");
                            }}
                            className="text-rose-600 font-semibold hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                    )}
                    {(leadTargetMode === "all" || leadTargetMode === "filtered") && (
                      <div className="flex items-center justify-between gap-2 text-[11.5px] text-primary-700 font-semibold bg-white rounded-lg border border-border px-2.5 py-1.5">
                        <span className="truncate">
                          {leadTargetMode === "all"
                            ? `Targeting ${effectiveAllLeadsCount} active leads${
                                excludedLeadCount > 0 ? ` (${excludedLeadCount} excluded)` : ""
                              }`
                            : `Targeting list: ${leadFilterConfig.listName || "Filtered"}${
                                leadFilterConfig.sendStatus ? ` (${leadFilterConfig.sendStatus})` : ""
                              } — ${effectiveFilteredLeadsCount} contact(s)${
                                excludedLeadCount > 0 ? ` (${excludedLeadCount} excluded)` : ""
                              }`}
                        </span>
                        <button
                          type="button"
                          onClick={openRecipientsPreview}
                          title="Preview contacts in this selection"
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-sunken/40 px-2 py-0.5 text-[11px] font-semibold text-ink hover:bg-surface-hover shrink-0 cursor-pointer"
                        >
                          <Eye className="h-3 w-3 text-primary-600" /> View
                        </button>
                      </div>
                    )}
                    {/* Saved Lead Groups Multi-Select Chips */}
                    {(workspace.lead_groups || []).length > 0 && (
                      <div className="border-t border-primary-100 pt-2">
                        <p className="text-[10.5px] font-bold uppercase text-ink-faint mb-1.5 inline-flex items-center gap-1">
                          <Layers className="h-3 w-3" /> Saved Lead Groups:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {(workspace.lead_groups || []).map((lg) => {
                            const active = selectedLeadGroupIds.includes(lg.id);
                            return (
                              <button
                                key={lg.id}
                                type="button"
                                onClick={() =>
                                  setSelectedLeadGroupIds((prev) =>
                                    active ? prev.filter((id) => id !== lg.id) : [...prev, lg.id]
                                  )
                                }
                                className={clsx(
                                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold cursor-pointer transition-colors",
                                  active
                                    ? "bg-primary-500 border-primary-500 text-white"
                                    : "bg-white border-border text-ink hover:bg-surface-hover"
                                )}
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: active ? "#fff" : lg.color || "#881337" }}
                                />
                                {lg.name} ({lg.leads_count})
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Client Groups */}
                  {workspace.client_groups.length > 0 && (
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint mb-1.5">
                        CRM Client Groups
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {workspace.client_groups.map((g) => {
                          const active = selectedGroupIds.includes(g.id);
                          return (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() =>
                                setSelectedGroupIds((prev) =>
                                  prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                                )
                              }
                              className={clsx(
                                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors",
                                active
                                  ? "bg-primary-500 border-primary-500 text-white"
                                  : "bg-white border-border text-ink hover:bg-surface-hover"
                              )}
                            >
                              <Users className="h-3 w-3" />
                              {g.name} ({g.client_ids.length})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Optional CRM Clients Picker (only rendered when CRM clients with email exist) */}
                  {workspace.clients.length > 0 && (
                    <div className="rounded-xl border border-border bg-surface-sunken/20 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setShowCrmClientsDrawer((v) => !v)}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-bold text-ink hover:bg-surface-hover/60 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Users className="h-3.5 w-3.5 text-primary-600" />
                          CRM Clients with Email ({selectedClientIds.length} / {workspace.clients.length} selected)
                        </span>
                        {showCrmClientsDrawer ? (
                          <ChevronDown className="h-3.5 w-3.5 text-ink-faint" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-ink-faint" />
                        )}
                      </button>

                      {showCrmClientsDrawer && (
                        <div className="border-t border-border p-3 bg-white flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="relative flex-1">
                              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                              <input
                                type="text"
                                value={clientSearch}
                                onChange={(e) => {
                                  setClientSearch(e.target.value);
                                  setClientPickerPage(1);
                                }}
                                placeholder="Search CRM clients by name, company, or email..."
                                className="h-8 w-full rounded-lg border border-border bg-white pl-8 pr-3 text-xs text-ink"
                              />
                            </div>
                            <div className="flex items-center gap-2 text-xs shrink-0">
                              <button
                                type="button"
                                onClick={() => setSelectedClientIds(filteredClients.map((c) => c.id))}
                                className="font-semibold text-primary-600 hover:underline cursor-pointer"
                              >
                                Select all
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedClientIds([])}
                                className="font-semibold text-ink-muted hover:underline cursor-pointer"
                              >
                                Clear
                              </button>
                            </div>
                          </div>

                          <div className="rounded-lg border border-border bg-white overflow-hidden">
                            <div className="max-h-44 overflow-y-auto divide-y divide-border/60">
                              {filteredClients.length === 0 ? (
                                <p className="p-3 text-center text-xs text-ink-faint">No matching CRM clients.</p>
                              ) : (
                                filteredClients
                                  .slice((clientPickerPage - 1) * 20, clientPickerPage * 20)
                                  .map((c) => {
                                    const checked = selectedClientIds.includes(c.id);
                                    return (
                                      <label
                                        key={c.id}
                                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-surface-hover cursor-pointer"
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() =>
                                              setSelectedClientIds((prev) =>
                                                checked ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                                              )
                                            }
                                            className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                                          />
                                          <span className="font-semibold text-ink truncate">{c.client_name}</span>
                                          {c.company_name && (
                                            <span className="text-ink-faint truncate">({c.company_name})</span>
                                          )}
                                        </div>
                                        <span className="font-mono text-[11px] text-ink-muted shrink-0">
                                          {c.email}
                                        </span>
                                      </label>
                                    );
                                  })
                              )}
                            </div>
                            {filteredClients.length > 20 && (
                              <Pagination
                                count={filteredClients.length}
                                page={clientPickerPage}
                                pageSize={20}
                                onPageChange={setClientPickerPage}
                                itemName="clients"
                              />
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Manual Email Chips & Tracked Attribution */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label className="block text-xs font-semibold text-ink-muted">
                        Manual / Quick-Add Emails ({manualEmailList.length})
                      </label>
                      <button
                        type="button"
                        onClick={() => setTab("leads")}
                        className="text-[11px] font-semibold text-primary-600 hover:underline cursor-pointer"
                      >
                        Need Excel/CSV import? Use Leads Book →
                      </button>
                    </div>
                    <div className="rounded-xl border border-border bg-white p-2.5 flex flex-col gap-2 focus-within:border-primary-500 focus-within:ring-2 focus-within:ring-primary-500/15 transition-all">
                      {manualEmailList.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                          {manualEmailList.map((email) => {
                            const domain = email.split("@")[1] || "";
                            const isSup = suppressedEmailSet.has(email);
                            const isBlk = blockedDomainSet.has(domain);
                            const flagged = isSup || isBlk;
                            return (
                              <span
                                key={email}
                                title={
                                  isSup
                                    ? "In Opt-Out / Suppression list — will be skipped automatically on send"
                                    : isBlk
                                      ? "Domain is in Restricted Domains — will be pre-skipped on send"
                                      : email
                                }
                                className={clsx(
                                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-mono font-semibold",
                                  flagged
                                    ? "bg-amber-50 border-amber-300 text-amber-800"
                                    : "bg-primary-50 border-primary-200 text-primary-800"
                                )}
                              >
                                {flagged ? (
                                  <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                                ) : (
                                  <Mail className="h-3 w-3 text-primary-600 shrink-0" />
                                )}
                                <span>{email}</span>
                                <button
                                  type="button"
                                  onClick={() => removeManualEmail(email)}
                                  className="ml-0.5 rounded-full p-0.5 hover:bg-black/10 cursor-pointer"
                                  title={`Remove ${email}`}
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}
                      <input
                        type="text"
                        value={manualEmailInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (/[,;\n\r]/.test(val)) {
                            addManualEmailsFromText(val);
                            setManualEmailInput("");
                          } else {
                            setManualEmailInput(val);
                          }
                        }}
                        onPaste={(e) => {
                          const text = e.clipboardData.getData("text");
                          if (text && (/[\r\n,;\s]/.test(text) || text.includes("@"))) {
                            e.preventDefault();
                            addManualEmailsFromText(text);
                            setManualEmailInput("");
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === ",") {
                            if (manualEmailInput.trim()) {
                              e.preventDefault();
                              if (addManualEmailsFromText(manualEmailInput)) {
                                setManualEmailInput("");
                              }
                            }
                          } else if (e.key === "Backspace" && !manualEmailInput && manualEmailList.length > 0) {
                            removeManualEmail(manualEmailList[manualEmailList.length - 1]);
                          }
                        }}
                        onBlur={() => {
                          if (manualEmailInput.trim() && addManualEmailsFromText(manualEmailInput)) {
                            setManualEmailInput("");
                          }
                        }}
                        placeholder="Type email or paste comma/line-separated list, press Enter..."
                        className="h-7 w-full bg-transparent text-xs font-mono text-ink outline-none placeholder:text-ink-faint"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px]">
                        <label className="inline-flex items-center gap-1.5 font-semibold text-ink-muted cursor-pointer">
                          <input
                            type="checkbox"
                            checked={saveManualToLeads}
                            onChange={(e) => setSaveManualToLeads(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                          />
                          <span>Save &amp; track in Leads Book (&quot;Manual Quick Sends&quot;)</span>
                        </label>
                        {manualEmailList.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setManualEmails("");
                              setManualEmailInput("");
                            }}
                            className="font-semibold text-rose-600 hover:underline cursor-pointer"
                          >
                            Clear all
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {canAdd && (
                    <div className="rounded-lg border border-border bg-surface-sunken/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <label className="flex items-center gap-2 font-semibold text-ink cursor-pointer">
                        <input
                          type="checkbox"
                          checked={scheduleSend}
                          onChange={(e) => setScheduleSend(e.target.checked)}
                          className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                        />
                        <Calendar className="h-3.5 w-3.5 text-primary-600" />
                        Schedule Campaign for Later
                      </label>
                      {scheduleSend && (
                        <input
                          type="datetime-local"
                          value={scheduledFor}
                          onChange={(e) => setScheduledFor(e.target.value)}
                          className="h-8 rounded-lg border border-border bg-white px-2.5 text-xs"
                        />
                      )}
                    </div>
                  )}

                  {/* Launch Buttons */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border">
                    <span className="text-[11.5px] text-ink-muted">
                      Est. send duration:{" "}
                      <strong>
                        ~{Math.ceil(estimatedRecipientsCount * (parseFloat(delaySeconds || "2") || 0))}s
                      </strong>
                    </span>
                    <div className="flex items-center gap-2">
                      {canAdd && (
                        <Button
                          type="button"
                          variant="secondary"
                          loading={launching}
                          disabled={
                            estimatedRecipientsCount === 0 &&
                            !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(manualEmailInput.trim())
                          }
                          onClick={() => handleCreateCampaign(false, false)}
                        >
                          Save Draft
                        </Button>
                      )}
                      {scheduleSend && canSubmit && (
                        <Button
                          type="button"
                          variant="secondary"
                          loading={launching}
                          disabled={
                            (estimatedRecipientsCount === 0 &&
                              !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(manualEmailInput.trim())) ||
                            !scheduledFor
                          }
                          onClick={() => handleCreateCampaign(false, true)}
                        >
                          <Calendar className="h-3.5 w-3.5" /> Schedule
                        </Button>
                      )}
                      {canSubmit && !scheduleSend && (
                        <Button
                          type="button"
                          variant="primary"
                          loading={launching}
                          disabled={
                            (estimatedRecipientsCount === 0 &&
                              !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(manualEmailInput.trim())) ||
                            !workspace.smtp.configured
                          }
                          onClick={() => handleCreateCampaign(true, false)}
                        >
                          <Send className="h-3.5 w-3.5" /> Launch Campaign
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              </div>

              {/* Right Column: Live Template / Custom Email Preview */}
              <div className="lg:col-span-6">
                <Card className="overflow-hidden border border-border flex flex-col h-full min-h-[600px]">
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-sunken/30 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-ink truncate">
                        Live Preview — {contentMode === "custom" ? "Custom Email" : activeTemplate?.name || "No Template"}
                      </p>
                      <p className="text-[11px] text-ink-faint font-mono truncate">
                        {contentMode === "custom"
                          ? subject.trim() || "Custom HTML Compose Mode"
                          : `email_templates/${activeTemplate?.disk_relative_path || activeTemplate?.file_name || "none"}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {contentMode === "custom" && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setCustomModalOpen(true)}
                        >
                          <PenLine className="h-3 w-3" /> Edit Mail
                        </Button>
                      )}
                      <div className="flex items-center gap-1 rounded-lg border border-border bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewDevice("desktop")}
                          className={clsx(
                            "inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold cursor-pointer",
                            previewDevice === "desktop"
                              ? "bg-primary-500 text-white"
                              : "text-ink-muted hover:text-ink"
                          )}
                        >
                          <Monitor className="h-3 w-3" /> Desktop
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewDevice("mobile")}
                          className={clsx(
                            "inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold cursor-pointer",
                            previewDevice === "mobile"
                              ? "bg-primary-500 text-white"
                              : "text-ink-muted hover:text-ink"
                          )}
                        >
                          <Smartphone className="h-3 w-3" /> Mobile
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 bg-slate-100 p-4 flex justify-center overflow-auto">
                    <iframe
                      title="Email Template Preview"
                      sandbox=""
                      srcDoc={
                        contentMode === "custom"
                          ? wrapCustomHtmlForPreview(customHtml, orgName)
                          : activeTemplate?.html_content || "<p>No template HTML</p>"
                      }
                      className={clsx(
                        "bg-white rounded-lg shadow-sm border border-border transition-all h-[640px]",
                        previewDevice === "mobile" ? "w-[375px]" : "w-full"
                      )}
                    />
                  </div>
                </Card>
              </div>
            </div>
        </>
      )}

      {/* TAB 2: EXCEL LEADS BOOK */}
      {tab === "leads" && (
        <LeadsBookTab
          orgName={orgName}
          refreshSignal={refreshTick}
          hasTemplates={hasTemplates}
          smtpConfigured={workspace.smtp.configured}
          templates={workspace.templates}
          canAdd={canAdd}
          canEdit={canEdit}
          canDelete={canDelete}
          canSubmit={canSubmit}
          onRefreshWorkspace={() => loadWorkspace({ silent: true })}
          onRequestUploadTemplate={() => openUploadModal()}
          onSendSelectedLeads={(picked) => {
            setSelectedBookLeads(picked);
            setLeadTargetMode("selected");
            setTab("send");
          }}
          onSendAllOrFiltered={(opts) => {
            setLeadTargetMode(opts.scope);
            setLeadFilterConfig({
              listName: opts.listName,
              sendStatus: opts.sendStatus,
              search: opts.search,
              estimatedCount: opts.estimatedCount,
            });
            setTab("send");
          }}
        />
      )}

      {/* TAB 3: EMAIL TEMPLATES */}
      {tab === "templates" && (
        <div className="flex flex-col gap-4">
          {!hasTemplates ? (
            <Card className="p-12 text-center">
              <p className="text-sm font-bold text-ink">No HTML templates found for {orgName}.</p>
              <p className="mt-1 text-xs text-ink-muted">
                Upload an <code className="font-mono">.html</code> file and it will be saved in{" "}
                <code className="font-mono">email_templates/{workspace.organization.slug}/</code>.
              </p>
              {canAdd && (
                <Button type="button" variant="primary" size="sm" className="mt-4" onClick={() => openUploadModal()}>
                  <Plus className="h-3.5 w-3.5" /> Add Template
                </Button>
              )}
            </Card>
          ) : (
            <>
              <Card className="p-3.5 flex flex-wrap items-center justify-between gap-2 border border-border">
                <div className="text-xs font-bold text-ink">
                  Email Templates ({tplTotalCount || workspace.templates.length})
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                  <input
                    type="text"
                    value={tplSearch}
                    onChange={(e) => {
                      setTplSearch(e.target.value);
                      setTplPage(1);
                    }}
                    placeholder="Search templates..."
                    className="h-8 w-56 rounded-lg border border-border bg-white pl-8 pr-3 text-xs"
                  />
                </div>
              </Card>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {templatesRows.map((tpl) => (
                  <Card key={tpl.id} className="p-4 flex flex-col justify-between gap-3 border border-border">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-sm font-extrabold text-ink truncate">{tpl.name}</h3>
                          {tpl.is_default && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              <Star className="h-2.5 w-2.5 fill-amber-500" /> Default
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] font-mono text-primary-600 truncate">
                          email_templates/{tpl.disk_relative_path || tpl.file_name}
                        </p>
                      </div>
                    </div>
                    {tpl.default_subject && (
                      <p className="mt-2 text-xs text-ink-muted line-clamp-2">
                        <span className="font-semibold text-ink">Subject:</span> {tpl.default_subject}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setSelectedTemplateId(tpl.id);
                        if (tpl.default_subject) setSubject(tpl.default_subject);
                        setTab("send");
                      }}
                    >
                      <Send className="h-3.5 w-3.5" /> Use to Send
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setPreviewModalTpl(tpl)}
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </Button>
                    <a
                      href={`${getApiBaseUrl()}/api/marketing/templates/${tpl.id}/download/`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Button type="button" variant="secondary" size="sm">
                        <Download className="h-3.5 w-3.5" /> HTML
                      </Button>
                    </a>
                    {canEdit && !tpl.is_default && (
                      <Button type="button" variant="secondary" size="sm" onClick={() => handleSetDefault(tpl)}>
                        Set Default
                      </Button>
                    )}
                    {canEdit && (
                      <Button type="button" variant="secondary" size="sm" onClick={() => openUploadModal(tpl)}>
                        Replace / Edit
                      </Button>
                    )}
                    {canDelete && (
                      <Button type="button" variant="secondary" size="sm" onClick={() => handleDeleteTemplate(tpl)}>
                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                  </div>
                </Card>
              ))}
              </div>
              <Card className="overflow-hidden border border-border">
                <Pagination
                  count={tplTotalCount}
                  page={tplPage}
                  pageSize={12}
                  onPageChange={setTplPage}
                  itemName="templates"
                />
              </Card>
            </>
          )}
        </div>
      )}

      {/* TAB 3: CAMPAIGNS & DELIVERY LOGS */}
      {tab === "campaigns" && (
        <div className="flex flex-col gap-3">
          {/* Filter + Search + DNS Auth Check Bar */}
          <Card className="p-3.5 flex flex-wrap items-center justify-between gap-2 border border-border">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: "bulk" as const, label: "Bulk & Follow-Ups" },
                { key: "scheduled" as const, label: "Scheduled" },
                { key: "all" as const, label: "All (incl. Direct Mails)" },
              ].map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => {
                    setCampaignTypeFilter(f.key);
                    setCampaignPage(1);
                  }}
                  className={clsx(
                    "rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer",
                    campaignTypeFilter === f.key
                      ? "border-primary-500 bg-primary-500 text-white"
                      : "border-border bg-white text-ink hover:bg-surface-hover"
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                <input
                  type="text"
                  value={campaignSearch}
                  onChange={(e) => {
                    setCampaignSearch(e.target.value);
                    setCampaignPage(1);
                  }}
                  placeholder="Search campaigns..."
                  className="h-8 w-48 rounded-lg border border-border bg-white pl-8 pr-3 text-xs"
                />
              </div>
              <Button type="button" variant="secondary" size="sm" loading={dnsChecking} onClick={handleCheckDns}>
                <ShieldAlert className="h-3.5 w-3.5 text-primary-600" /> Check SPF/DKIM/DMARC
              </Button>
            </div>
          </Card>

          {dnsResult && (
            <div className="rounded-xl border border-border bg-white px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-ink">DNS ({dnsResult.domain}):</span>
                <span className={clsx("rounded px-2 py-0.5 font-bold", dnsResult.spf_ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700")}>
                  SPF: {dnsResult.spf_ok ? "PASS" : "MISSING"}
                </span>
                <span className={clsx("rounded px-2 py-0.5 font-bold", dnsResult.dkim_ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800")}>
                  DKIM: {dnsResult.dkim_ok ? "FOUND" : "NOT DETECTED"}
                </span>
                <span className={clsx("rounded px-2 py-0.5 font-bold", dnsResult.dmarc_ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800")}>
                  DMARC: {dnsResult.dmarc_ok ? "PASS" : "MISSING"}
                </span>
                {dnsResult.warnings.length > 0 && (
                  <span className="text-[11px] text-amber-800">{dnsResult.warnings[0]}</span>
                )}
              </div>
              <button type="button" onClick={() => setDnsResult(null)} className="text-ink-faint hover:text-ink">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <Card className="overflow-hidden border border-border">
            {campaigns.length === 0 ? (
              <div className="p-12 text-center text-xs text-ink-muted">
                No marketing campaigns found for {orgName}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-sunken/50 border-b border-border text-[11px] font-bold uppercase text-ink-faint">
                    <tr>
                      <th className="px-4 py-3">Campaign</th>
                      <th className="px-4 py-3">Template</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Progress &amp; Blocks</th>
                      <th className="px-4 py-3">Engagement</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {campaigns.map((camp) => {
                      const pct =
                        camp.total_recipients > 0
                          ? Math.round(
                              ((camp.sent_count + camp.failed_count + (camp.skipped_count || 0)) /
                                camp.total_recipients) *
                                100
                            )
                          : 0;
                      return (
                        <tr key={camp.id} className="hover:bg-surface-hover/50">
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-bold text-ink">{camp.name}</p>
                              {camp.campaign_type && camp.campaign_type !== "bulk" && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                                  {camp.campaign_type}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-ink-muted truncate max-w-xs">{camp.subject}</p>
                          </td>
                          <td className="px-4 py-3 text-ink-muted">{camp.template_name || "—"}</td>
                          <td className="px-4 py-3">
                            <span
                              className={clsx(
                                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold capitalize",
                                CAMPAIGN_BADGES[camp.status] || CAMPAIGN_BADGES.draft
                              )}
                            >
                              {camp.status === "sending" && <Loader2 className="h-3 w-3 animate-spin" />}
                              {camp.status}
                            </span>
                            {camp.status === "scheduled" && camp.scheduled_for && (
                              <p className="mt-0.5 text-[10px] text-ink-faint">
                                {new Date(camp.scheduled_for).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 min-w-[180px]">
                            <div className="flex items-center justify-between text-[11px] font-semibold mb-1">
                              <span className="text-emerald-700">{camp.sent_count} sent</span>
                              {camp.failed_count > 0 && (
                                <span className="text-rose-600">{camp.failed_count} failed</span>
                              )}
                              <span className="text-ink-faint">/ {camp.total_recipients}</span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-surface-sunken overflow-hidden">
                              <div className="h-full bg-primary-500 transition-all" style={{ width: `${pct}%` }} />
                            </div>
                            {((camp.policy_blocked_count || 0) > 0 || (camp.auto_replied_count || 0) > 0) && (
                              <p className="mt-1 text-[10px] text-ink-muted">
                                {(camp.policy_blocked_count || 0) > 0 ? `${camp.policy_blocked_count} not allowed ` : ""}
                                {(camp.auto_replied_count || 0) > 0 ? `· ${camp.auto_replied_count} auto-replied` : ""}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-[11px]">
                            <div className="flex flex-col gap-0.5">
                              <span className="font-semibold text-ink">
                                Opens: {camp.open_rate ?? 0}% ({camp.unique_opens_count ?? 0})
                              </span>
                              <span className="text-ink-muted">
                                Clicks: {camp.click_rate ?? 0}% ({camp.unique_clicks_count ?? 0})
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                              {canSubmit && (camp.status === "draft" || camp.status === "paused" || camp.status === "scheduled") && (
                                <Button type="button" variant="primary" size="sm" onClick={() => campaignAction(camp, "launch")}>
                                  <Play className="h-3 w-3" /> {camp.status === "paused" ? "Resume" : "Launch"}
                                </Button>
                              )}
                              {canSubmit && camp.status === "sending" && (
                                <Button type="button" variant="secondary" size="sm" onClick={() => campaignAction(camp, "pause")}>
                                  <Pause className="h-3 w-3" /> Pause
                                </Button>
                              )}
                              {canSubmit && camp.failed_count > 0 && camp.status !== "sending" && (
                                <Button type="button" variant="secondary" size="sm" onClick={() => campaignAction(camp, "retry-failed")}>
                                  <RotateCcw className="h-3 w-3" /> Retry Failed
                                </Button>
                              )}
                              {canSubmit && camp.status !== "sending" && camp.status !== "draft" && (
                                <Button type="button" variant="secondary" size="sm" onClick={() => openRerunModal(camp, "unopened")} title="Re-run or follow up on segments">
                                  <RotateCcw className="h-3 w-3 text-primary-600" /> Re-Run
                                </Button>
                              )}
                              <Button type="button" variant="secondary" size="sm" onClick={() => handleCloneIntoComposer(camp)} title="Load into Send Campaign composer">
                                <Copy className="h-3 w-3" />
                              </Button>
                              <Button type="button" variant="secondary" size="sm" onClick={() => openCampaignAnalytics(camp)}>
                                <BarChart3 className="h-3 w-3 text-primary-600" /> Analytics
                              </Button>
                              {canDelete && camp.status !== "sending" && (
                                <Button type="button" variant="secondary" size="sm" onClick={() => handleDeleteCampaign(camp)} title="Delete campaign">
                                  <Trash2 className="h-3 w-3 text-rose-600" />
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
            )}
            <Pagination
              count={campaignTotalCount}
              page={campaignPage}
              pageSize={20}
              onPageChange={setCampaignPage}
              itemName="campaigns"
            />
          </Card>
        </div>
      )}

      {/* TAB 4: SUPPRESSION / OPT-OUT LIST */}
      {tab === "suppressions" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-4 p-4 h-fit">
            <h3 className="text-sm font-extrabold text-ink mb-3">Block / Unsubscribe Email</h3>
            <form onSubmit={handleAddSuppression} className="flex flex-col gap-3">
              <input
                type="email"
                required
                value={newSuppressEmail}
                onChange={(e) => setNewSuppressEmail(e.target.value)}
                placeholder="email@domain.com"
                className="h-9 rounded-lg border border-border bg-white px-3 text-xs text-ink"
              />
              <select
                value={newSuppressReason}
                onChange={(e) => setNewSuppressReason(e.target.value as "manual" | "unsubscribed" | "bounced")}
                className="h-9 rounded-lg border border-border bg-white px-3 text-xs text-ink"
              >
                <option value="unsubscribed">Unsubscribed</option>
                <option value="bounced">Hard Bounced</option>
                <option value="manual">Manual Block</option>
              </select>
              <input
                type="text"
                value={newSuppressNotes}
                onChange={(e) => setNewSuppressNotes(e.target.value)}
                placeholder="Optional note..."
                className="h-9 rounded-lg border border-border bg-white px-3 text-xs text-ink"
              />
              <Button type="submit" variant="primary" size="sm" disabled={!canAdd && !canEdit}>
                Add to Suppression List
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8 overflow-hidden border border-border flex flex-col justify-between">
            <div>
              <div className="px-4 py-2.5 border-b border-border bg-surface-sunken/40 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink">Suppressed Emails ({supTotalCount})</span>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-ink-faint" />
                  <input
                    type="text"
                    value={supSearch}
                    onChange={(e) => {
                      setSupSearch(e.target.value);
                      setSupPage(1);
                    }}
                    placeholder="Search emails..."
                    className="h-7 w-44 rounded-md border border-border bg-white pl-7 pr-2.5 text-xs"
                  />
                </div>
              </div>
              {suppressions.length === 0 ? (
                <p className="p-10 text-center text-xs text-ink-muted">No blocked/unsubscribed emails for {orgName}.</p>
              ) : (
                <div className="divide-y divide-border">
                  {suppressions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div>
                        <p className="font-mono font-bold text-ink">{s.email}</p>
                        <p className="text-[11px] text-ink-muted capitalize">
                          {s.reason}
                          {s.notes ? ` · ${s.notes}` : ""}
                        </p>
                      </div>
                      {canDelete && (
                        <Button type="button" variant="secondary" size="sm" onClick={() => handleDeleteSuppression(s)}>
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <Pagination
              count={supTotalCount}
              page={supPage}
              pageSize={20}
              onPageChange={setSupPage}
              itemName="emails"
            />
          </Card>

          {/* Restricted / Policy-Blocked Domains Card */}
          <Card className="lg:col-span-4 p-4 h-fit">
            <h3 className="text-sm font-extrabold text-ink mb-1">Block Marketing-Restricted Domain</h3>
            <p className="text-[11px] text-ink-muted mb-3">
              Skip entire domains that disallow marketing emails automatically across future campaigns &amp; re-runs.
            </p>
            <form onSubmit={handleAddBlockedDomain} className="flex flex-col gap-3">
              <input
                type="text"
                required
                value={newBlockDomain}
                onChange={(e) => setNewBlockDomain(e.target.value)}
                placeholder="examplecorp.com"
                className="h-9 rounded-lg border border-border bg-white px-3 text-xs text-ink"
              />
              <select
                value={newBlockReason}
                onChange={(e) => setNewBlockReason(e.target.value as "policy_not_allowed" | "spam_risk" | "internal_domain" | "manual")}
                className="h-9 rounded-lg border border-border bg-white px-3 text-xs text-ink"
              >
                <option value="policy_not_allowed">Marketing Not Allowed (Policy)</option>
                <option value="spam_risk">Spam Rejection / Risk</option>
                <option value="internal_domain">Internal / Restricted Domain</option>
                <option value="manual">Manual Block</option>
              </select>
              <input
                type="text"
                value={newBlockNotes}
                onChange={(e) => setNewBlockNotes(e.target.value)}
                placeholder="Optional note..."
                className="h-9 rounded-lg border border-border bg-white px-3 text-xs text-ink"
              />
              <Button type="submit" variant="primary" size="sm" disabled={!canAdd && !canEdit}>
                Add Restricted Domain
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8 overflow-hidden border border-border flex flex-col justify-between">
            <div>
              <div className="px-4 py-2.5 border-b border-border bg-surface-sunken/40 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink">Blocked Domains ({blockTotalCount})</span>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-ink-faint" />
                  <input
                    type="text"
                    value={blockSearch}
                    onChange={(e) => {
                      setBlockSearch(e.target.value);
                      setBlockPage(1);
                    }}
                    placeholder="Search domains..."
                    className="h-7 w-44 rounded-md border border-border bg-white pl-7 pr-2.5 text-xs"
                  />
                </div>
              </div>
              {blockedDomains.length === 0 ? (
                <p className="p-10 text-center text-xs text-ink-muted">No restricted domains added for {orgName}.</p>
              ) : (
                <div className="divide-y divide-border">
                  {blockedDomains.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div>
                        <p className="font-mono font-bold text-ink">@{d.domain}</p>
                        <p className="text-[11px] text-ink-muted">
                          {d.reason.replaceAll("_", " ")}{d.notes ? ` · ${d.notes}` : ""}
                        </p>
                      </div>
                      {canDelete && (
                        <Button type="button" variant="secondary" size="sm" onClick={() => handleDeleteBlockedDomain(d)}>
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <Pagination
              count={blockTotalCount}
              page={blockPage}
              pageSize={20}
              onPageChange={setBlockPage}
              itemName="domains"
            />
          </Card>
        </div>
      )}

      {/* TAB 5: CRM AUTO-REPLIES & FOLLOW-UPS */}
      {tab === "automations" && (
        <AutomationsTab
          orgName={orgName}
          refreshSignal={refreshTick}
          templates={workspace.templates}
          canAdd={canAdd}
          canEdit={canEdit}
          canDelete={canDelete}
          canSubmit={canSubmit}
        />
      )}

      {/* MODAL: UPLOAD / EDIT HTML TEMPLATE */}
      {tplModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-lg p-5 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-extrabold text-ink">
                {editingTpl ? `Update Template: ${editingTpl.name}` : `Upload HTML Template for ${orgName}`}
              </h3>
              <button type="button" onClick={() => setTplModalOpen(false)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveTemplate} className="flex flex-col gap-3">
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Template Name *</label>
                <input
                  type="text"
                  required
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="e.g. Ananta Corporate Brochure"
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Default Email Subject</label>
                <input
                  type="text"
                  value={tplSubject}
                  onChange={(e) => setTplSubject(e.target.value)}
                  placeholder="Default subject when selecting this template..."
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">
                  HTML File (.html / .htm) {editingTpl ? "(Optional to replace)" : "*"}
                </label>
                <input
                  type="file"
                  accept=".html,.htm"
                  onChange={(e) => setTplFile(e.target.files?.[0] || null)}
                  className="w-full rounded-lg border border-border bg-surface-sunken/30 p-2 text-xs text-ink"
                />
                <p className="mt-1 text-[11px] text-ink-faint">
                  Saved cleanly under <code className="font-mono">email_templates/{workspace.organization.slug}/</code>
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={tplIsDefault}
                  onChange={(e) => setTplIsDefault(e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-primary-500)]"
                />
                Set as default template for {orgName}
              </label>
              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button type="button" variant="secondary" size="sm" onClick={() => setTplModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={savingTpl}>
                  <Upload className="h-3.5 w-3.5" /> {editingTpl ? "Save Changes" : "Upload Template"}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* MODAL: SEND TEST EMAIL */}
      {testModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-md p-5 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-extrabold text-ink">Send Test Email (--test --no-cc)</h3>
              <button type="button" onClick={() => setTestModalOpen(false)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSendTestEmail} className="flex flex-col gap-3">
              {contentMode === "custom" ? (
                <div className="rounded-lg border border-primary-200 bg-primary-50/40 px-3 py-2 text-xs">
                  <p className="font-bold text-ink flex items-center gap-1.5">
                    <PenLine className="h-3.5 w-3.5 text-primary-600" />
                    Sending current Custom Email content
                  </p>
                  <p className="text-[11px] text-ink-muted truncate mt-0.5">
                    Subject: {subject.trim() || "Test Custom Email"}
                  </p>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">
                    Select Template *
                  </label>
                  <select
                    value={activeTemplate?.id || ""}
                    onChange={(e) => {
                      const id = Number(e.target.value);
                      setSelectedTemplateId(id);
                      const chosen = workspace.templates.find((t) => t.id === id);
                      if (chosen?.default_subject) setSubject(chosen.default_subject);
                    }}
                    className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-ink"
                  >
                    {workspace.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.file_name}){t.is_default ? " — Default" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-ink-muted mb-1">Test Recipient Email *</label>
                <input
                  type="email"
                  required
                  value={testTargetEmail}
                  onChange={(e) => setTestTargetEmail(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs text-ink"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => setTestModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={sendingTest}>
                  <Send className="h-3.5 w-3.5" /> Send Test
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* MODAL: TEMPLATE PREVIEW */}
      {previewModalTpl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Card className="w-full max-w-4xl h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-4 py-3 bg-white">
              <div>
                <h3 className="text-sm font-extrabold text-ink">{previewModalTpl.name}</h3>
                <p className="text-[11px] font-mono text-ink-faint">{previewModalTpl.file_name}</p>
              </div>
              <button type="button" onClick={() => setPreviewModalTpl(null)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 p-4 overflow-auto">
              <iframe
                title={previewModalTpl.name}
                sandbox=""
                srcDoc={previewModalTpl.html_content || ""}
                className="w-full h-full bg-white rounded-lg border border-border"
              />
            </div>
          </Card>
        </div>
      )}

      {/* MODAL: VIEW SELECTED RECIPIENTS PROPERLY */}
      {recipientsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <Card className="w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5 bg-white">
              <div>
                <h3 className="text-sm font-extrabold text-ink">
                  Selected Contacts ({estimatedRecipientsCount})
                </h3>
                <p className="text-xs text-ink-muted">
                  Review all recipients included in this campaign before sending.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRecipientsModalOpen(false)}
                className="text-ink-faint hover:text-ink cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-border bg-surface-sunken/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                <input
                  type="text"
                  value={recipientsModalSearch}
                  onChange={(e) => {
                    setRecipientsModalSearch(e.target.value);
                    setRecipientsModalPage(1);
                  }}
                  placeholder="Search contacts by name, company, or email..."
                  className="h-8 w-full rounded-lg border border-border bg-white pl-8 pr-3 text-xs text-ink"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(canAdd || canEdit) &&
                  !showExcludedInModal &&
                  resolvedPreviewContacts.filter((x) => !excludedEmails.includes(x.email.toLowerCase())).length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPreviewGroupBox((v) => !v)}
                      className={clsx(
                        "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors",
                        showPreviewGroupBox
                          ? "bg-primary-500 border-primary-500 text-white"
                          : "bg-white border-border text-ink hover:bg-surface-hover"
                      )}
                    >
                      <FolderPlus className="h-3.5 w-3.5" /> Add to Group
                    </button>
                  )}
                {excludedEmails.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowExcludedInModal((v) => !v)}
                      className={clsx(
                        "rounded-md border px-2 py-1 text-[11px] font-semibold cursor-pointer",
                        showExcludedInModal
                          ? "bg-amber-100 border-amber-300 text-amber-900"
                          : "bg-white border-amber-300 text-amber-800 hover:bg-amber-50"
                      )}
                    >
                      {showExcludedInModal
                        ? `Back to Included`
                        : `Excluded (${excludedEmails.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExcludedEmails([]);
                        setShowExcludedInModal(false);
                      }}
                      className="text-[11px] font-semibold text-primary-600 hover:underline cursor-pointer"
                    >
                      Restore all
                    </button>
                  </>
                )}
                <span className="text-[11px] font-semibold text-ink-muted">
                  Ready: {estimatedRecipientsCount}
                </span>
              </div>
            </div>

            {showPreviewGroupBox && !showExcludedInModal && (
              <div className="border-b border-border bg-primary-50/35 px-4 py-3 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-ink flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-primary-600" />
                      Add Contacts to Saved Group(s) (Optional)
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      Select one or more groups from the list below to save these{" "}
                      <strong>
                        {resolvedPreviewContacts.filter((x) => !excludedEmails.includes(x.email.toLowerCase())).length}
                      </strong>{" "}
                      contact(s) for future campaigns.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPreviewGroupBox(false)}
                    className="text-[11px] font-semibold text-ink-muted hover:text-ink cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                <div className="rounded-lg border border-border bg-white max-h-36 overflow-y-auto divide-y divide-border/60">
                  {(workspace.lead_groups || []).length === 0 ? (
                    <p className="px-3 py-2.5 text-xs text-ink-faint">
                      No saved groups yet. Create one below.
                    </p>
                  ) : (
                    (workspace.lead_groups || []).map((lg) => {
                      const checked = previewTargetGroupIds.includes(lg.id);
                      return (
                        <label
                          key={lg.id}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-surface-hover cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setPreviewTargetGroupIds((prev) =>
                                  checked ? prev.filter((id) => id !== lg.id) : [...prev, lg.id]
                                )
                              }
                              className="h-3.5 w-3.5 accent-[var(--color-primary-500)]"
                            />
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: lg.color || "#881337" }}
                            />
                            <span className="font-semibold text-ink truncate">{lg.name}</span>
                          </div>
                          <span className="text-[11px] text-ink-faint shrink-0">
                            {lg.leads_count} lead{lg.leads_count === 1 ? "" : "s"}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                    <input
                      type="text"
                      value={quickGroupName}
                      onChange={(e) => setQuickGroupName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleQuickCreatePreviewGroup();
                        }
                      }}
                      placeholder="Optional: type new group name..."
                      className="h-8 flex-1 rounded-lg border border-border bg-white px-2.5 text-xs text-ink"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={creatingQuickGroup}
                      disabled={!quickGroupName.trim()}
                      onClick={handleQuickCreatePreviewGroup}
                    >
                      <Plus className="h-3 w-3" /> New Group
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setPreviewTargetGroupIds([])}
                      disabled={previewTargetGroupIds.length === 0}
                    >
                      Clear
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      loading={assigningPreviewGroups}
                      disabled={previewTargetGroupIds.length === 0}
                      onClick={handleAssignPreviewContactsToGroups}
                    >
                      <Check className="h-3.5 w-3.5" /> Add to Selected ({previewTargetGroupIds.length})
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto">
              {scopeLeadsLoading ? (
                <div className="p-12 text-center text-xs text-ink-muted">
                  <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-primary-500" />
                  Loading matching leads...
                </div>
              ) : showExcludedInModal ? (
                excludedEmails.length === 0 ? (
                  <p className="p-10 text-center text-xs text-ink-muted">No contacts excluded.</p>
                ) : (
                  <div className="divide-y divide-border bg-white">
                    {excludedEmails.map((em) => (
                      <div key={em} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                        <div>
                          <p className="font-mono font-semibold text-ink">{em}</p>
                          <p className="text-[11px] text-amber-700">Excluded from this campaign</p>
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setExcludedEmails((prev) => prev.filter((x) => x !== em))
                          }
                        >
                          Include Back
                        </Button>
                      </div>
                    ))}
                  </div>
                )
              ) : resolvedPreviewContacts.filter((x) => !excludedEmails.includes(x.email.toLowerCase())).length === 0 ? (
                <p className="p-10 text-center text-xs text-ink-muted">No matching contacts selected.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-surface-sunken/90 border-b border-border text-[11px] font-bold uppercase text-ink-faint">
                    <tr>
                      <th className="px-4 py-2">Contact &amp; Email</th>
                      <th className="px-4 py-2">Company / Phone</th>
                      <th className="px-4 py-2">Source</th>
                      <th className="px-4 py-2 text-right">Exclude</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-white">
                    {resolvedPreviewContacts
                      .filter((x) => !excludedEmails.includes(x.email.toLowerCase()))
                      .slice((recipientsModalPage - 1) * 25, recipientsModalPage * 25)
                      .map((item) => {
                        const lowerEmail = item.email.toLowerCase();
                        return (
                          <tr key={item.key} className="hover:bg-surface-hover/50">
                            <td className="px-4 py-2.5">
                              <p className="font-bold text-ink">{item.name || "—"}</p>
                              <p className="font-mono text-[11px] text-primary-600">{item.email}</p>
                            </td>
                            <td className="px-4 py-2.5 text-ink-muted">
                              <p className="font-semibold text-ink">{item.company || "—"}</p>
                              {item.phone && <p className="font-mono text-[11px]">{item.phone}</p>}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="inline-block rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700">
                                {item.source}
                              </span>
                              {item.listName && (
                                <p className="mt-0.5 text-[10.5px] text-ink-faint">{item.listName}</p>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  if (item.leadId && leadTargetMode === "selected") {
                                    setSelectedBookLeads((prev) => {
                                      const next = prev.filter((l) => l.id !== item.leadId);
                                      if (next.length === 0) setLeadTargetMode("none");
                                      return next;
                                    });
                                  } else if (item.clientId) {
                                    setSelectedClientIds((prev) => prev.filter((id) => id !== item.clientId));
                                  } else {
                                    setExcludedEmails((prev) =>
                                      prev.includes(lowerEmail) ? prev : [...prev, lowerEmail]
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Exclude this contact from campaign"
                              >
                                <X className="h-3 w-3" /> Exclude
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              )}
            </div>

            {!showExcludedInModal &&
              resolvedPreviewContacts.filter((x) => !excludedEmails.includes(x.email.toLowerCase())).length > 25 && (
                <Pagination
                  count={resolvedPreviewContacts.filter((x) => !excludedEmails.includes(x.email.toLowerCase())).length}
                  page={recipientsModalPage}
                  pageSize={25}
                  onPageChange={setRecipientsModalPage}
                  itemName="contacts"
                />
              )}

            <div className="flex items-center justify-between border-t border-border bg-white px-5 py-3">
              <span className="text-xs text-ink-muted">
                Ready to send: <strong className="text-ink">{estimatedRecipientsCount}</strong> contact(s)
              </span>
              <Button type="button" variant="primary" size="sm" onClick={() => setRecipientsModalOpen(false)}>
                Done
              </Button>
            </div>
          </Card>
        </div>
      )}
        </>
      )}

      <CustomMailComposerModal
        open={customModalOpen}
        orgName={orgName}
        primaryColor={activeOrganization?.primary_color || "#881337"}
        initialSubject={subject}
        initialHtml={customHtml}
        canSaveTemplate={canAdd}
        onClose={() => setCustomModalOpen(false)}
        onApply={({ subject: nextSub, html: nextHtml }) => {
          setCustomHtml(nextHtml);
          if (nextSub.trim()) setSubject(nextSub.trim());
          setContentMode("custom");
          setCustomModalOpen(false);
        }}
        onSavedAsTemplate={async (savedTpl, nextSub) => {
          await Promise.all([loadWorkspace(), loadTemplatesPage()]);
          setSelectedTemplateId(savedTpl.id);
          setContentMode("template");
          if (nextSub.trim()) setSubject(nextSub.trim());
          setCustomModalOpen(false);
        }}
      />

      <CampaignRerunModal
        campaign={rerunCampaign}
        defaultSegment={rerunSegment}
        templates={workspace.templates}
        onClose={() => setRerunCampaign(null)}
        onSuccess={async () => {
          await loadCampaigns();
          setTab("campaigns");
        }}
      />
    </div>
  );
}
