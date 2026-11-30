"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import {
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import { useDebouncedValue, useInfinitePaginatedList, useList } from "@/lib/hooks";
import { OrderApprovalStatus, OrderImage, OrderSummary, Supplier } from "@/lib/types";
import { formatDate } from "@/lib/format";
import { useToast } from "@/components/ui/Toast";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { MultiSupplierSelect } from "@/components/ui/MultiSupplierSelect";
import { ClientNameDisplay } from "@/components/ui/ClientNameDisplay";
import { TH, TD, TR, TableState } from "@/components/ui/Table";

type RequestTab = OrderApprovalStatus;

export default function OrderRequestsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { user, can, isClientUser, loading: authLoading } = useAuth();

  const highlightId = Number(searchParams?.get("highlight") || 0) || null;

  const [tab, setTab] = useState<RequestTab>("pending_approval");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);

  // Modals
  const [acceptTarget, setAcceptTarget] = useState<OrderSummary | null>(null);
  const [acceptRate, setAcceptRate] = useState<string>("0");
  const [acceptTaxPercent, setAcceptTaxPercent] = useState<string>("0");
  const [acceptSuppliers, setAcceptSuppliers] = useState<number[]>([]);
  const [acceptStartProduction, setAcceptStartProduction] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState(false);

  const [rejectTarget, setRejectTarget] = useState<OrderSummary | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [galleryImages, setGalleryImages] = useState<OrderImage[] | null>(null);

  const { items: suppliers } = useList<Supplier>("/api/suppliers/?page_size=200");

  useEffect(() => {
    if (!authLoading && isClientUser) {
      router.replace("/orders");
    }
  }, [authLoading, isClientUser, router]);

  const canReview =
    Boolean(user?.is_superuser) || can("orders", "edit") || can("orders", "submit");

  const listPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set("scope", "requests");
    params.set("approval_status", tab);
    if (debouncedSearch.trim()) {
      params.set("search", debouncedSearch.trim());
    }
    return `/api/orders/?${params.toString()}`;
  }, [tab, debouncedSearch]);

  const {
    items: requests,
    count: totalCount,
    loading,
    loadingMore,
    hasMore,
    loadMore,
    reload,
    extra,
  } = useInfinitePaginatedList<OrderSummary>(listPath);

  const counts = extra?.request_counts ?? {
    pending: extra?.pending_approval_count ?? 0,
    rejected: 0,
    approved: 0,
  };

  function openAcceptModal(order: OrderSummary) {
    const firstRate = order.items?.[0]?.rate ?? "0";
    setAcceptTarget(order);
    setAcceptRate(Number(firstRate) > 0 ? String(firstRate) : "0");
    setAcceptTaxPercent(order.tax_percent ? String(order.tax_percent) : "0");
    setAcceptSuppliers(
      order.suppliers && order.suppliers.length > 0
        ? order.suppliers
        : order.supplier
        ? [order.supplier]
        : []
    );
    setAcceptStartProduction(true);
  }

  async function confirmAccept() {
    if (!acceptTarget || submitting) return;
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        delivery_status: acceptStartProduction ? "in_process" : "pending",
      };
      if (acceptRate.trim() !== "") {
        payload.rate = acceptRate.trim();
      }
      if (acceptTaxPercent.trim() !== "") {
        payload.tax_percent = acceptTaxPercent.trim();
      }
      if (acceptSuppliers.length > 0) {
        payload.suppliers = acceptSuppliers;
      }

      const updated = await apiFetch<OrderSummary>(`/api/orders/${acceptTarget.id}/accept/`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      toast.success(
        `Accepted ${acceptTarget.order_no} -> moved to Projects as ${updated.order_no}.`
      );
      setAcceptTarget(null);
      window.dispatchEvent(new Event("ananta:order-requests-updated"));
      reload();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not accept order request.");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmReject() {
    if (!rejectTarget || submitting) return;
    if (!rejectReason.trim()) {
      toast.error("Please enter a reason for declining this order request.");
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(`/api/orders/${rejectTarget.id}/reject/`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      toast.success(`Declined order request ${rejectTarget.order_no}.`);
      setRejectTarget(null);
      setRejectReason("");
      window.dispatchEvent(new Event("ananta:order-requests-updated"));
      reload();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not decline order request.");
    } finally {
      setSubmitting(false);
    }
  }

  if (isClientUser) return null;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Client Order Requests"
        action={
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={reload}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
            <Link href="/orders">
              <Button type="button" variant="secondary" size="sm">
                <span>View All Projects</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        }
      />

      <p className="-mt-3 text-xs text-ink-muted">
        Review, set rates, and accept Client Portal order requests before promoting them to active Projects.
      </p>

      {/* Tabs + Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setTab("pending_approval")}
            className={clsx(
              "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer",
              tab === "pending_approval"
                ? "bg-amber-100 text-amber-950 shadow-2xs"
                : "text-ink-muted hover:text-ink hover:bg-surface-hover"
            )}
          >
            <Clock className="h-3.5 w-3.5 text-amber-700" />
            <span>Pending Review</span>
            <span
              className={clsx(
                "rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none",
                counts.pending > 0
                  ? "bg-amber-600 text-white"
                  : "bg-surface-sunken text-ink-muted"
              )}
            >
              {counts.pending}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTab("rejected")}
            className={clsx(
              "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer",
              tab === "rejected"
                ? "bg-rose-100 text-rose-950 shadow-2xs"
                : "text-ink-muted hover:text-ink hover:bg-surface-hover"
            )}
          >
            <XCircle className="h-3.5 w-3.5 text-rose-700" />
            <span>Declined</span>
            <span className="rounded-full bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-muted">
              {counts.rejected}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTab("approved")}
            className={clsx(
              "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer",
              tab === "approved"
                ? "bg-emerald-100 text-emerald-950 shadow-2xs"
                : "text-ink-muted hover:text-ink hover:bg-surface-hover"
            )}
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
            <span>Accepted History</span>
            <span className="rounded-full bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-muted">
              {counts.approved}
            </span>
          </button>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search request no, client, product, title..."
            className="h-10 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
          />
        </div>
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={TH}>Request No / Date</th>
                <th className={TH}>Client</th>
                <th className={TH}>Job Title &amp; Product</th>
                <th className={`${TH} text-center`}>Requested Qty</th>
                <th className={TH}>Target Delivery</th>
                <th className={TH}>Specifications / Notes</th>
                <th className={`${TH} text-center`}>Artwork</th>
                <th className={`${TH} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              <TableState
                loading={loading}
                empty={!loading && requests.length === 0}
                colSpan={8}
                emptyLabel={
                  tab === "pending_approval"
                    ? "No pending client order requests right now."
                    : tab === "rejected"
                    ? "No declined order requests."
                    : "No accepted client order requests yet."
                }
              />
              {requests.map((o) => {
                const items = o.items || [];
                const totalQty =
                  items.length > 0
                    ? items.reduce((acc, it) => acc + Number(it.qty || 0), 0)
                    : Number(o.total_qty || 0);
                const productText =
                  o.product_names ||
                  items
                    .map((it) => it.product_name)
                    .filter(Boolean)
                    .join(", ") ||
                  "—";
                const isHighlighted = highlightId === o.id;

                return (
                  <tr
                    key={o.id}
                    className={clsx(
                      TR,
                      "transition-colors",
                      isHighlighted
                        ? "bg-amber-50/90 hover:bg-amber-100/70"
                        : "hover:bg-surface-hover"
                    )}
                  >
                    <td className={TD}>
                      <Link
                        href={`/orders/${o.id}`}
                        className="font-mono text-[13px] font-bold text-ink hover:text-primary-600"
                      >
                        {o.order_no}
                      </Link>
                      <div className="text-[11px] text-ink-muted mt-0.5">
                        {formatDate(o.date)}
                      </div>
                    </td>

                    <td className={TD}>
                      <ClientNameDisplay
                        clientName={o.client_name}
                        companyName={o.company_name}
                      />
                    </td>

                    <td className={TD}>
                      <div className="font-semibold text-ink max-w-[220px] truncate" title={o.project_title || ""}>
                        {o.project_title || "Untitled Request"}
                      </div>
                      <div className="text-xs text-ink-muted max-w-[220px] truncate mt-0.5" title={productText}>
                        {productText}
                      </div>
                    </td>

                    <td className={`${TD} text-center tnum font-bold text-ink whitespace-nowrap`}>
                      {totalQty > 0 ? totalQty.toLocaleString("en-IN") : "—"}
                    </td>

                    <td className={`${TD} text-ink-muted max-w-[160px] truncate`} title={o.delivery_time || ""}>
                      {o.delivery_time || "—"}
                    </td>

                    <td className={`${TD} max-w-[240px]`}>
                      {tab === "rejected" && o.rejection_reason ? (
                        <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-2 py-1">
                          <span className="font-bold">Declined:</span> {o.rejection_reason}
                        </div>
                      ) : (
                        <div
                          className="text-xs text-ink-muted line-clamp-2 whitespace-pre-wrap"
                          title={o.description || ""}
                        >
                          {o.description || "—"}
                        </div>
                      )}
                    </td>

                    <td className={`${TD} text-center`}>
                      {o.images && o.images.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setGalleryImages(o.images || [])}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2 py-1 text-xs font-semibold text-ink hover:border-primary-400 cursor-pointer"
                          title="Preview sample artwork"
                        >
                          <ImageIcon className="h-3.5 w-3.5 text-primary-600" />
                          <span>{o.images.length}</span>
                        </button>
                      ) : (
                        <span className="text-xs text-ink-faint">—</span>
                      )}
                    </td>

                    <td className={`${TD} text-right whitespace-nowrap`}>
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {tab === "pending_approval" && canReview && (
                          <>
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() => openAcceptModal(o)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Accept
                            </Button>
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              onClick={() => {
                                setRejectTarget(o);
                                setRejectReason("");
                              }}
                            >
                              <XCircle className="h-3.5 w-3.5" /> Decline
                            </Button>
                          </>
                        )}
                        <Link href={`/orders/${o.id}`}>
                          <Button type="button" variant="secondary" size="sm">
                            <span>{tab === "approved" ? "Open Project" : "Full Review"}</span>
                            <ExternalLink className="h-3 w-3" />
                          </Button>
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {(hasMore || totalCount > 0) && (
          <div className="flex items-center justify-between border-t border-border bg-surface-sunken/30 px-4 py-2.5 text-xs text-ink-muted">
            <span>
              Showing {requests.length} of {totalCount} request{totalCount === 1 ? "" : "s"}
            </span>
            {hasMore && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={loadingMore}
                onClick={loadMore}
              >
                Load More
              </Button>
            )}
          </div>
        )}
      </Card>

      {/* Quick Accept & Promote to Projects Modal */}
      <Modal
        open={Boolean(acceptTarget)}
        onClose={() => {
          if (!submitting) setAcceptTarget(null);
        }}
        title={
          acceptTarget
            ? `Accept Order Request — ${acceptTarget.order_no}`
            : "Accept Order Request"
        }
        width="max-w-lg"
      >
        {acceptTarget && (
          <div className="flex flex-col gap-4 p-1">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950">
              <div className="font-bold flex items-center gap-1.5">
                <ClipboardCheck className="h-4 w-4 text-emerald-700" />
                <span>Promoting to Active Projects</span>
              </div>
              <p className="mt-1 text-emerald-800">
                Accepting will assign the next official project number, move{" "}
                <strong>{acceptTarget.project_title || acceptTarget.product_names}</strong>{" "}
                ({acceptTarget.total_qty || acceptTarget.items?.[0]?.qty || "—"} pcs for{" "}
                <strong>{acceptTarget.client_name}</strong>) into <strong>Projects</strong>, and notify the client.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Unit Rate (per pc)" hint="Leave 0 to set rate later">
                <Input
                  type="number"
                  step="any"
                  min="0"
                  value={acceptRate}
                  onChange={(e) => setAcceptRate(e.target.value)}
                />
              </Field>
              <Field label="GST / Tax %">
                <Input
                  type="number"
                  step="any"
                  min="0"
                  value={acceptTaxPercent}
                  onChange={(e) => setAcceptTaxPercent(e.target.value)}
                />
              </Field>
            </div>

            <Field label="Assign Suppliers (optional)">
              <MultiSupplierSelect
                values={acceptSuppliers}
                onChange={setAcceptSuppliers}
                options={suppliers.map((s) => ({
                  value: s.id,
                  label: s.rating ? `${s.supplier_name} (Grade ${s.rating})` : s.supplier_name,
                  sublabel: s.company_name || undefined,
                }))}
                placeholder="Select one or more suppliers..."
              />
            </Field>

            <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer select-none">
              <input
                type="checkbox"
                checked={acceptStartProduction}
                onChange={(e) => setAcceptStartProduction(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-[var(--color-primary-500)]"
              />
              <span>Immediately mark Delivery Status as &ldquo;In Process&rdquo; (Start Production)</span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                onClick={() => setAcceptTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={submitting}
                onClick={confirmAccept}
              >
                <CheckCircle2 className="h-4 w-4" /> Accept &amp; Move to Projects
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Decline Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => {
          if (!submitting) setRejectTarget(null);
        }}
        title={
          rejectTarget
            ? `Decline Request — ${rejectTarget.order_no}`
            : "Decline Order Request"
        }
        width="max-w-md"
      >
        <div className="flex flex-col gap-4 p-1">
          <p className="text-xs text-ink-muted">
            Please explain why this order request is being declined. The client will see this message in their portal and notifications.
          </p>
          <Field label="Reason for Declining *">
            <Textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g., Minimum order quantity is 500 pcs, or need higher-res artwork..."
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => setRejectTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={submitting}
              disabled={submitting || !rejectReason.trim()}
              onClick={confirmReject}
            >
              Confirm Decline
            </Button>
          </div>
        </div>
      </Modal>

      {/* Reference Artwork Modal */}
      <Modal
        open={Boolean(galleryImages)}
        onClose={() => setGalleryImages(null)}
        title="Reference Artwork & Images"
        width="max-w-2xl"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-1 max-h-[70vh] overflow-y-auto">
          {(galleryImages || []).map((img) => (
            <div
              key={img.id}
              className="rounded-lg border border-border bg-surface-sunken/40 p-2 flex flex-col gap-1.5"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={img.image}
                alt={img.caption || "Reference artwork"}
                className="w-full max-h-64 object-contain rounded bg-white"
              />
              {img.caption && (
                <p className="text-xs text-ink-muted px-1">{img.caption}</p>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
