"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Download,
  ExternalLink,
  FolderPlus,
  Loader2,
  Mail,
  Monitor,
  MousePointerClick,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { apiFetch, ApiError, getApiBaseUrl, Paginated } from "@/lib/api";
import {
  CampaignAnalyticsResponse,
  CampaignRecipientItem,
  MarketingCampaign,
} from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Pagination";
import { useToast } from "@/components/ui/Toast";

type AnalyticsTab = "overview" | "links" | "recipients" | "preview";

const SEGMENT_TABS = [
  { key: "all", label: "All" },
  { key: "clicked", label: "Hot (Clicked)" },
  { key: "opened_no_click", label: "Opened Only" },
  { key: "unopened", label: "Unopened" },
  { key: "not_allowed", label: "Not Allowed / Policy" },
  { key: "spam_rejected", label: "Spam Rejected" },
  { key: "bounced", label: "Bounced" },
  { key: "auto_replied", label: "Auto-Replied" },
  { key: "unsubscribed", label: "Unsubscribed" },
  { key: "failed", label: "Failed" },
];

interface CampaignAnalyticsModalProps {
  campaign: MarketingCampaign | null;
  backLabel?: string;
  canSubmit: boolean;
  canAdd: boolean;
  onClose: () => void;
  onRequestRerun: (campaign: MarketingCampaign, defaultSegment?: string) => void;
  onGroupCreated?: () => void;
}

