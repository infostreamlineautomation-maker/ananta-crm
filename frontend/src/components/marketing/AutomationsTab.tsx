"use client";

import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import {
  Bell,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  Loader2,
  Mail,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { apiFetch, ApiError, Paginated } from "@/lib/api";
import {
  AutomationExecutionLogItem,
  AutomationPresetItem,
  AutomationRuleItem,
  AutomationTriggerType,
  MarketingTemplate,
} from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Pagination";
import { useToast } from "@/components/ui/Toast";

const TRIGGER_OPTIONS: { value: AutomationTriggerType; label: string; group: string }[] = [
  { value: "pending_payment", label: "Pending Payment Reminder", group: "Orders & Finance" },
  { value: "deliverable_overdue", label: "Deliverables Due / Overdue Reminder", group: "Orders & Finance" },
  { value: "order_ready", label: "Order Ready Auto-Reply", group: "Orders & Finance" },
  { value: "order_delivered", label: "Order Delivered + Review Nudge", group: "Orders & Finance" },
  { value: "client_order_received", label: "Client Portal Order Request Received", group: "Orders & Finance" },
  { value: "quotation_followup", label: "Sent Quotation Follow-Up", group: "Quotations" },
  { value: "quote_accepted", label: "Quotation Accepted Auto-Reply", group: "Quotations" },
  { value: "marketing_high_intent", label: "Marketing High-Intent Open/Click Follow-Up", group: "Marketing Engagement" },
  { value: "inbox_auto_reply", label: "Portal Inbox Unanswered Auto-Reply", group: "Inbox & WhatsApp" },
  { value: "whatsapp_inbound_keyword", label: "Inbound WhatsApp Keyword Auto-Reply", group: "Inbox & WhatsApp" },
];

const TAG_CHIPS = [
  "{client_name}",
  "{company_name}",
  "{order_no}",
  "{quote_no}",
  "{project_title}",
  "{due_amount}",
  "{grand_total}",
  "{paid_amount}",
  "{delivery_status}",
  "{portal_url}",
  "{org_name}",
];

interface AutomationsTabProps {
  orgName: string;
  refreshSignal?: number;
  templates: MarketingTemplate[];
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canSubmit: boolean;
}

export function AutomationsTab({
  orgName,
  refreshSignal = 0,
  templates,
  canAdd,
  canEdit,
  canDelete,
  canSubmit,
}: AutomationsTabProps) {
  const toast = useToast();

  const [subTab, setSubTab] = useState<"rules" | "wa_queue" | "logs">("rules");
  const [rules, setRules] = useState<AutomationRuleItem[]>([]);
  const [rulesPage, setRulesPage] = useState(1);
  const [rulesTotal, setRulesTotal] = useState(0);
  const [presets, setPresets] = useState<AutomationPresetItem[]>([]);
  const [logs, setLogs] = useState<AutomationExecutionLogItem[]>([]);
  const [logsPage, setLogsPage] = useState(1);
  const [logsTotal, setLogsTotal] = useState(0);
  const [waQueue, setWaQueue] = useState<AutomationExecutionLogItem[]>([]);
  const [waPage, setWaPage] = useState(1);
  const [waTotal, setWaTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [runningNow, setRunningNow] = useState(false);

  // Rule editor modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AutomationRuleItem | null>(null);
  const [savingRule, setSavingRule] = useState(false);

  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formActive, setFormActive] = useState(true);
  const [formTrigger, setFormTrigger] = useState<AutomationTriggerType>("pending_payment");
  const [formSendEmail, setFormSendEmail] = useState(true);
  const [formSendWa, setFormSendWa] = useState(true);
  const [formSendInbox, setFormSendInbox] = useState(false);
  const [formNotifyAdmin, setFormNotifyAdmin] = useState(false);
  const [formTemplateId, setFormTemplateId] = useState<number | null>(null);
  const [formEmailSubject, setFormEmailSubject] = useState("");
  const [formEmailBody, setFormEmailBody] = useState("");
  const [formWaMessage, setFormWaMessage] = useState("");
  const [formWaTemplateName, setFormWaTemplateName] = useState("");

  // Structured conditions stored as JSON in backend `conditions`
  const [condDaysAfter, setCondDaysAfter] = useState("3");
  const [condMinDue, setCondMinDue] = useState("1");
  const [condCooldownDays, setCondCooldownDays] = useState("5");
  const [condMaxAttempts, setCondMaxAttempts] = useState("3");
  const [condDelayMinutes, setCondDelayMinutes] = useState("15");
  const [condKeywords, setCondKeywords] = useState("price, quote, status, order");
  const [activeFieldTarget, setActiveFieldTarget] = useState<"subject" | "email" | "wa">("wa");

  // Dry-run matches preview modal
  const [previewRule, setPreviewRule] = useState<AutomationRuleItem | null>(null);
  const [previewMatches, setPreviewMatches] = useState<
    { target_type: string; target_id: number; label: string; email: string; phone: string }[]
  >([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Logs filter
  const [logStatusFilter, setLogStatusFilter] = useState("");
  const [logChannelFilter, setLogChannelFilter] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, presetsRes, queueRes, logsRes] = await Promise.all([
        apiFetch<Paginated<AutomationRuleItem> | AutomationRuleItem[]>(
          `/api/marketing/automations/?page=${rulesPage}&page_size=20`
        ),
        apiFetch<{ presets: AutomationPresetItem[] }>("/api/marketing/automations/starter-presets/"),
        apiFetch<Paginated<AutomationExecutionLogItem> | AutomationExecutionLogItem[]>(
          `/api/marketing/automations/logs/?status=queued_manual&channel=whatsapp&page=${waPage}&page_size=20`
        ),
        apiFetch<Paginated<AutomationExecutionLogItem> | AutomationExecutionLogItem[]>(
          `/api/marketing/automations/logs/?status=${encodeURIComponent(logStatusFilter)}&channel=${encodeURIComponent(logChannelFilter)}&page=${logsPage}&page_size=20`
        ),
      ]);
      const ruleList = Array.isArray(rulesRes) ? rulesRes : rulesRes.results || [];
      setRules(ruleList);
      setRulesTotal(Array.isArray(rulesRes) ? ruleList.length : rulesRes.count ?? ruleList.length);
      setPresets(presetsRes.presets || []);
      const qList = Array.isArray(queueRes) ? queueRes : queueRes.results || [];
      setWaQueue(qList);
      setWaTotal(Array.isArray(queueRes) ? qList.length : queueRes.count ?? qList.length);
      const lList = Array.isArray(logsRes) ? logsRes : logsRes.results || [];
      setLogs(lList);
      setLogsTotal(Array.isArray(logsRes) ? lList.length : logsRes.count ?? lList.length);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load automation rules.");
    } finally {
      setLoading(false);
    }
  }, [rulesPage, waPage, logsPage, logStatusFilter, logChannelFilter, toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (refreshSignal > 0) loadAll();
  }, [refreshSignal, loadAll]);

  function openNewRuleModal() {
    setEditingRule(null);
    setFormName("");
    setFormDesc("");
    setFormActive(true);
    setFormTrigger("pending_payment");
    setFormSendEmail(true);
    setFormSendWa(true);
    setFormSendInbox(false);
    setFormNotifyAdmin(false);
    setFormTemplateId(null);
    setFormEmailSubject("Friendly Payment Reminder: {order_no}");
    setFormEmailBody("Dear {client_name},\n\nThis is a reminder that {due_amount} is pending for Order {order_no}.\n\nView portal: {portal_url}\n\nThank you,\n{org_name}");
    setFormWaMessage("Hi {client_name}, gentle reminder for pending payment {due_amount} on Order {order_no}. View portal: {portal_url} - {org_name}");
    setFormWaTemplateName("");
    setCondDaysAfter("3");
    setCondMinDue("1");
    setCondCooldownDays("5");
    setCondMaxAttempts("3");
    setCondDelayMinutes("15");
    setCondKeywords("price, quote, status, order");
    setModalOpen(true);
  }

  function openEditRuleModal(r: AutomationRuleItem) {
    setEditingRule(r);
    setFormName(r.name);
    setFormDesc(r.description || "");
    setFormActive(r.is_active);
    setFormTrigger(r.trigger_type);
    setFormSendEmail(r.send_email);
    setFormSendWa(r.send_whatsapp);
    setFormSendInbox(r.send_portal_inbox);
    setFormNotifyAdmin(r.notify_admin);
    setFormTemplateId(r.email_template);
    setFormEmailSubject(r.email_subject || "");
    setFormEmailBody(r.email_body || "");
    setFormWaMessage(r.whatsapp_message || "");
    setFormWaTemplateName(r.whatsapp_meta_template_name || "");
    const c = (r.conditions || {}) as Record<string, unknown>;
    setCondDaysAfter(String(c.trigger_delay_days ?? "3"));
    setCondMinDue(String(c.min_due_amount ?? "1"));
    setCondCooldownDays(String(c.repeat_interval_days ?? "5"));
    setCondMaxAttempts(String(c.max_attempts ?? "3"));
    setCondDelayMinutes(String(c.delay_minutes ?? "15"));
    setCondKeywords(Array.isArray(c.keywords) ? c.keywords.join(", ") : String(c.keywords || ""));
    setModalOpen(true);
  }

  function buildConditionsPayload(): Record<string, unknown> {
    const num = (s: string, d: number) => {
      const n = Number(s);
      return Number.isFinite(n) ? n : d;
    };
    const payload: Record<string, unknown> = {
      repeat_interval_days: num(condCooldownDays, 5),
      max_attempts: num(condMaxAttempts, 3),
    };
    if (
      formTrigger === "pending_payment" ||
      formTrigger === "deliverable_overdue" ||
      formTrigger === "quotation_followup"
    ) {
      payload.trigger_delay_days = num(condDaysAfter, 3);
    }
    if (formTrigger === "pending_payment") {
      payload.min_due_amount = num(condMinDue, 1);
    }
    if (formTrigger === "inbox_auto_reply") {
      payload.delay_minutes = num(condDelayMinutes, 15);
    }
    if (formTrigger === "whatsapp_inbound_keyword") {
      payload.keywords = condKeywords
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
    }
    return payload;
  }

  async function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    if (!formName.trim()) {
      toast.error("Please enter a rule name.");
      return;
    }
    setSavingRule(true);
    try {
      const body = {
        name: formName.trim(),
        description: formDesc.trim(),
        is_active: formActive,
        trigger_type: formTrigger,
        send_email: formSendEmail,
        send_whatsapp: formSendWa,
        send_portal_inbox: formSendInbox,
        notify_admin: formNotifyAdmin,
        email_template: formTemplateId,
        email_subject: formEmailSubject,
        email_body: formEmailBody,
        whatsapp_message: formWaMessage,
        whatsapp_meta_template_name: formWaTemplateName.trim(),
        conditions: buildConditionsPayload(),
      };
      if (editingRule) {
        await apiFetch(`/api/marketing/automations/${editingRule.id}/`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        toast.success("Automation rule updated.");
      } else {
        await apiFetch("/api/marketing/automations/", {
          method: "POST",
          body: JSON.stringify(body),
        });
        toast.success("Automation rule created.");
      }
      setModalOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save rule.");
    } finally {
      setSavingRule(false);
    }
  }

  async function handleToggleActive(rule: AutomationRuleItem) {
    try {
      await apiFetch(`/api/marketing/automations/${rule.id}/`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: !rule.is_active }),
      });
      setRules((prev) =>
        prev.map((item) => (item.id === rule.id ? { ...item, is_active: !rule.is_active } : item))
      );
      toast.success(rule.is_active ? "Rule paused." : "Rule activated.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not toggle rule.");
    }
  }

  async function handleDeleteRule(rule: AutomationRuleItem) {
    if (!confirm(`Delete automation rule "${rule.name}"?`)) return;
    try {
      await apiFetch(`/api/marketing/automations/${rule.id}/`, { method: "DELETE" });
      toast.success("Rule deleted.");
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not delete rule.");
    }
  }

  async function handleActivatePreset(presetKey: string) {
    try {
      await apiFetch("/api/marketing/automations/activate-preset/", {
        method: "POST",
        body: JSON.stringify({ key: presetKey }),
      });
      toast.success("Starter automation rule activated!");
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not activate preset.");
    }
  }

  async function handlePreviewMatches(rule: AutomationRuleItem) {
    setPreviewRule(rule);
    setPreviewMatches([]);
    setPreviewLoading(true);
    try {
      const res = await apiFetch<{
        count: number;
        matches: { target_type: string; target_id: number; label: string; email: string; phone: string }[];
      }>(`/api/marketing/automations/${rule.id}/preview-matches/`);
      setPreviewMatches(res.matches || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not preview rule matches.");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleRunNow(ruleId?: number) {
    setRunningNow(true);
    try {
      const res = await apiFetch<{
        rules_evaluated: number;
        matched: number;
        dispatched: number;
        queued_manual: number;
        failed: number;
      }>("/api/marketing/automations/run-now/", {
        method: "POST",
        body: JSON.stringify(ruleId ? { rule_id: ruleId } : {}),
      });
      toast.success(
        `Evaluated ${res.rules_evaluated} rule(s): ${res.dispatched} sent, ${res.queued_manual} WhatsApp queued, ${res.failed} failed.`
      );
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to run automations.");
    } finally {
      setRunningNow(false);
    }
  }

  async function handleMarkManualSent(logId: number) {
    try {
      await apiFetch("/api/marketing/automations/mark-manual-sent/", {
        method: "POST",
        body: JSON.stringify({ log_id: logId }),
      });
      toast.success("Marked WhatsApp reminder as sent.");
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to mark sent.");
    }
  }

  function insertTag(tag: string) {
    if (activeFieldTarget === "subject") {
      setFormEmailSubject((prev) => `${prev}${prev ? " " : ""}${tag}`);
    } else if (activeFieldTarget === "email") {
      setFormEmailBody((prev) => `${prev}${prev ? " " : ""}${tag}`);
    } else {
      setFormWaMessage((prev) => `${prev}${prev ? " " : ""}${tag}`);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header Toolbar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3 border border-border">
        <div>
          <h2 className="text-sm font-bold text-ink flex items-center gap-2">
            <Zap className="h-4 w-4 text-primary-500" />
            CRM-Wide Auto-Replies &amp; Scheduled Follow-Ups ({orgName})
          </h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Automate Payment Reminders, Deliverable Updates, Quotation Follow-ups, Hot Lead Replies &amp; WhatsApp Nudges — with idempotent cooldown protection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={loadAll} disabled={loading}>
            <RefreshCw className={clsx("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
          </Button>
          {canSubmit && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={runningNow}
              onClick={() => handleRunNow()}
            >
              <Play className="h-3.5 w-3.5 text-emerald-600" /> Run Due Now
            </Button>
          )}
          {canAdd && (
            <Button type="button" variant="primary" size="sm" onClick={openNewRuleModal}>
              <Plus className="h-3.5 w-3.5" /> New Rule
            </Button>
          )}
        </div>
      </Card>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: "rules" as const, label: `Automation Rules (${rulesTotal})` },
          { key: "wa_queue" as const, label: `1-Click WhatsApp Queue (${waTotal})` },
          { key: "logs" as const, label: `Execution History (${logsTotal})` },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSubTab(t.key)}
            className={clsx(
              "rounded-full border px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-colors",
              subTab === t.key
                ? "bg-primary-500 border-primary-500 text-white"
                : "bg-white border-border text-ink hover:bg-surface-hover"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === "rules" && (
        <>
          {/* Starter Presets */}
          {presets.some((p) => !p.already_added) && (
            <Card className="p-4 border border-border bg-gradient-to-br from-rose-50/40 via-white to-amber-50/40">
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="h-4 w-4 text-primary-500" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-ink">
                  Recommended 1-Click Starter Rules
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {presets.map((preset) => (
                  <div
                    key={preset.key}
                    className="rounded-xl border border-border bg-white p-3 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <p className="text-xs font-bold text-ink">{preset.name}</p>
                      <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">
                        {preset.description}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {preset.send_email && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">Email</span>
                        )}
                        {preset.send_whatsapp && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">WhatsApp</span>
                        )}
                        {preset.send_portal_inbox && (
                          <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-semibold text-purple-700">Portal</span>
                        )}
                        {preset.notify_admin && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Admin</span>
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant={preset.already_added ? "secondary" : "primary"}
                      size="sm"
                      disabled={preset.already_added || !canAdd}
                      onClick={() => handleActivatePreset(preset.key)}
                      className="w-full"
                    >
                      {preset.already_added ? "Already Active" : "Activate Rule"}
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Configured Rules */}
          <Card className="overflow-hidden border border-border">
            {loading ? (
              <div className="p-10 text-center text-xs text-ink-muted">
                <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-primary-500" />
                Loading automation rules...
              </div>
            ) : rules.length === 0 ? (
              <div className="p-10 text-center text-xs text-ink-muted">
                No automation rules configured yet. Activate a starter preset above or create a custom rule.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-surface-hover/40"
                  >
                    <div className="max-w-xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => canEdit && handleToggleActive(r)}
                          className={clsx(
                            "rounded-full border px-2 py-0.5 text-[10.5px] font-bold cursor-pointer",
                            r.is_active
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-600 border-slate-200"
                          )}
                        >
                          {r.is_active ? "Active" : "Paused"}
                        </button>
                        <p className="text-xs font-bold text-ink">{r.name}</p>
                        <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-primary-700">
                          {r.trigger_label || r.trigger_type}
                        </span>
                      </div>
                      {r.description && (
                        <p className="text-[11.5px] text-ink-muted mt-1">{r.description}</p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        {r.send_email && (
                          <span className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
                            <Mail className="h-3 w-3" /> Email
                          </span>
                        )}
                        {r.send_whatsapp && (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                            <MessageSquare className="h-3 w-3" /> WhatsApp
                          </span>
                        )}
                        {r.send_portal_inbox && (
                          <span className="inline-flex items-center gap-1 rounded bg-purple-50 px-2 py-0.5 font-semibold text-purple-700">
                            <Send className="h-3 w-3" /> Portal Inbox
                          </span>
                        )}
                        {r.notify_admin && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                            <Bell className="h-3 w-3" /> Admin Alert
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-ink-faint ml-1">
                          <Clock className="h-3 w-3" />
                          Cooldown {String((r.conditions?.repeat_interval_days as number) ?? 5)}d · Max {String((r.conditions?.max_attempts as number) ?? 3)} tries
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handlePreviewMatches(r)}
                      >
                        <Eye className="h-3.5 w-3.5" /> Preview Matches
                      </Button>
                      {canSubmit && r.is_active && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={runningNow}
                          onClick={() => handleRunNow(r.id)}
                        >
                          <Play className="h-3.5 w-3.5 text-emerald-600" /> Run
                        </Button>
                      )}
                      {canEdit && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => openEditRuleModal(r)}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleDeleteRule(r)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Pagination
              count={rulesTotal}
              page={rulesPage}
              pageSize={20}
              onPageChange={setRulesPage}
              itemName="rules"
            />
          </Card>
        </>
      )}

      {subTab === "wa_queue" && (
        <Card className="overflow-hidden border border-border">
          <div className="border-b border-border bg-emerald-50/40 px-4 py-3 flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-emerald-900">1-Click WhatsApp Reminder Queue</h3>
              <p className="text-[11px] text-emerald-700">
                When WhatsApp Cloud API is not connected (1-Click Manual Mode), scheduled reminders wait here so your team can send them in 1 click without losing track.
              </p>
            </div>
          </div>
          {waQueue.length === 0 ? (
            <div className="p-10 text-center text-xs text-ink-muted">
              No pending 1-click WhatsApp reminders right now.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {waQueue.map((item) => (
                <div key={item.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="max-w-2xl">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10.5px] font-bold text-emerald-800">
                        {item.rule_name}
                      </span>
                      <span className="font-mono text-xs font-bold text-ink">{item.recipient}</span>
                      <span className="text-[11px] text-ink-faint">Attempt #{item.attempt_number}</span>
                    </div>
                    <p className="mt-1.5 text-xs text-ink-muted whitespace-pre-wrap bg-surface-sunken/50 rounded-lg p-2.5 border border-border/60">
                      {item.rendered_preview}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.whatsapp_launch_url && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => window.open(item.whatsapp_launch_url, "_blank", "noopener,noreferrer")}
                      >
                        <MessageSquare className="h-3.5 w-3.5" /> Open WhatsApp
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => handleMarkManualSent(item.id)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Mark Sent
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <Pagination
            count={waTotal}
            page={waPage}
            pageSize={20}
            onPageChange={setWaPage}
            itemName="reminders"
          />
        </Card>
      )}

      {subTab === "logs" && (
        <Card className="overflow-hidden border border-border">
          <div className="p-3.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-surface-sunken/40">
            <h3 className="text-xs font-bold text-ink">Automation Delivery Ledger</h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={logChannelFilter}
                onChange={(e) => {
                  setLogChannelFilter(e.target.value);
                  setLogsPage(1);
                }}
                className="h-8 rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-ink"
              >
                <option value="">All Channels</option>
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="inbox">Portal Inbox</option>
              </select>
              <select
                value={logStatusFilter}
                onChange={(e) => {
                  setLogStatusFilter(e.target.value);
                  setLogsPage(1);
                }}
                className="h-8 rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-ink"
              >
                <option value="">All Statuses</option>
                <option value="sent">Sent</option>
                <option value="queued_manual">Queued Manual</option>
                <option value="failed">Failed</option>
                <option value="skipped">Skipped</option>
              </select>
            </div>
          </div>

          {logs.length === 0 ? (
            <div className="p-10 text-center text-xs text-ink-muted">No automation execution logs found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-sunken/50 border-b border-border text-[11px] font-bold uppercase text-ink-faint">
                  <tr>
                    <th className="px-3 py-2.5">Rule &amp; Trigger</th>
                    <th className="px-3 py-2.5">Channel</th>
                    <th className="px-3 py-2.5">Recipient / Target</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Preview / Error</th>
                    <th className="px-3 py-2.5 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface-hover/40">
                      <td className="px-3 py-2.5">
                        <p className="font-bold text-ink">{log.rule_name || "Deleted Rule"}</p>
                        <p className="text-[10.5px] text-ink-faint">
                          {log.target_type} #{log.target_id} · Try #{log.attempt_number}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 uppercase text-[10.5px] font-bold text-ink">
                        {log.channel}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-ink">{log.recipient}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={clsx(
                            "rounded-full border px-2 py-0.5 text-[10.5px] font-bold uppercase",
                            log.status === "sent"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : log.status === "queued_manual"
                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                : log.status === "failed"
                                  ? "bg-rose-50 text-rose-700 border-rose-200"
                                  : "bg-slate-100 text-slate-600 border-slate-200"
                          )}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 max-w-xs truncate text-[11px] text-ink-muted" title={log.error_message || log.rendered_preview}>
                        {log.error_message || log.rendered_preview || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[11px] text-ink-faint whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString("en-IN", {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            count={logsTotal}
            page={logsPage}
            pageSize={20}
            onPageChange={setLogsPage}
            itemName="logs"
          />
        </Card>
      )}

      {/* Create / Edit Rule Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-border bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-sm font-bold text-ink">
                {editingRule ? `Edit Automation: ${editingRule.name}` : "Create New Auto-Reply Rule"}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="mt-4 flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Rule Name *</label>
                  <input
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Pending Payment Follow-up (3 Days)"
                    className="h-9 w-full rounded-lg border border-border px-3 text-xs text-ink"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">CRM Trigger *</label>
                  <select
                    value={formTrigger}
                    onChange={(e) => setFormTrigger(e.target.value as AutomationTriggerType)}
                    className="h-9 w-full rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-ink"
                  >
                    {TRIGGER_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        [{t.group}] {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Description (Optional)</label>
                <input
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Short internal note explaining when this runs"
                  className="h-9 w-full rounded-lg border border-border px-3 text-xs text-ink"
                />
              </div>

              {/* Channels & Active */}
              <div className="rounded-xl border border-border bg-surface-sunken/40 p-3">
                <span className="block text-[11px] font-bold uppercase text-ink-faint mb-2">Delivery Channels</span>
                <div className="flex flex-wrap gap-4 text-xs font-semibold text-ink">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={formSendEmail} onChange={(e) => setFormSendEmail(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-primary-500)]" />
                    Email (SMTP)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={formSendWa} onChange={(e) => setFormSendWa(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-primary-500)]" />
                    WhatsApp (API / Queue)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={formSendInbox} onChange={(e) => setFormSendInbox(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-primary-500)]" />
                    Client Portal Inbox
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={formNotifyAdmin} onChange={(e) => setFormNotifyAdmin(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-primary-500)]" />
                    Alert CRM Admin
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer ml-auto text-emerald-700">
                    <input type="checkbox" checked={formActive} onChange={(e) => setFormActive(e.target.checked)} className="h-3.5 w-3.5 accent-emerald-600" />
                    Rule Active
                  </label>
                </div>
              </div>

              {/* Trigger-specific conditions */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-border p-3">
                {(formTrigger === "pending_payment" ||
                  formTrigger === "deliverable_overdue" ||
                  formTrigger === "quotation_followup") && (
                  <div>
                    <label className="block text-[10.5px] font-bold text-ink-faint mb-1">Delay (Days)</label>
                    <input
                      type="number"
                      min="0"
                      value={condDaysAfter}
                      onChange={(e) => setCondDaysAfter(e.target.value)}
                      className="h-8 w-full rounded-lg border border-border px-2.5 text-xs"
                    />
                  </div>
                )}
                {formTrigger === "pending_payment" && (
                  <div>
                    <label className="block text-[10.5px] font-bold text-ink-faint mb-1">Min Due Amt</label>
                    <input
                      type="number"
                      min="0"
                      value={condMinDue}
                      onChange={(e) => setCondMinDue(e.target.value)}
                      className="h-8 w-full rounded-lg border border-border px-2.5 text-xs"
                    />
                  </div>
                )}
                {formTrigger === "inbox_auto_reply" && (
                  <div>
                    <label className="block text-[10.5px] font-bold text-ink-faint mb-1">Wait Minutes</label>
                    <input
                      type="number"
                      min="1"
                      value={condDelayMinutes}
                      onChange={(e) => setCondDelayMinutes(e.target.value)}
                      className="h-8 w-full rounded-lg border border-border px-2.5 text-xs"
                    />
                  </div>
                )}
                {formTrigger === "whatsapp_inbound_keyword" && (
                  <div className="col-span-2">
                    <label className="block text-[10.5px] font-bold text-ink-faint mb-1">Match Keywords (comma separated)</label>
                    <input
                      value={condKeywords}
                      onChange={(e) => setCondKeywords(e.target.value)}
                      className="h-8 w-full rounded-lg border border-border px-2.5 text-xs"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[10.5px] font-bold text-ink-faint mb-1">Cooldown (Days)</label>
                  <input
                    type="number"
                    min="0"
                    value={condCooldownDays}
                    onChange={(e) => setCondCooldownDays(e.target.value)}
                    className="h-8 w-full rounded-lg border border-border px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-ink-faint mb-1">Max Attempts</label>
                  <input
                    type="number"
                    min="1"
                    value={condMaxAttempts}
                    onChange={(e) => setCondMaxAttempts(e.target.value)}
                    className="h-8 w-full rounded-lg border border-border px-2.5 text-xs"
                  />
                </div>
              </div>

              {/* Dynamic Tag Chips */}
              <div className="rounded-lg border border-border/70 bg-surface-sunken/50 p-2.5">
                <span className="text-[10.5px] font-bold text-ink-faint mr-2">Click to insert tag into {activeFieldTarget.toUpperCase()}:</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {TAG_CHIPS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => insertTag(tag)}
                      className="rounded border border-border bg-white px-2 py-0.5 font-mono text-[10.5px] text-primary-600 hover:bg-primary-50 cursor-pointer"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              {(formSendEmail || formSendInbox) && (
                <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Email Subject / Inbox Title</label>
                      <input
                        value={formEmailSubject}
                        onFocus={() => setActiveFieldTarget("subject")}
                        onChange={(e) => setFormEmailSubject(e.target.value)}
                        className="h-9 w-full rounded-lg border border-border px-3 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">HTML Wrapper Template (Optional)</label>
                      <select
                        value={formTemplateId ?? ""}
                        onChange={(e) => setFormTemplateId(e.target.value ? Number(e.target.value) : null)}
                        className="h-9 w-full rounded-lg border border-border bg-white px-2.5 text-xs"
                      >
                        <option value="">Branded Default Layout</option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Email / Portal Inbox Message Body</label>
                    <textarea
                      rows={4}
                      value={formEmailBody}
                      onFocus={() => setActiveFieldTarget("email")}
                      onChange={(e) => setFormEmailBody(e.target.value)}
                      className="w-full rounded-lg border border-border p-2.5 text-xs font-mono"
                    />
                  </div>
                </div>
              )}

              {formSendWa && (
                <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/30 p-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-emerald-900 mb-1">WhatsApp Message Text</label>
                    <textarea
                      rows={3}
                      value={formWaMessage}
                      onFocus={() => setActiveFieldTarget("wa")}
                      onChange={(e) => setFormWaMessage(e.target.value)}
                      className="w-full rounded-lg border border-border bg-white p-2.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-emerald-900 mb-1">Meta Approved Template Name (Optional)</label>
                    <input
                      value={formWaTemplateName}
                      onChange={(e) => setFormWaTemplateName(e.target.value)}
                      placeholder="Only needed for Meta Cloud API outside 24h customer window"
                      className="h-8 w-full rounded-lg border border-border bg-white px-3 text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button type="button" variant="secondary" size="sm" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={savingRule}>
                  {editingRule ? "Save Changes" : "Create Rule"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Preview Matches Modal */}
      {previewRule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-xl max-h-[80vh] flex flex-col rounded-2xl border border-border bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-ink">Dry-Run Preview: {previewRule.name}</h3>
                <p className="text-xs text-ink-muted">No messages were sent. Currently matching targets:</p>
              </div>
              <button type="button" onClick={() => setPreviewRule(null)} className="text-ink-faint hover:text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 overflow-y-auto flex-1">
              {previewLoading ? (
                <div className="p-8 text-center text-xs text-ink-muted">
                  <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-primary-500" /> Scanning CRM records...
                </div>
              ) : previewMatches.length === 0 ? (
                <div className="p-8 text-center text-xs text-ink-muted">
                  0 matching records right now (either all caught up or inside cooldown period).
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {previewMatches.map((m, idx) => (
                    <div key={`${m.target_type}-${m.target_id}-${idx}`} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold text-ink">{m.label}</p>
                        <p className="text-[11px] text-ink-muted">{m.email || "No email"} · {m.phone || "No phone"}</p>
                      </div>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10.5px] font-mono text-slate-600">
                        {m.target_type} #{m.target_id}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
