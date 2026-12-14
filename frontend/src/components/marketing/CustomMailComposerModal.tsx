"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import {
  Bold,
  BookmarkPlus,
  Code2,
  Eye,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Mail,
  Monitor,
  MousePointerClick,
  PenLine,
  Smartphone,
  Sparkles,
  Underline,
  X,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";
import { MarketingTemplate } from "@/lib/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface CustomMailComposerModalProps {
  open: boolean;
  orgName: string;
  primaryColor: string;
  initialSubject: string;
  initialHtml: string;
  canSaveTemplate: boolean;
  onClose: () => void;
  onApply: (payload: { subject: string; html: string }) => void;
  onSavedAsTemplate?: (tpl: MarketingTemplate, subject: string) => void;
}

export function wrapCustomHtmlForPreview(rawHtml: string, orgName: string): string {
  const txt = (rawHtml || "").trim();
  if (!txt) {
    return `<div style="padding:32px;font-family:Arial,sans-serif;color:#64748b;font-size:13px;">Start typing your custom email...</div>`;
  }
  const lower = txt.toLowerCase();
  if (lower.includes("<html") || lower.includes("<body")) {
    return txt;
  }
  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
    `<body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">` +
    `<div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;font-size:14px;line-height:1.65;color:#1e293b;">` +
    `${txt}` +
    (orgName ? `<p style="margin:24px 0 0;font-size:12px;color:#64748b;">${orgName}</p>` : "") +
    `</div></body></html>`
  );
}

export function extractEditableBodyHtml(rawHtml: string): string {
  const txt = (rawHtml || "").trim();
  if (!txt) return "";
  const bodyMatch = txt.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    return bodyMatch[1].trim();
  }
  return txt;
}

