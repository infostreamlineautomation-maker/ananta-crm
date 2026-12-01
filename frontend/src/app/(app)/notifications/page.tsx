"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import {
  ArrowLeft,
  Bell,
  CheckCheck,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  Shield,
  Tag,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { apiFetch, ApiError, Paginated } from "@/lib/api";
import {
  InboxMessage,
  InboxThread,
  InboxTimelineItem,
  NotificationEntry,
} from "@/lib/types";
import { useToast } from "@/components/ui/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { usePersistentState } from "@/lib/usePersistentState";

const EVENT_TONE: Record<string, string> = {
  order_created: "bg-slate-400",
  payment_pending: "bg-warning-500",
  payment_advance: "bg-sky-500",
  payment_partial: "bg-amber-500",
  payment_received: "bg-emerald-500",
  delivery_pending: "bg-amber-500",
  delivery_in_process: "bg-blue-500",
  delivery_ready: "bg-teal-500",
  delivery_delivered: "bg-emerald-600",
  price_updated: "bg-violet-500",
  client_order_requested: "bg-amber-500",
  order_approved: "bg-emerald-500",
  order_rejected: "bg-rose-500",
  quotation_sent: "bg-indigo-500",
  quotation_accepted: "bg-emerald-500",
  quotation_revision: "bg-amber-500",
  quotation_rejected: "bg-rose-500",
};

interface ContextTagOption {
  orders: { id: number; order_no: string; project_title: string }[];
  quotations: { id: number; quotation_no: string; subject: string }[];
}

