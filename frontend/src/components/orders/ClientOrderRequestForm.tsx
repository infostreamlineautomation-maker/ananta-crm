"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Clock, Package, ShieldCheck, X } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useList } from "@/lib/hooks";
import { OrderDetail, OrderImage, Product } from "@/lib/types";
import { useToast } from "@/components/ui/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { ProjectImageUploader } from "@/components/orders/ProjectImageUploader";

interface ClientOrderRequestFormProps {
  order?: OrderDetail;
}

export function ClientOrderRequestForm({ order }: ClientOrderRequestFormProps) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const { items: products } = useList<Product>("/api/products/?page_size=500");

  const firstItem = order?.items?.[0];

  const [date, setDate] = useState(order?.date ?? new Date().toISOString().slice(0, 10));
  const [projectTitle, setProjectTitle] = useState(order?.project_title ?? "");
  const [productName, setProductName] = useState<string>(firstItem?.product_name ?? "");
  const [productDropdownOpen, setProductDropdownOpen] = useState(false);
  const productBoxRef = useRef<HTMLDivElement>(null);
  const [qty, setQty] = useState<string>(firstItem?.qty ?? "1");
  const [deliveryTime, setDeliveryTime] = useState(order?.delivery_time ?? "");
  const [description, setDescription] = useState(
    firstItem?.description || order?.description || ""
  );
  const [existingImages, setExistingImages] = useState<OrderImage[]>(order?.images ?? []);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (productBoxRef.current && !productBoxRef.current.contains(e.target as Node)) {
        setProductDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const filteredProducts = useMemo(() => {
    const q = productName.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.product_name.toLowerCase().includes(q) ||
        (p.description && p.description.toLowerCase().includes(q))
    );
  }, [products, productName]);

  const exactMatchedProduct = useMemo(() => {
    const q = productName.trim().toLowerCase();
    if (!q) return undefined;
    return products.find((p) => p.product_name.trim().toLowerCase() === q);
  }, [products, productName]);

  const clientDisplay = user?.linked_client_name
    ? user.linked_client_company_name
      ? `${user.linked_client_name} (${user.linked_client_company_name})`
      : user.linked_client_name
    : "Your Client Account";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!projectTitle.trim()) {
      setError("Please enter a Job / Project Title.");
      return;
    }
    const trimmedProduct = productName.trim();
    if (!trimmedProduct) {
      setError("Please enter or select a product name for this order request.");
      return;
    }
    const numQty = parseFloat(qty || "0");
    if (isNaN(numQty) || numQty <= 0) {
      setError("Please enter a valid quantity greater than 0.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        date,
        project_title: projectTitle.trim(),
        delivery_time: deliveryTime.trim(),
        description: description.trim(),
        items: [
          {
            ...(exactMatchedProduct
              ? { product: exactMatchedProduct.id }
              : { custom_product_name: trimmedProduct }),
            description: description.trim(),
            qty: qty.trim(),
            rate: "0",
            extra_data: firstItem?.extra_data || {},
          },
        ],
      };

      const saved = order
        ? await apiFetch<OrderDetail>(`/api/orders/${order.id}/`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await apiFetch<OrderDetail>("/api/orders/", {
            method: "POST",
            body: JSON.stringify(payload),
          });

      if (pendingFiles.length > 0) {
        for (const file of pendingFiles) {
          try {
            const fd = new FormData();
            fd.append("order", String(saved.id));
            fd.append("image", file);
            await apiFetch<OrderImage>("/api/order-images/", {
              method: "POST",
              body: fd,
            });
          } catch {
            // Keep order saved even if one artwork file fails
          }
        }
      }

      toast.success(
        order
          ? `Order request ${saved.order_no} updated.`
          : `Order request ${saved.order_no} submitted! Awaiting Admin confirmation.`
      );
      router.push(`/orders/${saved.id}`);
      router.refresh();
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Could not submit order request.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-4xl flex flex-col gap-5 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-extrabold text-ink tracking-tight">
              {order ? `Edit Order Request — ${order.order_no}` : "Place New Order Request"}
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>Client Portal</span>
            </span>
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            Ordering for <strong className="text-ink">{clientDisplay}</strong>. Your request will be reviewed and confirmed by our team.
          </p>
        </div>

        <Button type="submit" variant="primary" loading={saving} className="gap-1.5 shrink-0">
          <Check className="h-4 w-4" />
          <span>{order ? "Update Order Request" : "Submit Order Request"}</span>
        </Button>
      </div>

      {/* Info Notice */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
        <Clock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <span className="font-bold">Admin Confirmation Workflow:</span> Once submitted, your order starts as{" "}
          <strong>Pending Approval</strong>. You can edit details until our team accepts it and confirms pricing/production.
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
          {error}
        </div>
      )}

      <Card className="p-5 flex flex-col gap-5">
        <div className="flex items-center gap-2 border-b border-border pb-3">
          <Package className="h-4 w-4 text-primary-600" />
          <h2 className="text-sm font-bold text-ink">Order Details &amp; Specifications</h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Job / Project Title" required hint="e.g. Diwali Gift Box, Visiting Cards">
            <Input
              value={projectTitle}
              onChange={(e) => setProjectTitle(e.target.value)}
              placeholder="Enter job or project title..."
              required
              autoFocus
            />
          </Field>

          <Field label="Order Date" required>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>

          <Field label="Product" required hint="Type any product name or pick from catalog suggestions">
            <div className="relative" ref={productBoxRef}>
              <div className="relative flex items-center">
                <Input
                  value={productName}
                  onFocus={() => setProductDropdownOpen(true)}
                  onChange={(e) => {
                    setProductName(e.target.value);
                    setProductDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setProductDropdownOpen(false);
                    }
                  }}
                  placeholder="Type any product name or pick from list..."
                  required
                  className={productName ? "pr-8" : ""}
                />
                {productName && (
                  <button
                    type="button"
                    onClick={() => {
                      setProductName("");
                      setProductDropdownOpen(true);
                    }}
                    className="absolute right-2.5 flex h-5 w-5 items-center justify-center rounded text-ink-faint hover:bg-surface-sunken hover:text-ink cursor-pointer"
                    title="Clear product name"
                    aria-label="Clear product name"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {productDropdownOpen && (
                <div className="absolute left-0 right-0 z-50 mt-1 rounded-md border border-border bg-white shadow-[var(--shadow-pop)] max-h-56 overflow-y-auto py-1">
                  {productName.trim() && !exactMatchedProduct && (
                    <button
                      type="button"
                      onClick={() => setProductDropdownOpen(false)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] font-semibold text-primary-700 bg-primary-50/70 hover:bg-primary-100/70 border-b border-border/60 cursor-pointer"
                    >
                      <span className="truncate">
                        Use custom product: &ldquo;{productName.trim()}&rdquo;
                      </span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary-600" />
                    </button>
                  )}
                  {filteredProducts.length === 0 ? (
                    !productName.trim() && (
                      <p className="px-3 py-3 text-center text-xs text-ink-faint">
                        Type any product name above.
                      </p>
                    )
                  ) : (
                    filteredProducts.map((p) => {
                      const isSelected =
                        productName.trim().toLowerCase() === p.product_name.trim().toLowerCase();
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setProductName(p.product_name);
                            setProductDropdownOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13.5px] text-ink hover:bg-surface-sunken cursor-pointer"
                        >
                          <span className="min-w-0 truncate">
                            {p.product_name}
                            {p.description && (
                              <span className="ml-1.5 text-xs text-ink-faint">
                                ({p.description.slice(0, 60)})
                              </span>
                            )}
                          </span>
                          {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-primary-600" />}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </Field>

          <Field label="Quantity" required>
            <Input
              type="number"
              min="1"
              step="any"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="e.g. 1000"
              required
            />
          </Field>

          <Field
            label="Target Delivery Time / Deadline"
            hint="Optional — let us know when you need delivery"
            className="sm:col-span-2"
          >
            <Input
              value={deliveryTime}
              onChange={(e) => setDeliveryTime(e.target.value)}
              placeholder="e.g. Within 7 days, By 15th Dec..."
            />
          </Field>

          <Field
            label="Specifications, Paper / Print Notes & Instructions"
            className="sm:col-span-2"
          >
            <Textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe size, paper GSM, finish/lamination, colors, packaging or special instructions..."
              className="resize-y"
            />
          </Field>
        </div>
      </Card>

      <Card className="p-5 flex flex-col gap-3">
        <div className="border-b border-border pb-2.5">
          <h2 className="text-sm font-bold text-ink">Reference Images &amp; Sample Artwork</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Attach sample photos, die-lines, or design references (optional).
          </p>
        </div>
        <ProjectImageUploader
          orderId={order?.id}
          existingImages={existingImages}
          pendingFiles={pendingFiles}
          onPendingFilesChange={setPendingFiles}
          onImageUploaded={(img) => setExistingImages((prev) => [...prev, img])}
          onImageDeleted={(id) =>
            setExistingImages((prev) => prev.filter((img) => img.id !== id))
          }
        />
      </Card>
    </form>
  );
}