export function CustomMailComposerModal({
  open,
  orgName,
  primaryColor,
  initialSubject,
  initialHtml,
  canSaveTemplate,
  onClose,
  onApply,
  onSavedAsTemplate,
}: CustomMailComposerModalProps) {
  const toast = useToast();
  const brandColor = primaryColor || "#C31432";

  const [subject, setSubject] = useState(initialSubject);
  const [mode, setMode] = useState<"visual" | "html" | "preview">("visual");
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [bodyHtml, setBodyHtml] = useState("");
  const editorRef = useRef<HTMLDivElement>(null);

  // Inline popovers for Link & Tracked CTA Button
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkText, setLinkText] = useState("Visit Website");
  const [linkUrl, setLinkUrl] = useState("https://");

  const [ctaPopoverOpen, setCtaPopoverOpen] = useState(false);
  const [ctaText, setCtaText] = useState("View Product Catalog");
  const [ctaUrl, setCtaUrl] = useState("https://");

  // Save as reusable template drawer
  const [saveTplOpen, setSaveTplOpen] = useState(false);
  const [tplName, setTplName] = useState("");
  const [savingTpl, setSavingTpl] = useState(false);

  const starters = useMemo(
    () => [
      {
        key: "note",
        label: "Clean Business Note",
        html:
          `<p>Hi {{ name }},</p>` +
          `<p>Hope you are doing well! I wanted to personally reach out from <strong>${orgName}</strong> regarding your upcoming packaging and print requirements.</p>` +
          `<p>Would you be open to a quick conversation this week so we can share updated samples and pricing for <strong>{{ company }}</strong>?</p>` +
          `<p>Best regards,<br/><strong>${orgName}</strong></p>`,
      },
      {
        key: "branded",
        label: "Branded Header + CTA",
        html:
          `<div style="border-bottom:3px solid ${brandColor};padding-bottom:12px;margin-bottom:18px;">` +
          `<h2 style="margin:0;color:${brandColor};font-size:20px;">${orgName}</h2>` +
          `<p style="margin:4px 0 0;font-size:12px;color:#64748b;">Custom Packaging &amp; Print Solutions</p>` +
          `</div>` +
          `<p>Dear {{ name }},</p>` +
          `<p>We have launched new certified production lines with faster turnaround times and competitive MOQ pricing for brands like <strong>{{ company }}</strong>.</p>` +
          `<div style="margin:22px 0;"><a href="https://example.com" style="display:inline-block;padding:11px 22px;background:${brandColor};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:13px;">Explore Latest Catalog &rarr;</a></div>` +
          `<p style="font-size:13px;color:#475569;">Simply reply directly to this email if you'd like custom samples shipped.</p>`,
      },
      {
        key: "spotlight",
        label: "Product Spotlight",
        html:
          `<h2 style="margin:0 0 12px;color:#0f172a;font-size:19px;">New Capabilities for {{ company }}</h2>` +
          `<p>Hello {{ name }},</p>` +
          `<p>Here is what our team at <strong>${orgName}</strong> can deliver this month:</p>` +
          `<ul><li>Food-grade laminated pouches &amp; barrier films</li><li>Mono cartons with metallic foil &amp; UV finishes</li><li>Rapid sampling with low export MOQs</li></ul>` +
          `<div style="margin:20px 0;"><a href="https://example.com" style="display:inline-block;padding:10px 20px;background:${brandColor};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:13px;">Request Custom Quote</a></div>`,
      },
    ],
    [orgName, brandColor]
  );

  useEffect(() => {
    if (!open) return;
    setSubject(initialSubject);
    const cleaned = extractEditableBodyHtml(initialHtml) || starters[0].html;
    setBodyHtml(cleaned);
    setMode("visual");
    setLinkPopoverOpen(false);
    setCtaPopoverOpen(false);
    setSaveTplOpen(false);
    setTplName("");
  }, [open, initialSubject, initialHtml, starters]);

  useEffect(() => {
    if (open && mode === "visual" && editorRef.current && editorRef.current.innerHTML !== bodyHtml) {
      editorRef.current.innerHTML = bodyHtml;
    }
  }, [open, mode, bodyHtml]);

  const currentHtmlForPreview = useMemo(
    () => wrapCustomHtmlForPreview(bodyHtml, orgName),
    [bodyHtml, orgName]
  );

  if (!open) return null;

  function syncFromDom() {
    if (editorRef.current) {
      setBodyHtml(editorRef.current.innerHTML);
    }
  }

  function execCmd(command: string, value?: string) {
    if (mode !== "visual") return;
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    syncFromDom();
  }

  function insertHtmlSnippet(snippet: string) {
    if (mode === "visual" && editorRef.current) {
      editorRef.current.focus();
      const inserted = document.execCommand("insertHTML", false, snippet);
      if (!inserted) {
        editorRef.current.innerHTML += snippet;
      }
      syncFromDom();
    } else {
      setBodyHtml((prev) => `${prev}\n${snippet}`);
    }
  }

  function handleApply() {
    const latestHtml = mode === "visual" && editorRef.current ? editorRef.current.innerHTML : bodyHtml;
    if (!latestHtml.trim()) {
      toast.error("Please write some email content first.");
      return;
    }
    const finalWrapped = wrapCustomHtmlForPreview(latestHtml, orgName);
    onApply({ subject: subject.trim(), html: finalWrapped });
    onClose();
  }

  async function handleSaveAsTemplate() {
    const latestHtml = mode === "visual" && editorRef.current ? editorRef.current.innerHTML : bodyHtml;
    if (!tplName.trim() || !latestHtml.trim()) {
      toast.error("Enter a template name and email body first.");
      return;
    }
    setSavingTpl(true);
    try {
      const wrapped = wrapCustomHtmlForPreview(latestHtml, orgName);
      const created = await apiFetch<MarketingTemplate>("/api/marketing/templates/", {
        method: "POST",
        body: JSON.stringify({
          name: tplName.trim(),
          default_subject: subject.trim() || `${orgName} Update`,
          html_content: wrapped,
        }),
      });
      toast.success(`Saved "${created.name}" to Email Templates.`);
      onSavedAsTemplate?.(created, subject.trim() || created.default_subject);
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save reusable template.");
    } finally {
      setSavingTpl(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-5 backdrop-blur-xs">
      <Card className="w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden p-0 shadow-2xl border border-border">
        {/* Top Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-white px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-50 text-primary-600 border border-primary-100">
              <PenLine className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-ink">Write Custom Email</h3>
              <p className="text-[11px] text-ink-muted">
                Compose a custom tracked email for this campaign — or save it as a reusable template.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-faint hover:bg-surface-sunken hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Subject + Starter Layouts Bar */}
        <div className="border-b border-border bg-surface-sunken/30 px-5 py-3 flex flex-col gap-2.5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div className="md:col-span-7">
              <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">
                Email Subject *
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={`Enter subject line for ${orgName}...`}
                className="h-9 w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-ink"
              />
            </div>

            <div className="md:col-span-5">
              <label className="block text-[11px] font-bold uppercase text-ink-faint mb-1">
                Quick Starter Layout
              </label>
              <div className="flex flex-wrap gap-1.5">
                {starters.map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => {
                      setBodyHtml(st.html);
                      if (editorRef.current) editorRef.current.innerHTML = st.html;
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:border-primary-300 hover:bg-primary-50/40 cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3 text-primary-600" /> {st.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Mode Tabs & Variable Chips */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="inline-flex rounded-lg border border-border bg-white p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  syncFromDom();
                  setMode("visual");
                }}
                className={clsx(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1 cursor-pointer",
                  mode === "visual" ? "bg-primary-500 text-white" : "text-ink-muted hover:text-ink"
                )}
              >
                <PenLine className="h-3.5 w-3.5" /> Visual Editor
              </button>
              <button
                type="button"
                onClick={() => {
                  syncFromDom();
                  setMode("html");
                }}
                className={clsx(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1 cursor-pointer",
                  mode === "html" ? "bg-primary-500 text-white" : "text-ink-muted hover:text-ink"
                )}
              >
                <Code2 className="h-3.5 w-3.5" /> HTML Source
              </button>
              <button
                type="button"
                onClick={() => {
                  syncFromDom();
                  setMode("preview");
                }}
                className={clsx(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1 cursor-pointer",
                  mode === "preview" ? "bg-primary-500 text-white" : "text-ink-muted hover:text-ink"
                )}
              >
                <Eye className="h-3.5 w-3.5" /> Live Preview
              </button>
            </div>

            {mode !== "preview" && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-semibold text-ink-faint">Variables:</span>
                {[
                  { token: "{{ name }}", label: "Contact Name" },
                  { token: "{{ company }}", label: "Company" },
                  { token: "{{ org_name }}", label: "Your Org" },
                ].map((v) => (
                  <button
                    key={v.token}
                    type="button"
                    onClick={() => insertHtmlSnippet(v.token)}
                    className="rounded-md border border-border bg-white px-2 py-0.5 font-mono text-[10.5px] font-semibold text-primary-700 hover:bg-primary-50 cursor-pointer"
                  >
                    + {v.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Rich Formatting Toolbar (Visual Mode Only) */}
        {mode === "visual" && (
          <div className="border-b border-border bg-white px-5 py-2 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <button
                type="button"
                onClick={() => execCmd("formatBlock", "<h2>")}
                title="Heading"
                className="rounded border border-transparent hover:border-border hover:bg-surface-sunken p-1.5 text-ink cursor-pointer"
              >
                <Heading2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execCmd("bold")}
                title="Bold"
                className="rounded border border-transparent hover:border-border hover:bg-surface-sunken p-1.5 text-ink cursor-pointer"
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execCmd("italic")}
                title="Italic"
                className="rounded border border-transparent hover:border-border hover:bg-surface-sunken p-1.5 text-ink cursor-pointer"
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execCmd("underline")}
                title="Underline"
                className="rounded border border-transparent hover:border-border hover:bg-surface-sunken p-1.5 text-ink cursor-pointer"
              >
                <Underline className="h-3.5 w-3.5" />
              </button>

              <span className="mx-1 h-4 w-px bg-border" />

              <button
                type="button"
                onClick={() => execCmd("insertUnorderedList")}
                title="Bullet List"
                className="rounded border border-transparent hover:border-border hover:bg-surface-sunken p-1.5 text-ink cursor-pointer"
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execCmd("insertOrderedList")}
                title="Numbered List"
                className="rounded border border-transparent hover:border-border hover:bg-surface-sunken p-1.5 text-ink cursor-pointer"
              >
                <ListOrdered className="h-3.5 w-3.5" />
              </button>

              <span className="mx-1 h-4 w-px bg-border" />

              {/* Text color swatches */}
              {["#0f172a", brandColor, "#059669", "#2563EB", "#D97706"].map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => execCmd("foreColor", hex)}
                  title={`Text color ${hex}`}
                  className="h-5 w-5 rounded-full border border-border cursor-pointer hover:scale-110 transition-transform"
                  style={{ backgroundColor: hex }}
                />
              ))}

              <span className="mx-1 h-4 w-px bg-border" />

              <button
                type="button"
                onClick={() => {
                  setCtaPopoverOpen(false);
                  setLinkPopoverOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-surface-hover cursor-pointer"
              >
                <Link2 className="h-3 w-3 text-primary-600" /> Insert Link
              </button>
              <button
                type="button"
                onClick={() => {
                  setLinkPopoverOpen(false);
                  setCtaPopoverOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 text-[11px] font-bold text-primary-700 hover:bg-primary-100 cursor-pointer"
              >
                <MousePointerClick className="h-3 w-3" /> Insert Tracked CTA Button
              </button>
            </div>

            {linkPopoverOpen && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-sunken/40 p-2 text-xs">
                <input
                  type="text"
                  value={linkText}
                  onChange={(e) => setLinkText(e.target.value)}
                  placeholder="Link text..."
                  className="h-8 w-44 rounded-md border border-border bg-white px-2.5 text-xs"
                />
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="h-8 flex-1 min-w-[200px] rounded-md border border-border bg-white px-2.5 text-xs font-mono"
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    if (!linkUrl.trim().startsWith("http")) {
                      toast.error("Enter a valid https:// or http:// URL.");
                      return;
                    }
                    insertHtmlSnippet(
                      `<a href="${linkUrl.trim()}" style="color:${brandColor};font-weight:600;text-decoration:underline;">${linkText.trim() || linkUrl.trim()}</a>`
                    );
                    setLinkPopoverOpen(false);
                  }}
                >
                  Insert
                </Button>
              </div>
            )}

            {ctaPopoverOpen && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary-200 bg-primary-50/40 p-2 text-xs">
                <input
                  type="text"
                  value={ctaText}
                  onChange={(e) => setCtaText(e.target.value)}
                  placeholder="Button label..."
                  className="h-8 w-48 rounded-md border border-border bg-white px-2.5 text-xs font-semibold"
                />
                <input
                  type="url"
                  value={ctaUrl}
                  onChange={(e) => setCtaUrl(e.target.value)}
                  placeholder="https://destination-url..."
                  className="h-8 flex-1 min-w-[200px] rounded-md border border-border bg-white px-2.5 text-xs font-mono"
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    if (!ctaUrl.trim().startsWith("http")) {
                      toast.error("Enter a valid https:// or http:// URL.");
                      return;
                    }
                    insertHtmlSnippet(
                      `<div style="margin:18px 0;"><a href="${ctaUrl.trim()}" style="display:inline-block;padding:11px 22px;background:${brandColor};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;font-size:13px;">${ctaText.trim() || "Learn More"}</a></div>`
                    );
                    setCtaPopoverOpen(false);
                  }}
                >
                  Add Button
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Editor Body Area */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-5">
          {mode === "visual" && (
            <div className="mx-auto max-w-[660px] rounded-xl border border-border bg-white p-6 shadow-xs">
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                onInput={syncFromDom}
                className="min-h-[320px] outline-none text-sm leading-relaxed text-ink [&_h2]:text-lg [&_h2]:font-bold [&_h2]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-3 [&_a]:underline"
              />
            </div>
          )}

          {mode === "html" && (
            <div className="mx-auto max-w-4xl">
              <textarea
                value={bodyHtml}
                onChange={(e) => setBodyHtml(e.target.value)}
                rows={16}
                placeholder="<p>Paste or write custom HTML here...</p>"
                className="w-full rounded-xl border border-border bg-white p-4 font-mono text-xs text-ink shadow-xs outline-none focus:border-primary-400"
              />
            </div>
          )}

          {mode === "preview" && (
            <div className="flex flex-col items-center gap-3">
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
              <iframe
                title="Custom Email Preview"
                sandbox=""
                srcDoc={currentHtmlForPreview}
                className={clsx(
                  "h-[400px] rounded-xl border border-border bg-white shadow-sm transition-all",
                  previewDevice === "mobile" ? "w-[375px]" : "w-full max-w-3xl"
                )}
              />
            </div>
          )}
        </div>

        {/* Footer Actions + Optional Save Reusable Template */}
        <div className="border-t border-border bg-white px-5 py-3 flex flex-col gap-2.5">
          {saveTplOpen && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-sunken/30 p-2.5 text-xs">
              <span className="font-bold text-ink">Template Name:</span>
              <input
                type="text"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="e.g. Custom December Offer"
                className="h-8 flex-1 min-w-[200px] rounded-md border border-border bg-white px-2.5 text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={savingTpl}
                onClick={handleSaveAsTemplate}
              >
                Save to Templates Library
              </Button>
              <button
                type="button"
                onClick={() => setSaveTplOpen(false)}
                className="text-ink-faint hover:text-ink px-1 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {canSaveTemplate && !saveTplOpen && (
                <Button type="button" variant="secondary" size="sm" onClick={() => setSaveTplOpen(true)}>
                  <BookmarkPlus className="h-3.5 w-3.5 text-primary-600" /> Save as Reusable Template
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={handleApply}>
                <Mail className="h-3.5 w-3.5" /> Use Custom Email in Campaign
              </Button>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