export function CampaignAnalyticsModal({
  campaign,
  backLabel = "Campaigns",
  canSubmit,
  canAdd,
  onClose,
  onRequestRerun,
  onGroupCreated,
}: CampaignAnalyticsModalProps) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<AnalyticsTab>("overview");
  const [data, setData] = useState<CampaignAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);

  // Recipients & link drilldown state + pagination
  const [segment, setSegment] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("");
  const [selectedLinkId, setSelectedLinkId] = useState<number | null>(null);
  const [recSearch, setRecSearch] = useState("");
  const [recRows, setRecRows] = useState<CampaignRecipientItem[]>([]);
  const [recPage, setRecPage] = useState(1);
  const [recTotalCount, setRecTotalCount] = useState(0);
  const [recLoading, setRecLoading] = useState(false);
  const [domainsPage, setDomainsPage] = useState(1);
  const [linksPage, setLinksPage] = useState(1);
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [savingGroup, setSavingGroup] = useState(false);

  const loadAnalytics = useCallback(async () => {
    if (!campaign) return;
    setLoading(true);
    try {
      const res = await apiFetch<CampaignAnalyticsResponse>(
        `/api/marketing/campaigns/${campaign.id}/analytics/`
      );
      setData(res);
      setDomainsPage(1);
      setLinksPage(1);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not load campaign analytics.");
    } finally {
      setLoading(false);
    }
  }, [campaign, toast]);

  const loadRecipients = useCallback(async () => {
    if (!campaign) return;
    setRecLoading(true);
    try {
      const qs = new URLSearchParams({
        segment,
        page: String(recPage),
        page_size: "20",
      });
      if (sourceFilter) qs.set("source", sourceFilter);
      if (recSearch.trim()) qs.set("search", recSearch.trim());
      if (selectedLinkId) qs.set("link_id", String(selectedLinkId));
      const res = await apiFetch<Paginated<CampaignRecipientItem> | CampaignRecipientItem[]>(
        `/api/marketing/campaigns/${campaign.id}/recipients/?${qs.toString()}`
      );
      if (Array.isArray(res)) {
        setRecRows(res);
        setRecTotalCount(res.length);
      } else {
        setRecRows(res.results || []);
        setRecTotalCount(res.count ?? (res.results || []).length);
      }
    } catch {
      setRecRows([]);
      setRecTotalCount(0);
    } finally {
      setRecLoading(false);
    }
  }, [campaign, segment, sourceFilter, recPage, recSearch, selectedLinkId]);

  useEffect(() => {
    if (!campaign) {
      setData(null);
      setActiveTab("overview");
      setSegment("all");
      setSourceFilter("");
      setSelectedLinkId(null);
      setRecSearch("");
      setRecPage(1);
      setRecTotalCount(0);
      setDomainsPage(1);
      setLinksPage(1);
      return;
    }
    loadAnalytics();
  }, [campaign, loadAnalytics]);

  useEffect(() => {
    if (campaign && (activeTab === "recipients" || activeTab === "links")) {
      loadRecipients();
    }
  }, [campaign, activeTab, loadRecipients]);

  const timelineBars = useMemo(() => {
    const pts = data?.timeline_buckets || [];
    const maxVal = Math.max(1, ...pts.map((p) => p.opens + p.clicks));
    return pts.map((p) => ({
      ...p,
      openH: Math.round((p.opens / maxVal) * 100),
      clickH: Math.round((p.clicks / maxVal) * 100),
    }));
  }, [data]);

  async function handleSaveSegmentGroup() {
    if (!campaign) return;
    const defaultName = `${campaign.name.slice(0, 40)} — ${segment.replace("_", " ")}`;
    const groupName = window.prompt("Name for the saved Lead Group:", defaultName);
    if (!groupName?.trim()) return;
    setSavingGroup(true);
    try {
      const res = await apiFetch<{ group_name: string; added_count: number }>(
        `/api/marketing/campaigns/${campaign.id}/save-segment-group/`,
        {
          method: "POST",
          body: JSON.stringify({ segment, group_name: groupName.trim() }),
        }
      );
      toast.success(`Saved ${res.added_count} contact(s) into Lead Group "${res.group_name}".`);
      onGroupCreated?.();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save segment as group.");
    } finally {
      setSavingGroup(false);
    }
  }

  if (!campaign) return null;

  const camp = data?.campaign || campaign;
  const segCounts = data?.segment_counts || {};

  return (
    <div className="flex flex-col gap-4 w-full min-w-0">
      <Card className="w-full min-w-0 overflow-hidden p-0 border border-border shadow-xs">
        {/* Top Panel Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 bg-white">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onClose}
              className="shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to {backLabel}
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <BarChart3 className="h-4 w-4 text-primary-500 shrink-0" />
                <h2 className="text-base font-extrabold text-ink truncate">{camp.name}</h2>
                {camp.parent_campaign_name && (
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
                    From: {camp.parent_campaign_name}
                  </span>
                )}
              </div>
              <p className="text-xs text-ink-muted truncate mt-0.5">{camp.subject}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button type="button" variant="secondary" size="sm" onClick={loadAnalytics} disabled={loading}>
              <RefreshCw className={clsx("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
            </Button>
            {canSubmit && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => onRequestRerun(camp, "unopened")}
              >
                <RotateCcw className="h-3.5 w-3.5" /> Re-Run / Follow-Up
              </Button>
            )}
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-sunken/40 px-5 py-2.5">
          <div className="flex flex-wrap gap-1.5 text-xs font-bold">
            {(
              [
                { key: "overview", label: "Overview & Domain Health" },
                { key: "links", label: `Tracked Links (${data?.tracked_links.length ?? 0})` },
                { key: "recipients", label: `Recipients (${camp.total_recipients})` },
                { key: "preview", label: "Sent Email Preview" },
              ] as const
            ).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={clsx(
                  "rounded-lg px-3 py-1.5 cursor-pointer transition-colors",
                  activeTab === t.key
                    ? "bg-primary-500 text-white shadow-2xs"
                    : "text-ink-muted hover:bg-white hover:text-ink"
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          <a
            href={`${getApiBaseUrl()}/api/marketing/campaigns/${camp.id}/export-csv/?segment=${encodeURIComponent(segment)}`}
            target="_blank"
            rel="noreferrer"
          >
            <Button type="button" variant="secondary" size="sm">
              <Download className="h-3 w-3" /> Export {segment === "all" ? "CSV" : `${segment} CSV`}
            </Button>
          </a>
        </div>

        {/* Panel Content */}
        <div className="p-5 flex flex-col gap-5 bg-surface-sunken/25 min-w-0">
          {loading && !data ? (
            <div className="p-12 text-center text-xs text-ink-muted">
              <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-primary-500" />
              Loading campaign analytics...
            </div>
          ) : !data ? (
            <p className="p-10 text-center text-xs text-ink-muted">Analytics unavailable.</p>
          ) : (
            <>
              {activeTab === "overview" && (
                <>
                  {/* 6 Primary KPI Tiles */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    <div className="rounded-xl border border-border bg-white p-3">
                      <p className="text-[10px] font-bold uppercase text-ink-faint">Accepted (Sent)</p>
                      <p className="text-lg font-extrabold text-ink mt-0.5">
                        {camp.sent_count}
                        <span className="text-xs font-normal text-ink-faint"> / {camp.total_recipients}</span>
                      </p>
                      <p className="text-[10.5px] text-ink-muted">{camp.delivery_rate ?? 0}% accepted</p>
                    </div>

                    <div className="rounded-xl border border-border bg-white p-3">
                      <p className="text-[10px] font-bold uppercase text-ink-faint">Open Rate</p>
                      <p className="text-lg font-extrabold text-emerald-700 mt-0.5">{camp.open_rate ?? 0}%</p>
                      <p className="text-[10.5px] text-ink-muted">
                        {camp.unique_opens_count ?? 0} unique ({camp.total_opens_count ?? 0} total)
                      </p>
                    </div>

                    <div className="rounded-xl border border-border bg-white p-3">
                      <p className="text-[10px] font-bold uppercase text-ink-faint">Human Click Rate</p>
                      <p className="text-lg font-extrabold text-primary-600 mt-0.5">{camp.click_rate ?? 0}%</p>
                      <p className="text-[10.5px] text-ink-muted">
                        {camp.unique_clicks_count ?? 0} unique · {camp.ctor ?? 0}% CTOR
                      </p>
                    </div>

                    <div className="rounded-xl border border-border bg-white p-3">
                      <p className="text-[10px] font-bold uppercase text-ink-faint">Not Allowed / Policy</p>
                      <p className="text-lg font-extrabold text-amber-700 mt-0.5">
                        {camp.policy_blocked_count ?? 0}
                      </p>
                      <p className="text-[10.5px] text-ink-muted">{camp.skipped_count ?? 0} pre-skipped</p>
                    </div>

                    <div className="rounded-xl border border-border bg-white p-3">
                      <p className="text-[10px] font-bold uppercase text-ink-faint">Spam / Bounced</p>
                      <p className="text-lg font-extrabold text-rose-700 mt-0.5">
                        {(camp.spam_rejected_count ?? 0) + (camp.bounced_count ?? 0)}
                      </p>
                      <p className="text-[10.5px] text-ink-muted">
                        {camp.spam_rejected_count ?? 0} spam · {camp.bounced_count ?? 0} bounced
                      </p>
                    </div>

                    <div className="rounded-xl border border-border bg-white p-3">
                      <p className="text-[10px] font-bold uppercase text-ink-faint">Auto-Replies &amp; Opt-Out</p>
                      <p className="text-lg font-extrabold text-purple-700 mt-0.5">
                        {camp.auto_replied_count ?? 0}
                        <span className="text-xs font-normal text-ink-muted"> auto</span>
                      </p>
                      <p className="text-[10.5px] text-ink-muted">
                        {camp.unsubscribed_count ?? 0} unsub · {camp.bot_filtered_clicks_count ?? 0} bots
                      </p>
                    </div>
                  </div>

                  {/* Funnel & Follow-Up Shortcuts + Hourly Velocity Chart */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-w-0">
                    <div className="lg:col-span-6 min-w-0 rounded-xl border border-border bg-white p-4 flex flex-col gap-3">
                      <h4 className="text-xs font-extrabold text-ink">Campaign Cohort Funnel &amp; Quick Follow-Ups</h4>
                      <div className="flex flex-col gap-2.5">
                        {[
                          { key: "unopened", label: "Unopened (Good for Resend)", count: segCounts.unopened ?? 0, color: "bg-slate-400" },
                          { key: "opened_no_click", label: "Opened, Didn't Click (Warm)", count: segCounts.opened_no_click ?? 0, color: "bg-amber-500" },
                          { key: "clicked", label: "Clicked CTA (Hot)", count: segCounts.clicked ?? 0, color: "bg-primary-500" },
                          { key: "failed", label: "Failed / Bounced / Policy Blocked", count: segCounts.failed ?? 0, color: "bg-rose-500" },
                        ].map((row) => {
                          const pct = camp.total_recipients > 0 ? Math.max(2, Math.round((row.count / camp.total_recipients) * 100)) : 0;
                          return (
                            <div key={row.key} className="flex flex-col gap-1 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-ink">{row.label}</span>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-ink">{row.count}</span>
                                  {row.count > 0 && canSubmit && (
                                    <button
                                      type="button"
                                      onClick={() => onRequestRerun(camp, row.key)}
                                      className="rounded border border-primary-200 bg-primary-50 px-1.5 py-0.5 text-[10px] font-bold text-primary-700 hover:bg-primary-100 cursor-pointer"
                                    >
                                      Follow-Up →
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="h-2 w-full rounded-full bg-surface-sunken overflow-hidden">
                                <div className={clsx("h-full rounded-full", row.color)} style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="lg:col-span-6 min-w-0 overflow-hidden rounded-xl border border-border bg-white p-4 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-extrabold text-ink truncate">Engagement Velocity Over Time</h4>
                        <div className="flex items-center gap-3 text-[10.5px] font-semibold shrink-0">
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <span className="h-2 w-2 rounded-full bg-emerald-500" /> Opens
                          </span>
                          <span className="inline-flex items-center gap-1 text-primary-700">
                            <span className="h-2 w-2 rounded-full bg-primary-500" /> Clicks
                          </span>
                        </div>
                      </div>

                      {timelineBars.length === 0 ? (
                        <p className="p-8 text-center text-xs text-ink-muted">No engagement timeline yet.</p>
                      ) : (
                        <div className="w-full overflow-x-auto pb-1">
                          <div className="flex items-end gap-1.5 h-32 pt-4 min-w-max">
                            {timelineBars.map((b) => (
                              <div
                                key={b.label}
                                className="w-7 shrink-0 flex flex-col items-center justify-end gap-1 h-full group"
                                title={`${b.label}: ${b.opens} opens, ${b.clicks} clicks`}
                              >
                                <div className="w-full flex items-end justify-center gap-0.5 h-24">
                                  <div
                                    className="w-2 rounded-t bg-emerald-400 transition-all"
                                    style={{ height: `${Math.max(b.opens > 0 ? 8 : 2, b.openH)}%` }}
                                  />
                                  <div
                                    className="w-2 rounded-t bg-primary-500 transition-all"
                                    style={{ height: `${Math.max(b.clicks > 0 ? 8 : 0, b.clickH)}%` }}
                                  />
                                </div>
                                <span className="text-[9px] text-ink-faint whitespace-nowrap">{b.label}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Receiving Domain Breakdown & Spam-Risk Diagnostic */}
                  <div className="rounded-xl border border-border bg-white overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-border bg-surface-sunken/40 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-bold text-ink">Receiving Domain Deliverability &amp; Spam-Risk Health</h4>
                        <p className="text-[10.5px] text-ink-muted">
                          Direct 5xx rejections + diagnostic alert when an accepted domain shows 0% opens after 12h+
                        </p>
                      </div>
                    </div>
                    {(data.domain_breakdown || []).length === 0 ? (
                      <p className="p-4 text-xs text-ink-muted">No domain data available.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-border bg-surface-sunken/30 text-[10.5px] font-bold uppercase text-ink-faint">
                            <tr>
                              <th className="px-4 py-2">Mail Provider / Domain</th>
                              <th className="px-3 py-2">Sent</th>
                              <th className="px-3 py-2">Open %</th>
                              <th className="px-3 py-2">Click %</th>
                              <th className="px-3 py-2">Not Allowed</th>
                              <th className="px-3 py-2">Spam / Bounce</th>
                              <th className="px-4 py-2 text-right">Health</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {(data.domain_breakdown || [])
                              .slice((domainsPage - 1) * 10, domainsPage * 10)
                              .map((dom) => (
                              <tr key={dom.provider}>
                                <td className="px-4 py-2 font-bold text-ink">{dom.provider}</td>
                                <td className="px-3 py-2 font-mono">{dom.sent}</td>
                                <td className="px-3 py-2 font-bold text-emerald-700">{dom.open_rate}% ({dom.opened})</td>
                                <td className="px-3 py-2 font-bold text-primary-600">{dom.click_rate}% ({dom.clicked})</td>
                                <td className="px-3 py-2 text-amber-700 font-semibold">{dom.not_allowed}</td>
                                <td className="px-3 py-2 text-rose-700 font-semibold">{dom.spam_rejected + dom.bounced}</td>
                                <td className="px-4 py-2 text-right">
                                  {dom.spam_rejected > 0 ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                      <ShieldAlert className="h-3 w-3" /> Spam Blocked
                                    </span>
                                  ) : dom.spam_risk_flag ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                      <AlertTriangle className="h-3 w-3" /> 0% Opens Risk
                                    </span>
                                  ) : (
                                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                      Healthy
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {(data.domain_breakdown || []).length > 10 && (
                          <Pagination
                            count={(data.domain_breakdown || []).length}
                            page={domainsPage}
                            pageSize={10}
                            onPageChange={setDomainsPage}
                            itemName="domains"
                          />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Audience Source Attribution Breakdown */}
                  {(data.source_breakdown || []).length > 0 && (
                    <div className="rounded-xl border border-border bg-white p-4 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <div>
                          <h4 className="text-xs font-bold text-ink">Engagement by Recipient Source</h4>
                          <p className="text-[10.5px] text-ink-muted">
                            Track delivery, opens &amp; clicks across Lead Groups, Leads Book &amp; Manual Emails
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {(data.source_breakdown || []).map((sb) => {
                          const opPct = sb.accepted > 0 ? Math.round((sb.opened / sb.accepted) * 100) : 0;
                          const clPct = sb.accepted > 0 ? Math.round((sb.clicked / sb.accepted) * 100) : 0;
                          return (
                            <button
                              key={sb.source}
                              type="button"
                              onClick={() => {
                                setSourceFilter(sb.source);
                                setSegment("all");
                                setRecPage(1);
                                setActiveTab("recipients");
                              }}
                              className="text-left rounded-lg border border-border bg-surface-sunken/30 hover:border-primary-300 hover:bg-primary-50/30 p-3 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-ink">{sb.label}</span>
                                <span className="rounded-full bg-white border border-border px-2 py-0.5 text-[10px] font-bold text-ink">
                                  {sb.targeted}
                                </span>
                              </div>
                              <p className="mt-1.5 text-[11px] text-ink-muted">
                                <strong className="text-emerald-700">{opPct}%</strong> opens ({sb.opened}) ·{" "}
                                <strong className="text-primary-600">{clPct}%</strong> clicks ({sb.clicked})
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Most Engaged & Recent Events */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
                    <div className="rounded-xl border border-border bg-white overflow-hidden min-w-0">
                      <div className="px-4 py-2.5 border-b border-border bg-surface-sunken/40 text-xs font-bold text-ink">
                        Most Engaged Recipients ({data.top_engaged_recipients.length})
                      </div>
                      {data.top_engaged_recipients.length === 0 ? (
                        <p className="p-4 text-xs text-ink-muted">No open/click engagement recorded yet.</p>
                      ) : (
                        <div className="divide-y divide-border max-h-56 overflow-y-auto">
                          {data.top_engaged_recipients.map((rec) => (
                            <div key={rec.id} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                              <div className="truncate">
                                <p className="font-bold text-ink truncate">{rec.name || rec.email}</p>
                                <p className="text-[10.5px] font-mono text-ink-faint truncate">{rec.email}</p>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 mr-1">
                                  {rec.opened_count ?? 0} open
                                </span>
                                <span className="inline-block rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-primary-700">
                                  {rec.clicked_count ?? 0} click
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-border bg-white overflow-hidden min-w-0">
                      <div className="px-4 py-2.5 border-b border-border bg-surface-sunken/40 text-xs font-bold text-ink">
                        Recent Activity Stream ({data.recent_events.length})
                      </div>
                      {data.recent_events.length === 0 ? (
                        <p className="p-4 text-xs text-ink-muted">No tracking events logged yet.</p>
                      ) : (
                        <div className="divide-y divide-border max-h-56 overflow-y-auto">
                          {data.recent_events.map((ev) => (
                            <div key={ev.id} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                              <div className="truncate">
                                <p className="font-semibold text-ink truncate">
                                  <span className="uppercase text-[10px] font-bold mr-1.5 text-primary-600">{ev.event_type}</span>
                                  {ev.is_bot_suspected && (
                                    <span className="mr-1.5 rounded bg-slate-100 px-1 py-0.5 text-[9.5px] font-bold text-slate-600">
                                      Scanner
                                    </span>
                                  )}
                                  {ev.recipient_name || ev.recipient_email}
                                </p>
                                <p className="text-[10.5px] text-ink-faint truncate">
                                  {ev.device_type}{ev.link_url ? ` · ${ev.link_url}` : ""}
                                </p>
                              </div>
                              <span className="shrink-0 text-[10.5px] text-ink-faint">
                                {new Date(ev.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}

              {activeTab === "links" && (
                <div className="flex flex-col gap-4">
                  <div className="rounded-xl border border-border bg-white overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-border bg-surface-sunken/40 text-xs font-bold text-ink">
                      Click Any Link to Inspect Exact Clickers
                    </div>
                    {data.tracked_links.length === 0 ? (
                      <p className="p-6 text-center text-xs text-ink-muted">No links tracked in this campaign.</p>
                    ) : (
                      <>
                        <div className="divide-y divide-border">
                          {data.tracked_links
                            .slice((linksPage - 1) * 10, linksPage * 10)
                            .map((lnk) => (
                            <div
                              key={lnk.id}
                              onClick={() => {
                                setSelectedLinkId((prev) => (prev === lnk.id ? null : lnk.id));
                                setSegment("all");
                                setRecPage(1);
                              }}
                              className={clsx(
                                "px-4 py-3 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors",
                                selectedLinkId === lnk.id ? "bg-primary-50/60" : "hover:bg-surface-hover/40"
                              )}
                            >
                              <div className="min-w-0">
                                <p className="font-bold text-ink flex items-center gap-1.5 truncate">
                                  <MousePointerClick className="h-3.5 w-3.5 text-primary-600 shrink-0" />
                                  <span className="truncate">{lnk.label || lnk.original_url}</span>
                                </p>
                                <a
                                  href={lnk.original_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 font-mono text-[11px] text-primary-600 hover:underline truncate max-w-lg"
                                >
                                  {lnk.original_url} <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              </div>
                              <span className="shrink-0 font-bold text-ink">
                                {lnk.unique_clicks} unique ({lnk.total_clicks} total)
                              </span>
                            </div>
                          ))}
                        </div>
                        {data.tracked_links.length > 10 && (
                          <Pagination
                            count={data.tracked_links.length}
                            page={linksPage}
                            pageSize={10}
                            onPageChange={setLinksPage}
                            itemName="links"
                          />
                        )}
                      </>
                    )}
                  </div>

                  {selectedLinkId && (
                    <div className="rounded-xl border border-border bg-white overflow-hidden">
                      <div className="px-4 py-2.5 border-b border-border bg-primary-50/40 flex items-center justify-between text-xs font-bold text-ink">
                        <span>Recipients Who Clicked Selected Link ({recTotalCount})</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedLinkId(null);
                            setRecPage(1);
                          }}
                          className="text-primary-600 hover:underline cursor-pointer"
                        >
                          Clear Filter
                        </button>
                      </div>
                      {recLoading ? (
                        <p className="p-6 text-center text-xs text-ink-muted">Loading clickers...</p>
                      ) : recRows.length === 0 ? (
                        <p className="p-6 text-center text-xs text-ink-muted">No human clicks logged for this link yet.</p>
                      ) : (
                        <>
                          <div className="divide-y divide-border">
                            {recRows.map((r) => (
                              <div key={r.id} className="px-4 py-2 flex items-center justify-between text-xs">
                                <div>
                                  <p className="font-bold text-ink">{r.name || r.email}</p>
                                  <p className="font-mono text-[11px] text-ink-faint">{r.email}</p>
                                </div>
                                <span className="text-[11px] font-semibold text-primary-700">
                                  {r.clicked_count ?? 0} clicks
                                </span>
                              </div>
                            ))}
                          </div>
                          <Pagination
                            count={recTotalCount}
                            page={recPage}
                            pageSize={20}
                            onPageChange={setRecPage}
                            itemName="clickers"
                          />
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "recipients" && (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {SEGMENT_TABS.map((st) => {
                        const cnt = segCounts[st.key];
                        return (
                          <button
                            key={st.key}
                            type="button"
                            onClick={() => {
                              setSegment(st.key);
                              setSelectedLinkId(null);
                              setRecPage(1);
                            }}
                            className={clsx(
                              "rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer",
                              segment === st.key
                                ? "border-primary-500 bg-primary-500 text-white"
                                : "border-border bg-white text-ink hover:bg-surface-hover"
                            )}
                          >
                            {st.label}{cnt !== undefined ? ` (${cnt})` : ""}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2">
                      {canAdd && recRows.length > 0 && (
                        <Button type="button" variant="secondary" size="sm" loading={savingGroup} onClick={handleSaveSegmentGroup}>
                          <FolderPlus className="h-3.5 w-3.5 text-primary-600" /> Save Segment as Lead Group
                        </Button>
                      )}
                      {canSubmit && recRows.length > 0 && ["all", "unopened", "opened_no_click", "clicked", "failed"].includes(segment) && (
                        <Button type="button" variant="primary" size="sm" onClick={() => onRequestRerun(camp, segment)}>
                          <RotateCcw className="h-3.5 w-3.5" /> Re-Run Segment
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                      <input
                        type="text"
                        value={recSearch}
                        onChange={(e) => {
                          setRecSearch(e.target.value);
                          setRecPage(1);
                        }}
                        placeholder="Search recipients by name, company, or email..."
                        className="h-9 w-full rounded-lg border border-border bg-white pl-9 pr-3 text-xs"
                      />
                    </div>
                    <select
                      value={sourceFilter}
                      onChange={(e) => {
                        setSourceFilter(e.target.value);
                        setRecPage(1);
                      }}
                      className="h-9 rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-ink"
                    >
                      <option value="">All Sources</option>
                      <option value="lead_group">Lead Group</option>
                      <option value="lead_book">Leads Book</option>
                      <option value="manual">Manual Entry</option>
                      <option value="crm_client">CRM Client</option>
                    </select>
                  </div>

                  <div className="rounded-xl border border-border bg-white overflow-hidden">
                    {recLoading ? (
                      <div className="p-10 text-center text-xs text-ink-muted">
                        <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-primary-500" /> Loading recipients...
                      </div>
                    ) : recRows.length === 0 ? (
                      <p className="p-10 text-center text-xs text-ink-muted">No recipients in this segment.</p>
                    ) : (
                      <>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-surface-sunken border-b border-border text-[10.5px] font-bold uppercase text-ink-faint">
                              <tr>
                                <th className="px-4 py-2">Contact &amp; Email</th>
                                <th className="px-3 py-2">Source</th>
                                <th className="px-3 py-2">Delivery Outcome</th>
                                <th className="px-3 py-2">Engagement</th>
                                <th className="px-4 py-2">Detail / Auto-Reply</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {recRows.map((r) => (
                                <tr key={r.id} className="hover:bg-surface-hover/40">
                                  <td className="px-4 py-2">
                                    <p className="font-bold text-ink">{r.name || "—"}</p>
                                    <p className="font-mono text-[11px] text-primary-600">{r.email}</p>
                                  </td>
                                  <td className="px-3 py-2">
                                    <span className="inline-block rounded-md border border-border bg-surface-sunken/50 px-2 py-0.5 text-[10.5px] font-semibold text-ink-muted capitalize">
                                      {(r.source || "lead_book").replaceAll("_", " ")}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2">
                                    <span
                                      className={clsx(
                                        "rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase",
                                        r.delivery_outcome === "accepted"
                                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                          : r.delivery_outcome === "auto_replied"
                                            ? "border-purple-200 bg-purple-50 text-purple-700"
                                            : r.status === "failed"
                                              ? "border-rose-200 bg-rose-50 text-rose-700"
                                              : "border-slate-200 bg-slate-100 text-slate-600"
                                      )}
                                    >
                                      {r.delivery_outcome || r.status} {r.smtp_code ? `(${r.smtp_code})` : ""}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-[11px] font-semibold">
                                    <span className="text-emerald-700 mr-2">{r.opened_count ?? 0} opens</span>
                                    <span className="text-primary-600">{r.clicked_count ?? 0} clicks</span>
                                  </td>
                                  <td className="px-4 py-2 max-w-xs truncate text-[11px] text-ink-muted" title={r.error_message || r.auto_reply_subject}>
                                    {r.auto_reply_subject
                                      ? `[Auto-Reply] ${r.auto_reply_subject}`
                                      : r.error_message || (r.sent_at ? new Date(r.sent_at).toLocaleString("en-IN") : "—")}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <Pagination
                          count={recTotalCount}
                          page={recPage}
                          pageSize={20}
                          onPageChange={setRecPage}
                          itemName="recipients"
                        />
                      </>
                    )}
                  </div>
                </div>
              )}

              {activeTab === "preview" && (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-ink">Template: {camp.template_name || "Snapshot"}</span>
                      <span className="text-ink-faint">·</span>
                      <span className="text-ink-muted">Delay: {camp.delay_seconds}s</span>
                    </div>
                    <div className="inline-flex rounded-lg border border-border bg-white p-0.5 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setPreviewDevice("desktop")}
                        className={clsx(
                          "inline-flex items-center gap-1 rounded px-2.5 py-1 cursor-pointer",
                          previewDevice === "desktop" ? "bg-primary-500 text-white" : "text-ink-muted"
                        )}
                      >
                        <Monitor className="h-3.5 w-3.5" /> Desktop
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewDevice("mobile")}
                        className={clsx(
                          "inline-flex items-center gap-1 rounded px-2.5 py-1 cursor-pointer",
                          previewDevice === "mobile" ? "bg-primary-500 text-white" : "text-ink-muted"
                        )}
                      >
                        <Smartphone className="h-3.5 w-3.5" /> Mobile
                      </button>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-white p-3 flex justify-center">
                    <iframe
                      title="Sent Campaign HTML Preview"
                      sandbox=""
                      srcDoc={data.html_snapshot || "<p>No HTML snapshot saved for this campaign.</p>"}
                      className={clsx(
                        "h-[460px] rounded-lg border border-border bg-white transition-all",
                        previewDevice === "mobile" ? "w-[375px]" : "w-full"
                      )}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
