"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Flame,
  Loader2,
  Mail,
  MessageSquare,
  MousePointerClick,
  Send,
  Zap,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";
import { MarketingCampaign, MarketingDashboardResponse } from "@/lib/types";
import { usePersistentState } from "@/lib/usePersistentState";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Pagination";
import { useToast } from "@/components/ui/Toast";
import { DatePresets } from "@/components/charts/DatePresets";
import { DonutChart } from "@/components/charts/DonutChart";
import { MarketingTrendChart } from "@/components/charts/MarketingTrendChart";

function getInitialMonthRange() {
  const today = new Date();
  const from = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10);
  const to = today.toISOString().slice(0, 10);
  return { from, to };
}

interface MarketingDashboardTabProps {
  orgName: string;
  refreshSignal?: number;
  onNavigateTab: (tab: "send" | "leads" | "templates" | "campaigns" | "automations" | "suppressions") => void;
  onOpenCampaignAnalytics: (campaign: MarketingCampaign) => void;
  onOpenCampaignsTab?: () => void;
}

export function MarketingDashboardTab({
  orgName,
  refreshSignal = 0,
  onNavigateTab,
  onOpenCampaignAnalytics,
}: MarketingDashboardTabProps) {
  const toast = useToast();
  const initial = useMemo(() => getInitialMonthRange(), []);
  const [dateFrom, setDateFrom] = usePersistentState("crm_mkt_dash_from", initial.from);
  const [dateTo, setDateTo] = usePersistentState("crm_mkt_dash_to", initial.to);

  const [data, setData] = useState<MarketingDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [donutView, setDonutView] = useState<"lead_temperature" | "devices" | "automation_channels">(
    "lead_temperature"
  );
  const [topCampaignsPage, setTopCampaignsPage] = useState(1);
  const [hotLeadsPage, setHotLeadsPage] = useState(1);
  const [activityPage, setActivityPage] = useState(1);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ date_from: dateFrom, date_to: dateTo });
      const res = await apiFetch<MarketingDashboardResponse>(`/api/marketing/dashboard/?${qs.toString()}`);
      setData(res);
      setTopCampaignsPage(1);
      setHotLeadsPage(1);
      setActivityPage(1);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load Marketing dashboard.");
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, toast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, refreshSignal]);

  if (loading && !data) {
    return (
      <Card className="p-14 text-center text-xs text-ink-muted">
        <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-primary-500" />
        Aggregating {orgName} marketing performance...
      </Card>
    );
  }

  if (!data) {
    return (
      <Card className="p-10 text-center text-xs text-ink-muted">
        Unable to load Marketing analytics right now.
      </Card>
    );
  }

  const { system_health: health, kpis } = data;
  const maxFunnel = Math.max(1, ...data.engagement_funnel.map((s) => s.count));
  const pagedTopCampaigns = data.top_campaigns.slice((topCampaignsPage - 1) * 5, topCampaignsPage * 5);
  const pagedHotLeads = data.hot_leads.slice((hotLeadsPage - 1) * 5, hotLeadsPage * 5);
  const pagedRecentActivity = data.recent_activity.slice((activityPage - 1) * 8, activityPage * 8);

  return (
    <div className="flex flex-col gap-5">
      {/* Clean Unified Filter + Status Header Bar */}
      <Card className="px-4 py-3 flex flex-col gap-3 border border-border">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          <div>
            <h2 className="text-sm font-extrabold text-ink">Performance Overview</h2>
            <p className="text-[11.5px] text-ink-muted">
              Track delivery health, opens, link clicks &amp; auto-replies for {orgName}
            </p>
          </div>
          <DatePresets
            dateFrom={dateFrom}
            dateTo={dateTo}
            onChange={(from, to) => {
              setDateFrom(from);
              setDateTo(to);
            }}
          />
        </div>

        <div className="border-t border-border/70 pt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={clsx(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold whitespace-nowrap",
                health.smtp_configured
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              )}
            >
              {health.smtp_configured ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
              {health.smtp_configured ? "SMTP Connected" : "SMTP Not Configured"}
            </span>

            <button
              type="button"
              onClick={() => onNavigateTab("templates")}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-ink hover:bg-surface-hover cursor-pointer whitespace-nowrap"
            >
              <span>Templates: {health.templates_count}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab("automations")}
              className={clsx(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold cursor-pointer whitespace-nowrap",
                health.automation_enabled
                  ? "border-blue-200 bg-blue-50 text-blue-700"
                  : "border-slate-200 bg-slate-100 text-slate-600"
              )}
            >
              <Zap className="h-3 w-3" />
              Auto-Replies: {health.automation_enabled ? `${health.active_rules_count} Active` : "Paused"}
            </button>

            <Link
              href="/settings?tab=whatsapp"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-muted hover:text-ink whitespace-nowrap"
            >
              WA Mode:{" "}
              <strong className="text-ink">
                {health.whatsapp_provider === "meta_cloud"
                  ? "Meta Cloud API"
                  : health.whatsapp_provider === "custom_webhook"
                    ? "Custom Webhook"
                    : "1-Click Queue"}
              </strong>
            </Link>
          </div>

          {loading && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
              <Loader2 className="h-3 w-3 animate-spin text-primary-500" /> Updating...
            </span>
          )}
        </div>
      </Card>

      {/* Actionable Banner: 1-Click WhatsApp Reminders Waiting */}
      {health.pending_manual_wa_count > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <MessageSquare className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs font-bold text-amber-950">
                {health.pending_manual_wa_count} WhatsApp Auto-Reply{health.pending_manual_wa_count === 1 ? "" : "s"} Ready in 1-Click Queue
              </p>
              <p className="text-[11px] text-amber-800">
                Dispatch scheduled payment, order ready, or quotation follow-up WhatsApp messages in one click.
              </p>
            </div>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => onNavigateTab("automations")}>
            Open WhatsApp Queue <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {/* Primary KPI Grid (5 Cards) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Emails Sent</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-50 text-primary-600">
              <Send className="h-3.5 w-3.5" />
            </div>
          </div>
          <p className="mt-2.5 text-2xl font-extrabold text-ink tnum">{kpis.emails_sent.toLocaleString()}</p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {kpis.campaign_emails_sent} campaign · {kpis.auto_emails_sent} auto ({kpis.delivery_rate}% ok)
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Unique Open Rate</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Mail className="h-3.5 w-3.5" />
            </div>
          </div>
          <p className="mt-2.5 text-2xl font-extrabold text-emerald-700 tnum">{kpis.open_rate}%</p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {kpis.unique_opens} unique ({kpis.total_opens} total opens)
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Click Rate (CTR)</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <MousePointerClick className="h-3.5 w-3.5" />
            </div>
          </div>
          <p className="mt-2.5 text-2xl font-extrabold text-blue-700 tnum">{kpis.click_rate}%</p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {kpis.unique_clicks} unique ({kpis.ctor}% CTOR)
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Hot &amp; Warm Leads</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
              <Flame className="h-3.5 w-3.5" />
            </div>
          </div>
          <p className="mt-2.5 text-2xl font-extrabold text-primary-600 tnum">
            {kpis.hot_leads}
            <span className="ml-1.5 text-sm font-bold text-amber-700">+{kpis.warm_leads} warm</span>
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            Out of {kpis.total_leads.toLocaleString()} total · {kpis.total_suppressed} opted-out
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Auto-Replies Fired</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-50 text-purple-600">
              <Zap className="h-3.5 w-3.5" />
            </div>
          </div>
          <p className="mt-2.5 text-2xl font-extrabold text-ink tnum">{kpis.auto_replies_sent.toLocaleString()}</p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {health.pending_manual_wa_count} WA queued · {kpis.auto_replies_failed} failed
          </p>
        </Card>
      </div>

      {/* Charts Row: Daily Trend (8 cols) + Multi-Donut (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-8 p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-ink">Outreach &amp; Engagement Trend</h3>
              <p className="text-xs text-ink-muted">Daily emails dispatched, email opens, link clicks, and auto-replies</p>
            </div>
          </div>
          <MarketingTrendChart data={data.daily_trend} height={235} />
        </Card>

        <Card className="lg:col-span-4 p-5 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-ink">Audience &amp; Channel Split</h3>
            <div className="inline-flex rounded-lg border border-border bg-surface-sunken p-0.5 text-[11px] font-semibold">
              {[
                { key: "lead_temperature" as const, label: "Leads" },
                { key: "devices" as const, label: "Devices" },
                { key: "automation_channels" as const, label: "Auto" },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setDonutView(opt.key)}
                  className={clsx(
                    "rounded px-2 py-0.5 cursor-pointer transition-colors",
                    donutView === opt.key ? "bg-white text-ink shadow-2xs" : "text-ink-muted hover:text-ink"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <DonutChart
            data={data.breakdowns[donutView] || []}
            size={156}
            thickness={20}
            valueType="count"
            layout="vertical"
          />
        </Card>
      </div>

      {/* Middle Row: Conversion Funnel + Top Campaigns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-5 p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-extrabold text-ink">Marketing Funnel</h3>
              <p className="text-xs text-ink-muted">Recipient delivery to click conversion in period</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab("send")}
              className="text-xs font-bold text-primary-600 hover:underline cursor-pointer"
            >
              + New Campaign →
            </button>
          </div>

          <div className="flex flex-col gap-3">
            {data.engagement_funnel.map((step, idx) => {
              const widthPct = Math.max(4, Math.round((step.count / maxFunnel) * 100));
              const prevCount = idx > 0 ? data.engagement_funnel[idx - 1].count : step.count;
              const convPct = idx === 0 ? 100 : prevCount > 0 ? Math.round((step.count / prevCount) * 100) : 0;
              return (
                <div key={step.key} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-ink">{step.label}</span>
                    <span className="font-mono font-bold text-ink">
                      {step.count.toLocaleString()}
                      {idx > 0 && <span className="ml-1.5 text-[10.5px] text-ink-faint">({convPct}% step)</span>}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-surface-sunken overflow-hidden">
                    <div
                      className={clsx(
                        "h-full rounded-full transition-all",
                        idx === 0
                          ? "bg-slate-400"
                          : idx === 1
                            ? "bg-blue-500"
                            : idx === 2
                              ? "bg-emerald-500"
                              : idx === 3
                                ? "bg-amber-500"
                                : "bg-primary-500"
                      )}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {data.trigger_breakdown.length > 0 && (
            <div className="border-t border-border pt-3">
              <p className="text-[11px] font-bold uppercase text-ink-faint mb-2">Top Firing Auto-Rules</p>
              <div className="flex flex-wrap gap-1.5">
                {data.trigger_breakdown.slice(0, 5).map((tb) => (
                  <span
                    key={tb.trigger_type}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-sunken/60 px-2 py-1 text-[11px] font-semibold text-ink"
                  >
                    {tb.label}: <strong className="text-primary-600">{tb.sent}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-7 overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
            <div>
              <h3 className="text-sm font-extrabold text-ink">Top Campaigns in Period</h3>
              <p className="text-xs text-ink-muted">Click Analytics on any campaign for link-by-link &amp; recipient detail</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab("campaigns")}
              className="text-xs font-bold text-primary-600 hover:underline cursor-pointer"
            >
              View All →
            </button>
          </div>

          {data.top_campaigns.length === 0 ? (
            <div className="p-10 text-center text-xs text-ink-muted">
              No campaigns created in this date range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-sunken/50 border-b border-border text-[10.5px] font-bold uppercase text-ink-faint">
                  <tr>
                    <th className="px-4 py-2.5">Campaign</th>
                    <th className="px-3 py-2.5">Sent</th>
                    <th className="px-3 py-2.5">Open Rate</th>
                    <th className="px-3 py-2.5">Click Rate</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pagedTopCampaigns.map((c) => (
                    <tr key={c.id} className="hover:bg-surface-hover/40">
                      <td className="px-4 py-2.5">
                        <p className="font-bold text-ink truncate max-w-[200px]">{c.name}</p>
                        <p className="text-[10.5px] text-ink-faint truncate max-w-[200px]">{c.template_name || c.subject}</p>
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-ink">
                        {c.sent_count} / {c.total_recipients}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-bold text-emerald-700">{c.open_rate ?? 0}%</span>
                        <span className="ml-1 text-[10.5px] text-ink-faint">({c.unique_opens_count ?? 0})</span>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-bold text-blue-700">{c.click_rate ?? 0}%</span>
                        <span className="ml-1 text-[10.5px] text-ink-faint">({c.unique_clicks_count ?? 0})</span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenCampaignAnalytics(c)}
                        >
                          <BarChart3 className="h-3 w-3 text-primary-600" /> Analytics
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.top_campaigns.length > 5 && (
                <Pagination
                  count={data.top_campaigns.length}
                  page={topCampaignsPage}
                  pageSize={5}
                  onPageChange={setTopCampaignsPage}
                  itemName="campaigns"
                />
              )}
            </div>
          )}
        </Card>
      </div>

      {/* Bottom Row: Hot Leads Action List + Unified Live Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
            <div>
              <h3 className="text-sm font-extrabold text-ink flex items-center gap-1.5">
                <Flame className="h-4 w-4 text-rose-500" />
                Hot &amp; Warm Leads to Follow Up
              </h3>
              <p className="text-xs text-ink-muted">Highest engagement contacts sorted by link clicks and opens</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab("leads")}
              className="text-xs font-bold text-primary-600 hover:underline cursor-pointer"
            >
              Open Leads Book →
            </button>
          </div>

          {data.hot_leads.length === 0 ? (
            <div className="p-10 text-center text-xs text-ink-muted">
              No hot/warm leads scored yet. Send tracked campaigns from Send Campaign or Leads Book!
            </div>
          ) : (
            <>
              <div className="divide-y divide-border">
                {pagedHotLeads.map((lead) => {
                const digits = (lead.phone || "").replace(/[^\d]/g, "");
                const waUrl = digits
                  ? `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}?text=${encodeURIComponent(
                      `Hello ${lead.name || ""}, following up from ${orgName} regarding our recent catalog & updates.`
                    )}`
                  : null;
                return (
                  <div key={lead.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-surface-hover/40">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={clsx(
                            "rounded-full border px-1.5 py-0.5 text-[10px] font-bold uppercase",
                            lead.engagement_score === "hot"
                              ? "border-rose-200 bg-rose-50 text-rose-700"
                              : "border-amber-200 bg-amber-50 text-amber-800"
                          )}
                        >
                          {lead.engagement_score || "warm"}
                        </span>
                        <p className="font-bold text-ink truncate">{lead.name || lead.email}</p>
                        {lead.company_name && (
                          <span className="text-[11px] text-ink-muted truncate">· {lead.company_name}</span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-ink-faint">
                        {lead.email} · {lead.total_clicks || 0} clicks · {lead.total_opens || 0} opens
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {waUrl && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => window.open(waUrl, "_blank", "noopener,noreferrer")}
                        >
                          <MessageSquare className="h-3 w-3 text-emerald-600" /> WhatsApp
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onNavigateTab("leads")}
                      >
                        <Mail className="h-3 w-3 text-primary-600" /> Send Mail
                      </Button>
                    </div>
                  </div>
                );
              })}
              </div>
              {data.hot_leads.length > 5 && (
                <Pagination
                  count={data.hot_leads.length}
                  page={hotLeadsPage}
                  pageSize={5}
                  onPageChange={setHotLeadsPage}
                  itemName="leads"
                />
              )}
            </>
          )}
        </Card>

        <Card className="lg:col-span-5 overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
            <div>
              <h3 className="text-sm font-extrabold text-ink flex items-center gap-1.5">
                <Activity className="h-4 w-4 text-primary-500" />
                Live Tracking &amp; Auto-Reply Stream
              </h3>
              <p className="text-xs text-ink-muted">Latest email opens, link clicks, unsubscribes &amp; auto-replies</p>
            </div>
          </div>

          {data.recent_activity.length === 0 ? (
            <div className="p-10 text-center text-xs text-ink-muted">
              No recent tracking or auto-reply activity in this date range.
            </div>
          ) : (
            <>
              <div className="divide-y divide-border flex-1">
                {pagedRecentActivity.map((ev) => (
                  <div key={ev.id} className="px-4 py-2.5 flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink truncate">
                        <span
                          className={clsx(
                            "mr-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                            ev.kind === "tracking"
                              ? ev.type === "click"
                                ? "bg-blue-50 text-blue-700"
                                : ev.type === "unsubscribe"
                                  ? "bg-amber-50 text-amber-800"
                                  : "bg-emerald-50 text-emerald-700"
                              : "bg-purple-50 text-purple-700"
                          )}
                        >
                          {ev.type}
                        </span>
                        {ev.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-faint truncate">
                        {ev.subtitle} ({ev.device})
                      </p>
                    </div>
                    <span className="shrink-0 text-[10.5px] text-ink-faint whitespace-nowrap">
                      {new Date(ev.created_at).toLocaleString("en-IN", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                ))}
              </div>
              {data.recent_activity.length > 8 && (
                <Pagination
                  count={data.recent_activity.length}
                  page={activityPage}
                  pageSize={8}
                  onPageChange={setActivityPage}
                  itemName="events"
                />
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