function dateGroup(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(d, today)) return "Today";
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function formatShortTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  }
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export default function NotificationsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { user, can, isClientUser } = useAuth();

  const initialClientParam = Number(searchParams?.get("client_id") || 0) || null;
  const initialChannelParam = searchParams?.get("channel") === "team" ? "team" : null;

  const [viewMode, setViewMode] = useState<"inbox" | "alerts">("inbox");

  // Inbox state
  const [threads, setThreads] = useState<InboxThread[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [canSendBackend, setCanSendBackend] = useState(true);
  const [threadSearch, setThreadSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [mobileShowChat, setMobileShowChat] = useState(false);

  // Active timeline state
  const [timeline, setTimeline] = useState<InboxTimelineItem[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [contextTags, setContextTags] = useState<ContextTagOption>({ orders: [], quotations: [] });
  const serverTimeRef = useRef<string | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Composer state
  const [body, setBody] = useState("");
  const [selectedOrderTag, setSelectedOrderTag] = useState<string>("");
  const [selectedQuoteTag, setSelectedQuoteTag] = useState<string>("");
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  // Alerts list state
  const [notifications, setNotifications] = useState<NotificationEntry[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [alertFilter, setAlertFilter] = usePersistentState<"all" | "unread">(
    "crm_filter_notifications_status",
    "all"
  );

  const canReply = useMemo(() => {
    if (isClientUser) return can("notifications", "view");
    return (
      canSendBackend &&
      (Boolean(user?.is_superuser) ||
        can("notifications", "add") ||
        can("notifications", "edit"))
    );
  }, [isClientUser, can, canSendBackend, user]);

  const activeThread = useMemo(
    () => threads.find((t) => t.key === selectedKey) || null,
    [threads, selectedKey]
  );

  const loadThreads = useCallback(
    async (silent = false) => {
      if (!silent) {
        setThreadsLoading(true);
        setThreadsError(null);
      }
      try {
        const res = await apiFetch<{ threads: InboxThread[]; can_send?: boolean }>(
          "/api/notifications/inbox-threads/"
        );
        const list = res.threads || [];
        setThreads(list);
        if (typeof res.can_send === "boolean") setCanSendBackend(res.can_send);

        setSelectedKey((prev) => {
          if (initialChannelParam === "team" && list.some((t) => t.key === "team")) {
            return "team";
          }
          if (initialClientParam && list.some((t) => t.key === `client:${initialClientParam}`)) {
            return `client:${initialClientParam}`;
          }
          if (prev && list.some((t) => t.key === prev)) return prev;
          if (isClientUser && list.length > 0) return list[0].key;
          const firstClient = list.find((t) => t.channel === "client");
          return firstClient?.key || list[0]?.key || null;
        });
      } catch (err) {
        if (!silent) {
          setThreadsError(err instanceof ApiError ? err.message : "Could not load conversations.");
        }
      } finally {
        if (!silent) setThreadsLoading(false);
      }
    },
    [initialChannelParam, initialClientParam, isClientUser]
  );

  const loadFeed = useCallback(
    async (thread: InboxThread, incremental = false) => {
      const params = new URLSearchParams();
      params.set("channel", thread.channel);
      if (thread.client_id) params.set("client_id", String(thread.client_id));
      if (incremental && serverTimeRef.current) {
        params.set("since", serverTimeRef.current);
        params.set("silent", "1");
      } else {
        setFeedLoading(true);
      }

      try {
        const res = await apiFetch<{
          timeline: InboxTimelineItem[];
          server_time: string;
          context_tags?: ContextTagOption | null;
        }>(`/api/notifications/thread-feed/?${params.toString()}`);

        serverTimeRef.current = res.server_time;
        if (!incremental) {
          setTimeline(res.timeline || []);
          if (res.context_tags) {
            setContextTags(res.context_tags);
          } else {
            setContextTags({ orders: [], quotations: [] });
          }
          setThreads((prev) =>
            prev.map((t) => (t.key === thread.key ? { ...t, unread_count: 0 } : t))
          );
          window.dispatchEvent(new Event("ananta:notifications-updated"));
          setTimeout(() => {
            if (timelineScrollRef.current) {
              timelineScrollRef.current.scrollTop = timelineScrollRef.current.scrollHeight;
            }
          }, 50);
        } else if (res.timeline && res.timeline.length > 0) {
          setTimeline((prev) => {
            const seen = new Set(prev.map((x) => x.uid));
            const merged = [...prev];
            for (const item of res.timeline) {
              if (!seen.has(item.uid)) merged.push(item);
            }
            merged.sort((a, b) => a.created_at.localeCompare(b.created_at));
            return merged;
          });
          setTimeout(() => {
            if (timelineScrollRef.current) {
              timelineScrollRef.current.scrollTop = timelineScrollRef.current.scrollHeight;
            }
          }, 50);
        }
      } catch {
        // Ignore background poll failures
      } finally {
        if (!incremental) setFeedLoading(false);
      }
    },
    []
  );

  const loadAlerts = useCallback(async () => {
    setAlertsLoading(true);
    setAlertsError(null);
    try {
      const res = await apiFetch<Paginated<NotificationEntry>>(
        "/api/notifications/?page_size=100"
      );
      const visible = res.results.filter((n) => n.requires_action || !n.is_dismissed);
      visible.sort(
        (a, b) => Number(Boolean(b.requires_action)) - Number(Boolean(a.requires_action))
      );
      setNotifications(visible);
    } catch (err) {
      setAlertsError(err instanceof ApiError ? err.message : "Could not load notifications.");
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadThreads(false);
    const onOrderUpdate = () => {
      loadThreads(true);
      if (viewMode === "alerts") loadAlerts();
    };
    window.addEventListener("ananta:order-requests-updated", onOrderUpdate);
    return () => {
      window.removeEventListener("ananta:order-requests-updated", onOrderUpdate);
    };
  }, [loadThreads, loadAlerts, viewMode]);

  useEffect(() => {
    if (viewMode === "alerts") {
      loadAlerts();
    }
  }, [viewMode, loadAlerts]);

  useEffect(() => {
    if (!activeThread || viewMode !== "inbox") return;
    serverTimeRef.current = null;
    setSelectedOrderTag("");
    setSelectedQuoteTag("");
    loadFeed(activeThread, false);

    // Lightweight delta polling every 12s strictly paused when tab is hidden
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadFeed(activeThread, true);
        loadThreads(true);
      }
    }, 12000);

    const onVis = () => {
      if (document.visibilityState === "visible") {
        loadFeed(activeThread, true);
        loadThreads(true);
      }
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [activeThread?.key, viewMode, loadFeed, loadThreads]);

  async function handleSendMessage(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!activeThread || sending) return;
    const trimmed = body.trim();
    if (!trimmed && !attachmentFile) return;

    setSending(true);
    try {
      let created: InboxMessage;
      if (attachmentFile) {
        const fd = new FormData();
        fd.append("channel", activeThread.channel);
        if (activeThread.client_id) fd.append("client", String(activeThread.client_id));
        if (trimmed) fd.append("body", trimmed);
        if (selectedOrderTag) fd.append("order", selectedOrderTag);
        if (selectedQuoteTag) fd.append("quotation", selectedQuoteTag);
        fd.append("attachment", attachmentFile);
        created = await apiFetch<InboxMessage>("/api/notifications/send-message/", {
          method: "POST",
          body: fd,
        });
      } else {
        created = await apiFetch<InboxMessage>("/api/notifications/send-message/", {
          method: "POST",
          body: JSON.stringify({
            channel: activeThread.channel,
            client: activeThread.client_id,
            body: trimmed,
            order: selectedOrderTag ? Number(selectedOrderTag) : null,
            quotation: selectedQuoteTag ? Number(selectedQuoteTag) : null,
          }),
        });
      }

      const item: InboxTimelineItem = {
        uid: `msg-${created.id}`,
        kind: "message",
        created_at: created.created_at,
        message: created,
      };
      setTimeline((prev) => [...prev, item]);
      serverTimeRef.current = created.created_at;
      setBody("");
      setAttachmentFile(null);
      setSelectedOrderTag("");
      setSelectedQuoteTag("");
      setTimeout(() => {
        if (timelineScrollRef.current) {
          timelineScrollRef.current.scrollTop = timelineScrollRef.current.scrollHeight;
        }
      }, 50);
      loadThreads(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not send message.");
    } finally {
      setSending(false);
    }
  }

  async function markRead(n: NotificationEntry) {
    if (n.is_read || n.requires_action) return;
    setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
    try {
      await apiFetch(`/api/notifications/${n.id}/read/`, { method: "POST" });
      window.dispatchEvent(new Event("ananta:notifications-updated"));
    } catch {}
  }

  async function markAllAlertsRead() {
    setNotifications((prev) =>
      prev.map((x) => (x.requires_action ? x : { ...x, is_read: true }))
    );
    try {
      await apiFetch("/api/notifications/mark-all-read/", { method: "POST" });
      window.dispatchEvent(new Event("ananta:notifications-updated"));
      toast.success("All alerts marked as read.");
    } catch {}
  }

  function handleAlertClick(n: NotificationEntry) {
    if (!n.requires_action) markRead(n);
    if (n.event_type === "client_order_requested" && !isClientUser) {
      router.push(n.order ? `/order-requests?highlight=${n.order}` : "/order-requests");
      return;
    }
    if (n.quotation) {
      router.push(`/quotations/${n.quotation}`);
      return;
    }
    if (n.order) {
      router.push(`/orders/${n.order}`);
      return;
    }
  }

  async function dismissAlert(n: NotificationEntry) {
    setNotifications((prev) => prev.filter((x) => x.id !== n.id));
    try {
      await apiFetch(`/api/notifications/${n.id}/dismiss/`, { method: "POST" });
      window.dispatchEvent(new Event("ananta:notifications-updated"));
    } catch {}
  }

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q) ||
        t.preview.toLowerCase().includes(q)
    );
  }, [threads, threadSearch]);

  const timelineGroups = useMemo(() => {
    const groups: { label: string; items: InboxTimelineItem[] }[] = [];
    for (const item of timeline) {
      const label = dateGroup(item.created_at);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [timeline]);

  const visibleAlerts =
    alertFilter === "unread" ? notifications.filter((n) => !n.is_read) : notifications;
  const alertGroups = useMemo(() => {
    const groups: { label: string; items: NotificationEntry[] }[] = [];
    const actionItems = visibleAlerts.filter((n) => n.requires_action);
    if (actionItems.length > 0) {
      groups.push({ label: "Action Required", items: actionItems });
    }
    const byDate = new Map<string, NotificationEntry[]>();
    for (const n of visibleAlerts) {
      if (n.requires_action) continue;
      const label = dateGroup(n.created_at);
      const bucket = byDate.get(label);
      if (bucket) {
        bucket.push(n);
      } else {
        byDate.set(label, [n]);
      }
    }
    for (const [label, items] of byDate.entries()) {
      groups.push({ label, items });
    }
    return groups;
  }, [visibleAlerts]);

  return (
    <div className="flex flex-col gap-4">
      {/* Top Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-border bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setViewMode("inbox")}
            className={clsx(
              "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer",
              viewMode === "inbox"
                ? "bg-primary-500 text-white shadow-xs"
                : "text-ink-muted hover:text-ink"
            )}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Inbox &amp; Chat</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("alerts")}
            className={clsx(
              "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer",
              viewMode === "alerts"
                ? "bg-primary-500 text-white shadow-xs"
                : "text-ink-muted hover:text-ink"
            )}
          >
            <Bell className="h-3.5 w-3.5" />
            <span>All Alerts Feed</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {viewMode === "alerts" && (
            <>
              <div className="flex rounded-md border border-border bg-white p-0.5 shadow-2xs">
                {(["all", "unread"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setAlertFilter(f)}
                    className={clsx(
                      "rounded px-3 py-1 text-xs font-semibold capitalize transition-colors cursor-pointer",
                      alertFilter === f
                        ? "bg-primary-500 text-white shadow-2xs"
                        : "text-ink-muted hover:text-ink"
                    )}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={markAllAlertsRead}>
                <CheckCheck className="h-3.5 w-3.5" /> Mark all read
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              if (viewMode === "inbox") {
                loadThreads(false);
                if (activeThread) loadFeed(activeThread, false);
              } else {
                loadAlerts();
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {/* MODE 1: WHATSAPP-STYLE SPLIT-PANE INBOX */}
      {viewMode === "inbox" ? (
        <Card className="overflow-hidden border border-border shadow-xs">
          <div className="grid grid-cols-1 md:grid-cols-12 h-[calc(100vh-185px)] min-h-[500px] overflow-hidden">
            {/* Left Sidebar: Threads */}
            <div
              className={clsx(
                "md:col-span-4 lg:col-span-4 border-r border-border flex flex-col bg-surface h-full min-h-0 overflow-hidden",
                mobileShowChat ? "hidden md:flex" : "flex"
              )}
            >
              <div className="p-3 border-b border-border bg-surface-sunken/30">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                  <input
                    type="text"
                    value={threadSearch}
                    onChange={(e) => setThreadSearch(e.target.value)}
                    placeholder={
                      isClientUser ? "Search messages..." : "Search clients or team chat..."
                    }
                    className="h-9 w-full rounded-lg border border-border bg-white pl-8 pr-3 text-xs text-ink placeholder:text-ink-faint focus:border-primary-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-border/60">
                {threadsLoading && threads.length === 0 ? (
                  <p className="p-6 text-center text-xs text-ink-faint">Loading conversations...</p>
                ) : threadsError && threads.length === 0 ? (
                  <p className="p-6 text-center text-xs text-rose-600">{threadsError}</p>
                ) : filteredThreads.length === 0 ? (
                  <p className="p-6 text-center text-xs text-ink-faint">No conversations found.</p>
                ) : (
                  filteredThreads.map((t) => {
                    const isActive = t.key === activeThread?.key;
                    const isTeam = t.channel === "team";
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => {
                          setSelectedKey(t.key);
                          setMobileShowChat(true);
                        }}
                        className={clsx(
                          "w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors cursor-pointer",
                          isActive
                            ? "bg-primary-50/80 border-l-4 border-primary-600"
                            : "hover:bg-surface-hover border-l-4 border-transparent"
                        )}
                      >
                        <div
                          className={clsx(
                            "h-9 w-9 rounded-full flex items-center justify-center shrink-0 text-xs font-extrabold",
                            isTeam
                              ? "bg-slate-800 text-white"
                              : isActive
                              ? "bg-primary-600 text-white"
                              : "bg-primary-100 text-primary-800"
                          )}
                        >
                          {isTeam ? (
                            <Users className="h-4 w-4" />
                          ) : (
                            t.title.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-bold text-ink">
                              {t.title}
                            </span>
                            <span className="shrink-0 text-[10.5px] text-ink-faint">
                              {formatShortTime(t.last_at)}
                            </span>
                          </div>
                          {t.subtitle && (
                            <p className="truncate text-[11px] text-ink-muted">{t.subtitle}</p>
                          )}
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <p className="truncate text-xs text-ink-muted">{t.preview}</p>
                            <div className="flex items-center gap-1 shrink-0">
                              {t.pending_approvals > 0 && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-900"
                                  title="Client order request awaiting response"
                                >
                                  <Clock className="h-2.5 w-2.5" />
                                  {t.pending_approvals}
                                </span>
                              )}
                              {t.unread_count > 0 && (
                                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-[10px] font-bold text-white">
                                  {t.unread_count}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Pane: Conversation Timeline + Composer */}
            <div
              className={clsx(
                "md:col-span-8 lg:col-span-8 flex flex-col bg-[#faf7f5] h-full min-h-0 overflow-hidden",
                mobileShowChat ? "flex" : "hidden md:flex"
              )}
            >
              {!activeThread ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-ink-faint">
                  <MessageSquare className="h-10 w-10 mb-2 opacity-40" />
                  <p className="text-sm font-semibold">Select a conversation to view updates and chat</p>
                </div>
              ) : (
                <>
                  {/* Chat Header */}
                  <div className="flex items-center justify-between gap-3 border-b border-border bg-white px-4 py-3 shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => setMobileShowChat(false)}
                        className="md:hidden p-1.5 rounded-lg hover:bg-surface-sunken text-ink-muted"
                        aria-label="Back to conversations"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <div
                        className={clsx(
                          "h-9 w-9 rounded-full flex items-center justify-center shrink-0 text-xs font-extrabold",
                          activeThread.channel === "team"
                            ? "bg-slate-800 text-white"
                            : "bg-primary-100 text-primary-800"
                        )}
                      >
                        {activeThread.channel === "team" ? (
                          <Users className="h-4 w-4" />
                        ) : (
                          activeThread.title.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="truncate text-sm font-extrabold text-ink">
                            {activeThread.title}
                          </h2>
                          {activeThread.channel === "team" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-300 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                              <Shield className="h-2.5 w-2.5" /> Internal Only
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              Client-Visible Thread
                            </span>
                          )}
                        </div>
                        {activeThread.subtitle && (
                          <p className="truncate text-xs text-ink-muted">{activeThread.subtitle}</p>
                        )}
                      </div>
                    </div>

                    {!isClientUser && activeThread.client_id && (
                      <div className="flex items-center gap-2 shrink-0">
                        {activeThread.pending_approvals > 0 && (
                          <Link href="/order-requests">
                            <Button type="button" variant="primary" size="sm">
                              <Clock className="h-3.5 w-3.5" /> Review Requests ({activeThread.pending_approvals})
                            </Button>
                          </Link>
                        )}
                        <Link href={`/clients/${activeThread.client_id}`}>
                          <Button type="button" variant="secondary" size="sm">
                            <span>Client Profile</span>
                            <ExternalLink className="h-3 w-3" />
                          </Button>
                        </Link>
                      </div>
                    )}
                  </div>

                  {/* Scrollable Timeline */}
                  <div ref={timelineScrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
                    {feedLoading ? (
                      <p className="py-12 text-center text-xs text-ink-faint">Loading timeline...</p>
                    ) : timeline.length === 0 ? (
                      <div className="py-14 text-center">
                        <p className="text-sm font-semibold text-ink-muted">No updates or messages yet.</p>
                        <p className="text-xs text-ink-faint mt-1">
                          Send a message below to start the conversation.
                        </p>
                      </div>
                    ) : (
                      timelineGroups.map((grp) => (
                        <div key={grp.label} className="space-y-2.5">
                          <div className="flex justify-center">
                            <span className="rounded-full bg-white/90 border border-border px-3 py-0.5 text-[11px] font-bold text-ink-muted shadow-2xs">
                              {grp.label}
                            </span>
                          </div>

                          {grp.items.map((item) => {
                            if (item.kind === "system" && item.notification) {
                              const n = item.notification;
                              const targetUrl =
                                n.event_type === "client_order_requested" && !isClientUser
                                  ? `/order-requests?highlight=${n.order}`
                                  : n.quotation
                                  ? `/quotations/${n.quotation}`
                                  : n.order
                                  ? `/orders/${n.order}`
                                  : null;

                              return (
                                <div key={item.uid} className="flex justify-center">
                                  <div
                                    className={clsx(
                                      "w-full max-w-xl rounded-xl border px-3.5 py-2.5 shadow-2xs text-xs",
                                      n.requires_action
                                        ? "border-amber-300 bg-amber-50/90"
                                        : "border-border bg-white/95"
                                    )}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span
                                          className={clsx(
                                            "h-2 w-2 rounded-full shrink-0",
                                            EVENT_TONE[n.event_type] || "bg-ink-faint"
                                          )}
                                        />
                                        <span className="font-bold text-ink">{n.title}</span>
                                        {n.requires_action && (
                                          <span className="rounded-full bg-amber-200 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-950">
                                            Action Required
                                          </span>
                                        )}
                                      </div>
                                      <span className="shrink-0 text-[10.5px] text-ink-faint">
                                        {formatShortTime(n.created_at)}
                                      </span>
                                    </div>
                                    {n.message && (
                                      <p className="mt-1 text-ink-muted leading-relaxed pl-4">
                                        {n.message}
                                      </p>
                                    )}
                                    <div className="mt-1.5 pl-4 flex flex-wrap items-center gap-2">
                                      {targetUrl && (
                                        <Link
                                          href={targetUrl}
                                          className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-primary-600 hover:underline"
                                        >
                                          <span>
                                            {n.quotation_no || n.order_no || "Open Details"}
                                          </span>
                                          <ExternalLink className="h-3 w-3" />
                                        </Link>
                                      )}
                                      {canReply && (n.order || n.quotation) && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (n.order) {
                                              setSelectedOrderTag(String(n.order));
                                              setSelectedQuoteTag("");
                                            } else if (n.quotation) {
                                              setSelectedQuoteTag(String(n.quotation));
                                              setSelectedOrderTag("");
                                            }
                                          }}
                                          className="text-[11px] font-semibold text-ink-muted hover:text-primary-600 cursor-pointer"
                                        >
                                          • Reply referencing this
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            if (item.kind === "message" && item.message) {
                              const m = item.message;
                              const isImg =
                                m.attachment_name &&
                                /\.(png|jpe?g|webp|gif)$/i.test(m.attachment_name);
                              return (
                                <div
                                  key={item.uid}
                                  className={clsx(
                                    "flex",
                                    m.is_mine ? "justify-end" : "justify-start"
                                  )}
                                >
                                  <div
                                    className={clsx(
                                      "max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 shadow-2xs border text-sm",
                                      m.is_mine
                                        ? "bg-primary-50 border-primary-200 text-ink rounded-br-xs"
                                        : "bg-white border-border text-ink rounded-bl-xs"
                                    )}
                                  >
                                    <div className="flex items-center gap-1.5 mb-1">
                                      <span className="text-[11px] font-extrabold text-ink">
                                        {m.is_mine ? "You" : m.sender_name}
                                      </span>
                                      <span
                                        className={clsx(
                                          "rounded px-1.5 py-0.2 text-[9.5px] font-bold uppercase",
                                          m.is_from_client
                                            ? "bg-emerald-100 text-emerald-800"
                                            : "bg-slate-100 text-slate-700"
                                        )}
                                      >
                                        {m.sender_role}
                                      </span>
                                    </div>

                                    {(m.order_no || m.quotation_no) && (
                                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                                        {m.order && m.order_no && (
                                          <Link
                                            href={`/orders/${m.order}`}
                                            className="inline-flex items-center gap-1 rounded bg-white/80 border border-primary-200 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-primary-700 hover:underline"
                                          >
                                            <Tag className="h-2.5 w-2.5" />
                                            {m.order_no}
                                          </Link>
                                        )}
                                        {m.quotation && m.quotation_no && (
                                          <Link
                                            href={`/quotations/${m.quotation}`}
                                            className="inline-flex items-center gap-1 rounded bg-white/80 border border-indigo-200 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-indigo-700 hover:underline"
                                          >
                                            <FileText className="h-2.5 w-2.5" />
                                            {m.quotation_no}
                                          </Link>
                                        )}
                                      </div>
                                    )}

                                    {m.body && (
                                      <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink">
                                        {m.body}
                                      </p>
                                    )}

                                    {m.attachment_url && (
                                      <div className="mt-2">
                                        {isImg ? (
                                          <a
                                            href={m.attachment_url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="block overflow-hidden rounded-lg border border-border bg-white"
                                          >
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                              src={m.attachment_url}
                                              alt={m.attachment_name || "Attachment"}
                                              className="max-h-48 w-auto object-contain"
                                            />
                                          </a>
                                        ) : (
                                          <a
                                            href={m.attachment_url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-primary-700 hover:underline"
                                          >
                                            <Paperclip className="h-3.5 w-3.5" />
                                            <span>{m.attachment_name || "Download Attachment"}</span>
                                          </a>
                                        )}
                                      </div>
                                    )}

                                    <div className="mt-1 text-right text-[10px] text-ink-faint">
                                      {formatShortTime(m.created_at)}
                                    </div>
                                  </div>
                                </div>
                              );
                            }
                            return null;
                          })}
                        </div>
                      ))
                    )}
                  </div>

                  {/* Composer */}
                  {canReply ? (
                    <form
                      onSubmit={handleSendMessage}
                      className="border-t border-border bg-white p-3 flex flex-col gap-2 shrink-0"
                    >
                      {(activeThread.channel === "client" &&
                        (contextTags.orders.length > 0 || contextTags.quotations.length > 0)) ||
                      attachmentFile ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {activeThread.channel === "client" && contextTags.orders.length > 0 && (
                            <select
                              value={selectedOrderTag}
                              onChange={(e) => {
                                setSelectedOrderTag(e.target.value);
                                if (e.target.value) setSelectedQuoteTag("");
                              }}
                              className="h-7 rounded-md border border-border bg-surface px-2 text-[11.5px] text-ink"
                            >
                              <option value="">Tag Order (optional)</option>
                              {contextTags.orders.map((o) => (
                                <option key={o.id} value={o.id}>
                                  {o.order_no}
                                  {o.project_title ? ` — ${o.project_title.slice(0, 25)}` : ""}
                                </option>
                              ))}
                            </select>
                          )}

                          {activeThread.channel === "client" &&
                            contextTags.quotations.length > 0 && (
                              <select
                                value={selectedQuoteTag}
                                onChange={(e) => {
                                  setSelectedQuoteTag(e.target.value);
                                  if (e.target.value) setSelectedOrderTag("");
                                }}
                                className="h-7 rounded-md border border-border bg-surface px-2 text-[11.5px] text-ink"
                              >
                                <option value="">Tag Quotation (optional)</option>
                                {contextTags.quotations.map((q) => (
                                  <option key={q.id} value={q.id}>
                                    {q.quotation_no}
                                    {q.subject ? ` — ${q.subject.slice(0, 25)}` : ""}
                                  </option>
                                ))}
                              </select>
                            )}

                          {attachmentFile && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 border border-primary-200 px-2.5 py-0.5 text-[11px] font-semibold text-primary-800">
                              <Paperclip className="h-3 w-3" />
                              <span className="max-w-[180px] truncate">{attachmentFile.name}</span>
                              <button
                                type="button"
                                onClick={() => setAttachmentFile(null)}
                                className="hover:text-rose-600 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          )}
                        </div>
                      ) : null}

                      <div className="flex items-end gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) setAttachmentFile(f);
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border text-ink-muted hover:bg-surface-sunken hover:text-ink cursor-pointer"
                          title="Attach image or file"
                        >
                          <Paperclip className="h-4 w-4" />
                        </button>
                        <textarea
                          rows={1}
                          value={body}
                          onChange={(e) => setBody(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              handleSendMessage();
                            }
                          }}
                          placeholder={
                            activeThread.channel === "team"
                              ? "Write an internal team message... (Enter to send)"
                              : "Write a message... (Enter to send, Shift+Enter for new line)"
                          }
                          className="min-h-10 max-h-28 flex-1 resize-none rounded-xl border border-border bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
                        />
                        <Button
                          type="submit"
                          variant="primary"
                          loading={sending}
                          disabled={sending || (!body.trim() && !attachmentFile)}
                          className="h-10 px-4 shrink-0"
                        >
                          <Send className="h-4 w-4" />
                          <span className="hidden sm:inline">Send</span>
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="border-t border-border bg-surface-sunken/40 px-4 py-2.5 text-center text-xs text-ink-muted">
                      Read-only access. Ask Admin for Notifications Add/Edit permission to reply here.
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </Card>
      ) : (
        /* MODE 2: FLAT ALERTS LOG */
        <div className="flex flex-col gap-4">
          {alertsError && (
            <Card className="px-5 py-6 text-center text-sm text-rose-600">
              {alertsError}
            </Card>
          )}
          {alertsLoading && notifications.length === 0 && (
            <Card className="px-5 py-16 text-center text-sm text-ink-faint">
              Loading notifications...
            </Card>
          )}
          {!alertsLoading && !alertsError && visibleAlerts.length === 0 && (
            <Card className="px-5 py-16 text-center text-sm text-ink-faint">
              You&apos;re all caught up.
            </Card>
          )}

          {alertGroups.map((group) => (
            <div key={group.label}>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                {group.label}
              </p>
              <Card className="divide-y divide-border overflow-hidden">
                {group.items.map((n) => (
                  <div
                    key={n.id}
                    onClick={() => handleAlertClick(n)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && handleAlertClick(n)}
                    className={clsx(
                      "group flex cursor-pointer items-center justify-between gap-3 px-5 py-3.5 transition-all hover:bg-surface-hover",
                      n.requires_action
                        ? "border-l-4 border-amber-500 bg-amber-50/60 hover:bg-amber-100/50"
                        : !n.is_read && "border-l-4 border-primary-500 bg-primary-50/20"
                    )}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span
                        className={clsx(
                          "mt-1.5 h-2 w-2 flex-none rounded-full",
                          EVENT_TONE[n.event_type] || "bg-ink-faint"
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-[13.5px] font-bold text-ink group-hover:text-primary-600 transition-colors">
                            {n.title}
                          </p>
                          {n.requires_action && (
                            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10.5px] font-bold text-amber-900">
                              Awaiting Response
                            </span>
                          )}
                        </div>
                        {n.message && (
                          <p className="text-[13px] text-ink-muted mt-0.5">{n.message}</p>
                        )}
                        <div className="mt-1 flex items-center gap-2 text-[12px] text-ink-faint">
                          {(n.quotation_no || n.order_no) && (
                            <span className="font-mono font-bold text-primary-600 bg-primary-50 px-1.5 py-0.2 rounded border border-primary-100">
                              {n.quotation_no || n.order_no}
                            </span>
                          )}
                          <span>
                            {new Date(n.created_at).toLocaleString("en-IN", {
                              day: "numeric",
                              month: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-none pl-2">
                      <span className="hidden sm:inline-flex text-xs font-semibold text-primary-600 group-hover:translate-x-0.5 transition-transform items-center gap-1">
                        {n.requires_action ? "Review Request" : "View Details"}{" "}
                        <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                      {!n.requires_action && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            dismissAlert(n);
                          }}
                          className="flex h-7 w-7 flex-none items-center justify-center rounded-md text-ink-faint hover:bg-surface-sunken hover:text-ink-muted transition-colors"
                          title="Dismiss"
                          aria-label="Dismiss notification"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
