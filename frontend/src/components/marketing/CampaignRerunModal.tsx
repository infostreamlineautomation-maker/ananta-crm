"use client";

import { useEffect, useState } from "react";
import { Calendar, Play, RotateCcw, X } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";
import { MarketingCampaign, MarketingTemplate } from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface CampaignRerunModalProps {
  campaign: MarketingCampaign | null;
  defaultSegment?: string;
  templates: MarketingTemplate[];
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}

export function CampaignRerunModal({
  campaign,
  defaultSegment = "unopened",
  templates,
  onClose,
  onSuccess,
}: CampaignRerunModalProps) {
  const toast = useToast();

  const [segment, setSegment] = useState(defaultSegment);
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [templateId, setTemplateId] = useState<string>("");
  const [delaySeconds, setDelaySeconds] = useState("2.0");
  const [dispatchMode, setDispatchMode] = useState<"now" | "schedule" | "draft">("now");
  const [scheduledFor, setScheduledFor] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!campaign) return;
    const seg = defaultSegment || "unopened";
    setSegment(seg);
    setName(`${campaign.name} — ${seg === "all" ? "Re-Run" : `Follow-Up (${seg})`}`);
    setSubject(seg === "all" ? campaign.subject : `Re: ${campaign.subject}`);
    setTemplateId(campaign.template ? String(campaign.template) : "");
    setDelaySeconds(campaign.delay_seconds || "2.0");
    setDispatchMode("now");
    setScheduledFor("");
  }, [campaign, defaultSegment]);

  if (!campaign) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!campaign) return;
    if (dispatchMode === "schedule" && !scheduledFor) {
      toast.error("Choose a date and time for scheduled send.");
      return;
    }
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        segment,
        name: name.trim(),
        subject: subject.trim(),
        delay_seconds: delaySeconds || "2.0",
        launch_now: dispatchMode === "now",
      };
      if (templateId) payload.template = Number(templateId);
      if (dispatchMode === "schedule" && scheduledFor) {
        payload.scheduled_for = new Date(scheduledFor).toISOString();
      }
      const created = await apiFetch<MarketingCampaign>(
        `/api/marketing/campaigns/${campaign.id}/rerun/`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        }
      );
      toast.success(
        dispatchMode === "now"
          ? `Follow-up campaign launched to ${created.total_recipients} contact(s)!`
          : dispatchMode === "schedule"
            ? `Scheduled for ${created.total_recipients} contact(s).`
            : `Saved draft with ${created.total_recipients} contact(s).`
      );
      await onSuccess();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not create follow-up campaign.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <Card className="w-full max-w-lg p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-extrabold text-ink flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-primary-500" />
              Re-Run / Follow-Up Campaign
            </h3>
            <p className="text-xs text-ink-muted">Source: {campaign.name}</p>
          </div>
          <button type="button" onClick={onClose} className="text-ink-faint hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3.5 text-xs">
          <div>
            <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">
              Target Audience Segment
            </label>
            <select
              value={segment}
              onChange={(e) => {
                const seg = e.target.value;
                setSegment(seg);
                setSubject(seg === "all" ? campaign.subject : `Re: ${campaign.subject}`);
              }}
              className="h-9 w-full rounded-lg border border-border bg-white px-2.5 font-semibold text-ink"
            >
              <option value="unopened">Unopened Only (Did not open first email)</option>
              <option value="opened_no_click">Opened, Not Clicked (Warm Nudge)</option>
              <option value="clicked">Hot Clickers Only (High-Intent Pitch)</option>
              <option value="failed">Failed Recipients Only</option>
              <option value="all">All Active Original Recipients (Skips Unsubscribed)</option>
            </select>
            <p className="mt-1 text-[10.5px] text-ink-faint">
              Automatically excludes anyone who opted out or was domain-blocked since the original run.
            </p>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">
              Campaign Name *
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 w-full rounded-lg border border-border px-3"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">
              Email Subject *
            </label>
            <input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="h-9 w-full rounded-lg border border-border px-3"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Template</label>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="h-9 w-full rounded-lg border border-border bg-white px-2.5"
              >
                <option value="">Keep Original HTML Snapshot</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">Delay (sec)</label>
              <input
                type="number"
                step="0.5"
                min="0"
                max="60"
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(e.target.value)}
                className="h-9 w-full rounded-lg border border-border px-3"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1.5">Dispatch Timing</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { key: "now" as const, label: "Send Now" },
                { key: "schedule" as const, label: "Schedule Time" },
                { key: "draft" as const, label: "Save Draft" },
              ].map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setDispatchMode(m.key)}
                  className={`rounded-lg border px-2.5 py-2 font-semibold cursor-pointer ${
                    dispatchMode === m.key
                      ? "border-primary-500 bg-primary-50 text-primary-700"
                      : "border-border bg-white text-ink-muted"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {dispatchMode === "schedule" && (
              <div className="mt-2 flex items-center gap-2">
                <Calendar className="h-4 w-4 text-primary-500 shrink-0" />
                <input
                  type="datetime-local"
                  required
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border px-3"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>
              <Play className="h-3.5 w-3.5" />
              {dispatchMode === "now" ? "Launch Campaign" : dispatchMode === "schedule" ? "Schedule Campaign" : "Save Draft"}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
