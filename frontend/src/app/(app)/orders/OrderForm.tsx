"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { resolveRedirect, consumeJustCreated, clearCreationOrigin } from "@/lib/creation-redirect";
import { CheckCircle2, Clock, Copy, MessageSquare, Pencil, Plus, Printer, RefreshCw, Trash2, X, XCircle, Maximize2, Minimize2, Expand, Minus } from "lucide-react";
import clsx from "clsx";
import { useAuth } from "@/lib/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import { useList } from "@/lib/hooks";
import { Client, Country, OrderDetail, OrderImage, OrderItemDetail, Product, QuotationColumn, Supplier } from "@/lib/types";
import { formatCurrency } from "@/lib/format";
import { useForex } from "@/lib/forex";
import { useOrganization } from "@/lib/organization-context";
import { useToast } from "@/components/ui/Toast";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Combobox } from "@/components/ui/Combobox";
import { MultiSupplierSelect } from "@/components/ui/MultiSupplierSelect";
import { SlideOver } from "@/components/ui/SlideOver";
import { ClientForm } from "../clients/page";
import { SupplierForm } from "../suppliers/page";
import { ProductModal } from "@/components/products/ProductModal";
import { SendNotificationModal } from "@/components/notifications/SendNotificationModal";
import { ActivityTimeline } from "@/components/ui/ActivityTimeline";
import { ProjectImageUploader } from "@/components/orders/ProjectImageUploader";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";

let columnCounter = 0;
function newColumnKey() {
  columnCounter += 1;
  return `custom_${Date.now()}_${columnCounter}`;
}

export function OrderForm({
  order,
  initialProjectId,
  readOnly: initialReadOnly = false,
  onOrderUpdated,
}: {
  order?: OrderDetail;
  initialProjectId?: number;
  readOnly?: boolean;
  onOrderUpdated?: (updated: OrderDetail) => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { can } = useAuth();
  const canEdit = can("orders", "edit");
  const [readOnly, setReadOnly] = useState(initialReadOnly);

  useEffect(() => {
    setReadOnly(initialReadOnly);
  }, [initialReadOnly]);

  const { activeOrganization } = useOrganization();
  const baseCurrency = activeOrganization?.default_currency_code || "INR";
  const { rates, getRate } = useForex();

  const { items: rawClients, reload: reloadClients } = useList<Client>("/api/clients/?page_size=200");
  const { items: countries } = useList<Country>("/api/countries/");
  const { items: rawSuppliers, reload: reloadSuppliers } = useList<Supplier>("/api/suppliers/?page_size=200");
  const { items: rawProducts, reload: reloadProducts } = useList<Product>("/api/products/?page_size=500");

  const [clients, setClients] = useState<Client[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [quickAddClientOpen, setQuickAddClientOpen] = useState(false);
  const [quickAddSupplierOpen, setQuickAddSupplierOpen] = useState(false);
  const [quickAddProductOpen, setQuickAddProductOpen] = useState(false);

  useEffect(() => {
    if (rawClients.length) setClients(rawClients);
  }, [rawClients]);

  useEffect(() => {
    if (rawSuppliers.length) setSuppliers(rawSuppliers);
  }, [rawSuppliers]);

  useEffect(() => {
    if (rawProducts.length) setProducts(rawProducts);
  }, [rawProducts]);

  const firstItem = order?.items?.[0];

  const [date, setDate] = useState(order?.date ?? new Date().toISOString().slice(0, 10));
  const [client, setClient] = useState<number | "">(order?.client ?? "");
  const [projectTitle, setProjectTitle] = useState(order?.project_title ?? "");
  const [currencyCode, setCurrencyCode] = useState(order?.currency_code ?? "");
  const [supplierIds, setSupplierIds] = useState<number[]>(() =>
    order?.suppliers && order.suppliers.length > 0
      ? order.suppliers
      : order?.supplier
      ? [order.supplier]
      : []
  );
  const [deliveryTime, setDeliveryTime] = useState(order?.delivery_time ?? "");

  // Single Item States
  const [productId, setProductId] = useState<number | "">(firstItem?.product ?? "");
  const [qty, setQty] = useState<string>(firstItem?.qty ?? "1");
  const [rate, setRate] = useState<string>(firstItem?.rate ?? "0");
  const [description, setDescription] = useState(firstItem?.description || order?.description || "");
  const [descRows, setDescRows] = useState<number>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("ananta_crm_order_desc_rows");
        if (saved) {
          const val = parseInt(saved, 10);
          if (!isNaN(val) && val >= 2 && val <= 30) return val;
        }
      } catch {}
    }
    return 4;
  });
  const [isDescExpanded, setIsDescExpanded] = useState(false);
  const [descModalOpen, setDescModalOpen] = useState(false);

  const handleSetDescRows = (rows: number) => {
    const clamped = Math.max(2, Math.min(30, rows));
    setDescRows(clamped);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("ananta_crm_order_desc_rows", String(clamped));
      } catch {}
    }
  };

  const descLineCount = useMemo(() => {
    if (!description) return 0;
    return description.split("\n").length;
  }, [description]);

  const handleAutoFitDesc = () => {
    const lines = description ? description.split("\n").length : 1;
    handleSetDescRows(Math.max(3, lines + 1));
  };
  const [extraData, setExtraData] = useState<Record<string, string>>(firstItem?.extra_data || {});
  const [columns, setColumns] = useState<QuotationColumn[]>(order?.columns_config ?? []);

  // GST / Tax settings
  const hasExistingTax = order?.tax_percent !== undefined && parseFloat(order.tax_percent) > 0;
  const [includeGst, setIncludeGst] = useState<boolean>(hasExistingTax);
  const [taxPercent, setTaxPercent] = useState<string>(
    order?.tax_percent && parseFloat(order.tax_percent) > 0 ? order.tax_percent : "18"
  );

  const [deliveryStatus, setDeliveryStatus] = useState(order?.delivery_status ?? "pending");
  const [paymentStatus, setPaymentStatus] = useState<"pending" | "advance" | "partial" | "paid">(order?.payment_status ?? "pending");
  const [existingImages, setExistingImages] = useState<OrderImage[]>(order?.images ?? []);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [paidAmount, setPaidAmount] = useState(
    order?.paid_amount !== undefined && order?.paid_amount !== null
      ? String(order.paid_amount)
      : order?.payment_status === "paid" && order?.grand_total
      ? String(order.grand_total)
      : "0"
  );

  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const isSavedRef = useRef(false);
  const [savedOrderId, setSavedOrderId] = useState<number | null>(order?.id ?? null);

  const draftKey = `ananta_project_draft_${activeOrganization?.id || "default"}`;

  // Restore draft on mount if creating a new project
  useEffect(() => {
    if (order) return;
    try {
      const saved = localStorage.getItem(draftKey);
      if (saved) {
        const d = JSON.parse(saved);
        if (d.date) setDate(d.date);
        if (d.client) setClient(d.client);
        if (d.projectTitle) setProjectTitle(d.projectTitle);
        if (d.currencyCode) setCurrencyCode(d.currencyCode);
        if (Array.isArray(d.supplierIds)) setSupplierIds(d.supplierIds);
        else if (d.supplier) setSupplierIds([Number(d.supplier)]);
        if (d.deliveryTime) setDeliveryTime(d.deliveryTime);
        if (d.productId) setProductId(d.productId);
        if (d.qty) setQty(d.qty);
        if (d.rate) setRate(d.rate);
        if (d.description) setDescription(d.description);
        if (d.extraData) setExtraData(d.extraData);
        if (d.columns && Array.isArray(d.columns)) setColumns(d.columns);
        if (d.includeGst !== undefined) setIncludeGst(d.includeGst);
        if (d.taxPercent) setTaxPercent(d.taxPercent);
        if (d.deliveryStatus) setDeliveryStatus(d.deliveryStatus);
        if (d.paymentStatus) setPaymentStatus(d.paymentStatus);
        if (d.paidAmount) setPaidAmount(d.paidAmount);
        setRestoredDraft(true);
      }
    } catch (err) {
      console.warn("Could not restore draft:", err);
    }
  }, [order, draftKey]);

  // Auto-save draft on changes when creating a new project
  useEffect(() => {
    if (order || savedOrderId || isSavedRef.current) return;
    const hasContent = client || projectTitle || productId || description || (parseFloat(rate) > 0) || (parseFloat(qty) > 1);
    if (!hasContent) return;

    const timer = setTimeout(() => {
      if (isSavedRef.current) return;
      try {
        const draftObj = {
          date,
          client,
          projectTitle,
          currencyCode,
          supplierIds,
          deliveryTime,
          productId,
          qty,
          rate,
          description,
          extraData,
          columns,
          includeGst,
          taxPercent,
          deliveryStatus,
          paymentStatus,
          paidAmount,
          updatedAt: new Date().toISOString(),
        };
        localStorage.setItem(draftKey, JSON.stringify(draftObj));
      } catch (err) {
        console.warn("Failed to auto-save draft:", err);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [
    order,
    savedOrderId,
    draftKey,
    date,
    client,
    projectTitle,
    currencyCode,
    supplierIds,
    deliveryTime,
    productId,
    qty,
    rate,
    description,
    extraData,
    columns,
    includeGst,
    taxPercent,
    deliveryStatus,
    paymentStatus,
    paidAmount,
  ]);

  useEffect(() => {
    if (isSavedRef.current || saving) return;
    const isDirty = Boolean(client || productId || projectTitle || description);
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isSavedRef.current) return;
      e.preventDefault();
      e.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [client, productId, projectTitle, description, saving]);

  const clearDraft = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch {}
    setRestoredDraft(false);
    setDate(new Date().toISOString().slice(0, 10));
    setClient("");
    setProjectTitle("");
    setCurrencyCode("");
    setSupplierIds([]);
    setDeliveryTime("");
    setProductId("");
    setQty("1");
    setRate("0");
    setDescription("");
    setExtraData({});
    setColumns([]);
    setIncludeGst(false);
    setTaxPercent("18");
    setDeliveryStatus("pending");
    setPaymentStatus("pending");
    setPaidAmount("0");
    setPendingFiles([]);
    toast.success("Draft discarded.");
  };

  useEffect(() => {
    // Check if client is in query params (e.g. /orders/new?client=12)
    const clientParam = searchParams.get("client");
    if (clientParam && !order) {
      setClient(Number(clientParam));
    }

    // Check if an entity (e.g. client or supplier) was just created
    const justCreatedClient = consumeJustCreated("client");
    if (justCreatedClient && justCreatedClient.id) {
      reloadClients();
      apiFetch<Client>(`/api/clients/${justCreatedClient.id}/`)
        .then((newClient) => {
          setClients((prev) => {
            if (prev.some((c) => c.id === newClient.id)) return prev;
            return [newClient, ...prev];
          });
          handleClientChange(Number(newClient.id));
          toast.success(`Client "${newClient.client_name}" selected.`);
        })
        .catch(() => {});
    }

    const justCreatedSupplier = consumeJustCreated("supplier");
    if (justCreatedSupplier && justCreatedSupplier.id) {
      reloadSuppliers();
      apiFetch<Supplier>(`/api/suppliers/${justCreatedSupplier.id}/`)
        .then((newSup) => {
          setSuppliers((prev) => {
            if (prev.some((s) => s.id === newSup.id)) return prev;
            return [newSup, ...prev];
          });
          setSupplierIds((prev) =>
            prev.includes(Number(newSup.id)) ? prev : [...prev, Number(newSup.id)]
          );
          toast.success(`Supplier "${newSup.company_name || newSup.supplier_name}" added.`);
        })
        .catch(() => {});
    }

    const justCreatedProduct = consumeJustCreated("product");
    if (justCreatedProduct && justCreatedProduct.id) {
      reloadProducts();
      apiFetch<Product>(`/api/products/${justCreatedProduct.id}/`)
        .then((newProd) => {
          setProducts((prev) => {
            if (prev.some((p) => p.id === newProd.id)) return prev;
            return [newProd, ...prev];
          });
          setProductId(Number(newProd.id));
          toast.success(`Product "${newProd.product_name}" selected.`);
        })
        .catch(() => {});
    }
  }, [searchParams, order]);

  const clientOptions = clients.map((c) => ({
    value: c.id,
    label: c.company_name ? `${c.client_name} (${c.company_name})` : c.client_name,
    sublabel: c.company_name || undefined,
  }));
  const supplierOptions = suppliers.map((s) => ({
    value: s.id,
    label: s.rating ? `${s.supplier_name} (Grade ${s.rating})` : s.supplier_name,
    sublabel: s.company_name ? `${s.company_name}${s.rating ? ` · Grade ${s.rating}` : ""}` : s.rating ? `Grade ${s.rating} Supplier` : undefined,
  }));
  const productOptions = products.map((p) => ({ value: p.id, label: p.product_name }));

  const selectedClient = clients.find((c) => c.id === client);
  const effectiveCurrency = currencyCode || selectedClient?.currency_code || baseCurrency;

  const handleClientChange = (newClientId: number) => {
    setClient(newClientId);
    const cli = clients.find((c) => c.id === newClientId);
    if (cli && cli.currency_code && !order) {
      handleCurrencyChange(cli.currency_code);
    }
  };

  const handleCurrencyChange = (newCurr: string) => {
    const fromCurr = effectiveCurrency;
    const toCurr = newCurr.toUpperCase();
    setCurrencyCode(toCurr);

    if (fromCurr && toCurr && fromCurr !== toCurr) {
      const factor = getRate(fromCurr, toCurr, baseCurrency);
      if (factor > 0 && factor !== 1) {
        const currentRate = parseFloat(rate);
        if (!isNaN(currentRate) && currentRate > 0) {
          const convertedRate = (currentRate * factor).toFixed(2);
          setRate(convertedRate);
          toast.success(
            `Converted rate from ${fromCurr} to ${toCurr} (1 ${fromCurr} = ${factor < 0.01 ? factor.toFixed(6) : factor.toFixed(4)} ${toCurr}).`,
          );
        }
      }
    }
  };

  const totals = useMemo(() => {
    const subtotal = (parseFloat(qty) || 0) * (parseFloat(rate) || 0);
    const effectiveTaxRate = includeGst ? parseFloat(taxPercent) || 0 : 0;
    const tax = subtotal * (effectiveTaxRate / 100);
    return { subtotal, tax, grandTotal: subtotal + tax };
  }, [qty, rate, includeGst, taxPercent]);

  const calculatedDueAmount = useMemo(() => {
    const total = totals.grandTotal;
    const paid = parseFloat(paidAmount) || 0;
    return Math.max(0, total - paid);
  }, [totals.grandTotal, paidAmount]);

  function handlePaymentStatusChange(status: "pending" | "advance" | "partial" | "paid") {
    setPaymentStatus(status);
    if (status === "paid") {
      setPaidAmount(totals.grandTotal.toFixed(2));
    } else if (status === "pending") {
      setPaidAmount("0");
    } else if (status === "advance" || status === "partial") {
      const currentPaid = parseFloat(paidAmount) || 0;
      if (currentPaid <= 0 || currentPaid >= totals.grandTotal) {
        setPaidAmount((totals.grandTotal / 2).toFixed(2));
      }
    }
  }

  function updateExtraField(key: string, value: string) {
    setExtraData((prev) => ({ ...prev, [key]: value }));
  }

  function addColumn() {
    const key = newColumnKey();
    const label = `Field ${columns.length + 1}`;
    setColumns((prev) => [...prev, { key, label }]);
  }

  function removeColumn(key: string) {
    setColumns((prev) => prev.filter((c) => c.key !== key));
    setExtraData((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || isSavedRef.current) return;
    setError(null);

    if (!client) {
      setError("Pick a client before saving.");
      toast.error("Pick a client before saving.");
      return;
    }
    if (!productId) {
      setError("Pick a product before saving.");
      toast.error("Pick a product before saving.");
      return;
    }

    setConfirmSaveOpen(true);
  }

  async function proceedSave() {
    if (saving || isSavedRef.current) return;
    setSaving(true);
    try {
      let finalPaid = "0.00";
      if (paymentStatus === "paid") {
        finalPaid = totals.grandTotal.toFixed(2);
      } else if (paymentStatus === "partial" || paymentStatus === "advance") {
        finalPaid = (parseFloat(paidAmount) || 0).toFixed(2);
      }

      const payload: Record<string, unknown> = {
        date,
        client,
        project_title: projectTitle,
        currency_code: effectiveCurrency,
        supplier: supplierIds[0] || null,
        suppliers: supplierIds,
        delivery_time: deliveryTime,
        description: description,
        columns_config: columns,
        tax_percent: includeGst ? taxPercent : "0",
        delivery_status: deliveryStatus,
        payment_status: paymentStatus,
        paid_amount: finalPaid,
        items: [
          {
            product: productId,
            description: description,
            qty: qty || "1",
            rate: rate || "0",
            extra_data: extraData,
          },
        ],
      };

      let savedOrder: OrderDetail;
      const targetOrderId = order?.id || savedOrderId;
      if (targetOrderId) {
        savedOrder = await apiFetch<OrderDetail>(`/api/orders/${targetOrderId}/`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        savedOrder = await apiFetch<OrderDetail>("/api/orders/", { method: "POST", body: JSON.stringify(payload) });
      }

      // Mark as saved immediately so:
      // 1. auto-save draft timer will never write to localStorage again
      // 2. any subsequent save will UPDATE (PATCH) this order rather than create a duplicate with a new job id
      isSavedRef.current = true;
      setSavedOrderId(savedOrder.id);

      // Permanently remove the draft from localStorage
      try {
        localStorage.removeItem(draftKey);
      } catch {}

      // Upload pending images
      let imageUploadFailed = false;
      if (pendingFiles.length > 0) {
        for (const file of pendingFiles) {
          try {
            const fd = new FormData();
            fd.append("order", String(savedOrder.id));
            fd.append("image", file);
            await apiFetch<OrderImage>("/api/order-images/", {
              method: "POST",
              body: fd,
            });
          } catch (imgErr) {
            console.error("Image upload failed:", imgErr);
            imageUploadFailed = true;
          }
        }
      }

      if (imageUploadFailed) {
        toast.error(order || savedOrderId ? "Project updated, but some images failed to upload." : "Project created, but some images failed to upload. You can re-upload them on the project detail page.");
      } else {
        toast.success(order || savedOrderId ? "Project updated." : `Project ${savedOrder.order_no} created.`);
      }
      clearCreationOrigin();
      const target = searchParams?.get("returnUrl") || searchParams?.get("from") || "/orders";
      setRestoredDraft(false);
      setConfirmSaveOpen(false);
      router.push(target);
      router.refresh();
    } catch (e) {
      isSavedRef.current = false;
      if (e instanceof ApiError && e.data && typeof e.data === "object") {
        const errorMessages: string[] = [];
        for (const [field, val] of Object.entries(e.data)) {
          const msg = Array.isArray(val) ? val.join(", ") : typeof val === "object" ? JSON.stringify(val) : String(val);
          errorMessages.push(`${field}: ${msg}`);
        }
        setError(errorMessages.join(" | ") || e.message);
      } else {
        setError(e instanceof ApiError ? e.message : "Couldn't save this project.");
      }
    } finally {
      setSaving(false);
      setConfirmSaveOpen(false);
    }
  }

  async function handleAcceptOrder(startProduction: boolean) {
    if (!order || reviewLoading) return;
    setReviewLoading(true);
    try {
      const updated = await apiFetch<OrderDetail>(`/api/orders/${order.id}/accept/`, {
        method: "POST",
        body: JSON.stringify(startProduction ? { delivery_status: "in_process" } : {}),
      });
      toast.success(
        startProduction
          ? "Client order accepted and moved to In Process."
          : "Client order accepted."
      );
      if (startProduction) {
        setDeliveryStatus("in_process");
      }
      window.dispatchEvent(new Event("ananta:order-requests-updated"));
      onOrderUpdated?.(updated);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not accept order.");
    } finally {
      setReviewLoading(false);
    }
  }

  async function handleRejectOrder() {
    if (!order || reviewLoading) return;
    if (!rejectReason.trim()) {
      toast.error("Please enter a reason for declining this order request.");
      return;
    }
    setReviewLoading(true);
    try {
      const updated = await apiFetch<OrderDetail>(`/api/orders/${order.id}/reject/`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      toast.success("Client order request declined.");
      setRejectModalOpen(false);
      window.dispatchEvent(new Event("ananta:order-requests-updated"));
      onOrderUpdated?.(updated);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not decline order.");
    } finally {
      setReviewLoading(false);
    }
  }

  async function handleCopy() {
    if (!order) return;
    setCopying(true);
    try {
      const copy = await apiFetch<OrderDetail>(`/api/orders/${order.id}/copy/`, {
        method: "POST",
        body: JSON.stringify({ date: new Date().toISOString().slice(0, 10) }),
      });
      toast.success(`Copied to ${copy.order_no}.`);
      clearCreationOrigin();
      const target = searchParams?.get("returnUrl") || searchParams?.get("from") || "/orders";
      router.push(target);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't copy this project.");
    } finally {
      setCopying(false);
    }
  }

  const baseGrandTotal = effectiveCurrency !== baseCurrency ? totals.grandTotal * getRate(effectiveCurrency, baseCurrency, baseCurrency) : null;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-mono text-2xl font-extrabold text-ink">
            {order ? order.order_no : "New Project (AUTO)"}
          </h1>
          {projectTitle && (
            <p className="text-sm font-semibold text-ink-muted mt-0.5">{projectTitle}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {readOnly && (
            <span className="rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
              Viewing Mode
            </span>
          )}
          {order && (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setNotifyOpen(true)}
                title="Send notification to client via Email or WhatsApp"
              >
                <MessageSquare className="h-4 w-4" /> Notify
              </Button>
              {!readOnly && (
                <Button type="button" variant="secondary" onClick={handleCopy} loading={copying}>
                  <Copy className="h-4 w-4" /> Duplicate
                </Button>
              )}
              <Link href={`/orders/${order.id}/print`} target="_blank" rel="noreferrer">
                <Button type="button" variant="secondary">
                  <Printer className="h-4 w-4" /> Print
                </Button>
              </Link>
            </>
          )}
          {!order && (
            <Button type="button" variant="secondary" onClick={clearDraft} title="Reset all form fields">
              <RefreshCw className="h-4 w-4" /> Reset
            </Button>
          )}
          {readOnly ? (
            canEdit && (
              <Button
                type="button"
                variant="primary"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setReadOnly(false);
                  if (order?.id) {
                    window.history.replaceState(null, "", `/orders/${order.id}`);
                  }
                }}
              >
                <Pencil className="h-4 w-4" /> Edit Project
              </Button>
            )
          ) : (
            <Button
              type="submit"
              variant="primary"
              loading={saving}
              disabled={saving || isSavedRef.current}
            >
              {saving
                ? "Saving..."
                : isSavedRef.current
                ? "Saved!"
                : order || savedOrderId
                ? "Update Project"
                : "Save Project"}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/90 p-4 text-sm text-rose-800 flex items-start justify-between gap-3 shadow-xs">
          <div className="flex flex-col gap-1">
            <span className="font-bold">Cannot Save Project:</span>
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {order?.approval_status === "pending_approval" && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                Client Order Request — Awaiting Your Confirmation
              </h2>
              <p className="text-xs text-amber-800 mt-0.5">
                Submitted via Client Portal. Review quantities, set final pricing or supplier below (click Update Project to save edits), then Accept or Decline this order.
              </p>
            </div>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={reviewLoading}
                onClick={() => handleAcceptOrder(false)}
              >
                <CheckCircle2 className="h-4 w-4" /> Accept Order
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={reviewLoading}
                onClick={() => handleAcceptOrder(true)}
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-700" /> Accept &amp; Start Production
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={reviewLoading}
                onClick={() => {
                  setRejectReason("");
                  setRejectModalOpen(true);
                }}
              >
                <XCircle className="h-4 w-4" /> Decline
              </Button>
            </div>
          )}
        </div>
      )}

      {order?.approval_status === "rejected" && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/90 p-4 flex items-start gap-3 shadow-xs">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
            <XCircle className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-rose-950">Client Order Request Declined</h2>
            <p className="text-xs text-rose-800 mt-0.5">
              {order.rejection_reason
                ? `Reason: ${order.rejection_reason}`
                : "This client order request was declined."}
            </p>
          </div>
        </div>
      )}

      {restoredDraft && !order && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-2.5 text-xs text-emerald-900 shadow-xs">
          <span className="font-medium">
            Restored your unsaved project draft from this device. All your entered details are safe.
          </span>
          <button
            type="button"
            onClick={clearDraft}
            className="ml-3 font-bold underline hover:text-emerald-950 cursor-pointer"
          >
            Discard Draft
          </button>
        </div>
      )}

      {order && (
        <SendNotificationModal
          open={notifyOpen}
          onClose={() => setNotifyOpen(false)}
          target={{
            type: "order",
            id: order.id,
            title: `Project ${order.order_no}`,
            clientName: selectedClient ? selectedClient.client_name : order.client_name,
            companyName: selectedClient ? selectedClient.company_name : order.company_name,
            orderNo: order.order_no,
            amount: totals.grandTotal.toFixed(2),
            paidAmount: parseFloat(paidAmount || "0").toFixed(2),
            dueAmount: calculatedDueAmount.toFixed(2),
            currency: effectiveCurrency,
            date: date,
            status: deliveryStatus,
          }}
        />
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-5 lg:col-span-2">
          {/* Main Job Details Card */}
          <Card className="flex flex-col gap-5 p-5">
            <div className="border-b border-border pb-3">
              <h2 className="text-base font-bold text-ink">Project Information</h2>
              <p className="text-xs text-ink-muted mt-0.5">Basic client and project details</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Project / Job Name" required>
                <Input
                  value={projectTitle}
                  onChange={(e) => setProjectTitle(e.target.value)}
                  placeholder="e.g. Diamond Standy"
                  required
                  disabled={readOnly}
                />
              </Field>
              <Field label="Client" required>
                <Combobox
                  value={client || null}
                  onChange={(v) => handleClientChange(Number(v))}
                  options={clientOptions}
                  placeholder="Select client..."
                  onAddNew={readOnly ? undefined : () => setQuickAddClientOpen(true)}
                  addNewLabel="Add new client"
                  disabled={readOnly}
                />
              </Field>
              <Field label="Date" required>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required disabled={readOnly} />
              </Field>
              <Field label="Currency" hint="Changing currency converts rates instantly.">
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={effectiveCurrency}
                    onChange={(e) => handleCurrencyChange(e.target.value)}
                    className="max-w-[160px] font-mono font-bold"
                    disabled={readOnly}
                  >
                    <option value="INR">INR — Indian Rupee (₹)</option>
                    <option value="AED">AED — UAE Dirham (AED)</option>
                    <option value="USD">USD — US Dollar ($)</option>
                    <option value="EUR">EUR — Euro (€)</option>
                    <option value="GBP">GBP — British Pound (£)</option>
                    <option value="SAR">SAR — Saudi Riyal (SAR)</option>
                    <option value="QAR">QAR — Qatari Riyal</option>
                    <option value="KWD">KWD — Kuwaiti Dinar</option>
                    <option value="OMR">OMR — Omani Rial</option>
                    <option value="BHD">BHD — Bahraini Dinar</option>
                    <option value="CAD">CAD — Canadian Dollar</option>
                    <option value="AUD">AUD — Australian Dollar</option>
                    <option value="SGD">SGD — Singapore Dollar</option>
                  </Select>
                  {effectiveCurrency !== baseCurrency && (
                    <span className="flex items-center gap-1 text-[11px] font-semibold text-primary-700 bg-primary-50 px-2 py-1 rounded-md border border-primary-100">
                      <RefreshCw className="h-3 w-3 text-primary-600" />
                      1 {effectiveCurrency} = {getRate(effectiveCurrency, baseCurrency, baseCurrency).toFixed(4)} {baseCurrency}
                    </span>
                  )}
                </div>
              </Field>
            </div>

            {/* Product & Specifications Section */}
            <div className="mt-2 border-t border-border pt-4">
              <div className="flex items-center justify-between pb-3">
                <div>
                  <h2 className="text-base font-bold text-ink">Product & Specifications</h2>
                  <p className="text-xs text-ink-muted mt-0.5">Define the product, quantity, rate, and job specifications</p>
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={addColumn}
                    className="text-xs font-semibold text-primary-600 hover:text-primary-700 hover:underline cursor-pointer flex items-center gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Custom Spec Field
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <Field label="Product" required>
                    <Combobox
                      value={productId || null}
                      onChange={(v) => setProductId(Number(v))}
                      options={productOptions}
                      placeholder="Select product..."
                      onAddNew={readOnly ? undefined : () => setQuickAddProductOpen(true)}
                      addNewLabel="Add new product"
                      disabled={readOnly}
                    />
                  </Field>
                </div>

                <Field label="Quantity (Qty)" required>
                  <Input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    placeholder="e.g. 100"
                    required
                    disabled={readOnly}
                  />
                </Field>

                <Field label="Rate" required>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                    placeholder="e.g. 45"
                    required
                    disabled={readOnly}
                  />
                </Field>

                <Field label="Calculated Amount">
                  <div className="h-10 px-3 py-2 rounded-lg bg-surface-sunken border border-border flex items-center justify-between">
                    <span className="text-xs text-ink-muted">
                      {qty && rate ? `${rate} × ${qty}` : "Total"}
                    </span>
                    <span className="font-mono text-sm font-bold text-ink">
                      {formatCurrency(totals.subtotal, effectiveCurrency)}
                    </span>
                  </div>
                </Field>
              </div>

              <div className="mt-4">
                <div className="flex flex-col gap-1.5">
                  {/* Header Toolbar: Label on Left, Expand & Size Controls on Right */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <label className="text-[13px] font-semibold text-ink">
                        Description / Specifications
                      </label>
                      {descLineCount > 1 && (
                        <span className="text-[11px] font-semibold text-ink-muted bg-surface-sunken px-2 py-0.5 rounded-full border border-border">
                          {descLineCount} lines
                        </span>
                      )}
                    </div>

                    {/* Size Adjustment & Expand Options */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {/* Quick Size Presets */}
                      <div className="inline-flex items-center rounded-md border border-border bg-surface-sunken p-0.5 shadow-2xs">
                        <span className="text-[10px] font-semibold text-ink-muted px-1.5 select-none">
                          Size:
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setIsDescExpanded(false);
                            handleSetDescRows(3);
                          }}
                          className={clsx(
                            "px-1.5 py-0.5 rounded text-[10.5px] font-medium transition cursor-pointer",
                            !isDescExpanded && descRows === 3
                              ? "bg-white text-ink font-bold shadow-2xs border border-border/60"
                              : "text-ink-muted hover:text-ink"
                          )}
                          title="Compact size (3 lines)"
                        >
                          Sm (3)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsDescExpanded(false);
                            handleSetDescRows(6);
                          }}
                          className={clsx(
                            "px-1.5 py-0.5 rounded text-[10.5px] font-medium transition cursor-pointer",
                            !isDescExpanded && descRows === 6
                              ? "bg-white text-ink font-bold shadow-2xs border border-border/60"
                              : "text-ink-muted hover:text-ink"
                          )}
                          title="Medium size (6 lines)"
                        >
                          Md (6)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsDescExpanded(false);
                            handleSetDescRows(12);
                          }}
                          className={clsx(
                            "px-1.5 py-0.5 rounded text-[10.5px] font-medium transition cursor-pointer",
                            !isDescExpanded && descRows === 12
                              ? "bg-white text-ink font-bold shadow-2xs border border-border/60"
                              : "text-ink-muted hover:text-ink"
                          )}
                          title="Large size (12 lines)"
                        >
                          Lg (12)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsDescExpanded(false);
                            handleAutoFitDesc();
                          }}
                          className="px-1.5 py-0.5 rounded text-[10.5px] font-medium text-primary-700 hover:text-primary-800 hover:bg-white/80 transition cursor-pointer"
                          title="Auto fit all lines"
                        >
                          Auto Fit
                        </button>
                        <div className="flex items-center border-l border-border/80 pl-1 ml-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setIsDescExpanded(false);
                              handleSetDescRows(descRows - 2);
                            }}
                            className="p-1 rounded text-ink-muted hover:text-ink hover:bg-white/80 transition cursor-pointer"
                            title="Decrease height by 2 rows"
                          >
                            <Minus className="h-2.5 w-2.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsDescExpanded(false);
                              handleSetDescRows(descRows + 2);
                            }}
                            className="p-1 rounded text-ink-muted hover:text-ink hover:bg-white/80 transition cursor-pointer"
                            title="Increase height by 2 rows"
                          >
                            <Plus className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expand / Collapse Button */}
                      <button
                        type="button"
                        onClick={() => setIsDescExpanded((prev) => !prev)}
                        className={clsx(
                          "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold shadow-2xs transition cursor-pointer",
                          isDescExpanded
                            ? "border-primary-300 bg-primary-50 text-primary-800"
                            : "border-border bg-surface hover:bg-surface-hover text-ink"
                        )}
                        title={isDescExpanded ? "Collapse to compact view" : "Expand to view full content"}
                      >
                        {isDescExpanded ? (
                          <>
                            <Minimize2 className="h-3.5 w-3.5 text-primary-600" />
                            <span>Collapse</span>
                          </>
                        ) : (
                          <>
                            <Maximize2 className="h-3.5 w-3.5 text-primary-600" />
                            <span>Expand</span>
                          </>
                        )}
                      </button>

                      {/* Fullscreen Modal View Button */}
                      <button
                        type="button"
                        onClick={() => setDescModalOpen(true)}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-surface hover:bg-surface-hover px-2 py-1 text-xs font-semibold text-ink shadow-2xs transition cursor-pointer"
                        title="Open in fullscreen dialog for comfortable editing"
                      >
                        <Expand className="h-3.5 w-3.5 text-ink-muted" />
                        <span className="hidden sm:inline">Full View</span>
                      </button>
                    </div>
                  </div>

                  {/* Textarea with resize-y enabled */}
                  <div className="relative">
                    <Textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="e.g. 350 gsm with matt / size details / finishing requirements / multi-location quantities..."
                      rows={isDescExpanded ? Math.max(14, descLineCount + 2) : descRows}
                      disabled={readOnly}
                      className={clsx(
                        "resize-y font-mono sm:font-sans text-xs sm:text-sm leading-relaxed transition-all shadow-2xs",
                        isDescExpanded ? "min-h-[280px]" : "min-h-[80px]"
                      )}
                    />
                  </div>

                  {/* Helper footer */}
                  <div className="flex items-center justify-between text-[11px] text-ink-muted px-0.5">
                    <span>
                      💡 Tip: Drag bottom-right corner ↘ to adjust to any custom height.
                    </span>
                    {description && (
                      <span>
                        {description.length} chars • {descLineCount} {descLineCount === 1 ? "line" : "lines"}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Dynamic Custom Spec Fields */}
              {columns.length > 0 && (
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 bg-surface-sunken/50 p-3 rounded-lg border border-border/80">
                  {columns.map((col) => (
                    <div key={col.key} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-xs font-semibold text-ink-muted">
                        <input
                          value={col.label}
                          onChange={(e) =>
                            setColumns((prev) =>
                              prev.map((c) => (c.key === col.key ? { ...c, label: e.target.value } : c))
                            )
                          }
                          disabled={readOnly}
                          className="border-b border-dashed border-border-strong bg-transparent pb-0.5 text-xs font-bold text-ink-muted focus:border-primary-400 focus:outline-hidden disabled:opacity-80"
                        />
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => removeColumn(col.key)}
                            className="text-ink-faint hover:text-rose-600 cursor-pointer p-0.5"
                            title="Remove custom field"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <Input
                        value={extraData[col.key] || ""}
                        onChange={(e) => updateExtraField(col.key, e.target.value)}
                        placeholder={`Enter ${col.label.toLowerCase()}...`}
                        disabled={readOnly}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Vendor & Delivery Section */}
            <div className="mt-2 border-t border-border pt-4">
              <div className="pb-3">
                <h2 className="text-base font-bold text-ink">Vendor & Delivery</h2>
                <p className="text-xs text-ink-muted mt-0.5">Supplier assignment and delivery schedule</p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Vendors / Suppliers (optional)" hint="You can assign multiple suppliers to this job">
                  <MultiSupplierSelect
                    values={supplierIds}
                    onChange={setSupplierIds}
                    options={supplierOptions}
                    placeholder="Select vendors / suppliers..."
                    onAddNew={readOnly ? undefined : () => setQuickAddSupplierOpen(true)}
                    addNewLabel="Add new supplier"
                    disabled={readOnly}
                  />
                </Field>
                <Field label="Delivery Time / Instructions">
                  <Input
                    value={deliveryTime}
                    onChange={(e) => setDeliveryTime(e.target.value)}
                    placeholder="e.g. Aje Joie chhe print thai ne / Urgent"
                    disabled={readOnly}
                  />
                </Field>
              </div>
            </div>
          </Card>

          {order?.id && (
            <ActivityTimeline
              endpoint={`/api/orders/${order.id}/timeline/`}
              refreshTrigger={saving}
              title="Order History & Audit Timeline"
            />
          )}
        </div>

        {/* Right Sidebar: Billing, Status & Proofs */}
        <div className="flex flex-col gap-5">
          <Card className="flex flex-col gap-3.5 p-5">
            <CardHeader title="Billing & Taxation" />

            {/* GST / Tax Checkbox */}
            <label className={`flex items-center gap-2 text-sm font-semibold text-ink select-none bg-surface-sunken p-2.5 rounded-lg border border-border transition ${readOnly ? "opacity-90 cursor-default" : "cursor-pointer hover:bg-surface-elevated"}`}>
              <input
                type="checkbox"
                checked={includeGst}
                onChange={(e) => setIncludeGst(e.target.checked)}
                disabled={readOnly}
                className="h-4 w-4 rounded border-border-strong text-primary-600 focus:ring-primary-500/20 cursor-pointer disabled:cursor-default"
              />
              <span>Include GST / Tax</span>
            </label>

            {/* GST details shown only when checkbox is checked */}
            {includeGst ? (
              <div className="flex flex-col gap-3 pt-1 animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-ink-muted">Total (Without GST)</span>
                  <span className="tnum font-semibold text-ink">{formatCurrency(totals.subtotal, effectiveCurrency)}</span>
                </div>

                <Field label="GST / Tax %">
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={taxPercent}
                    onChange={(e) => setTaxPercent(e.target.value)}
                    placeholder="18"
                    disabled={readOnly}
                  />
                </Field>

                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-ink-muted">GST Tax Amount ({taxPercent}%)</span>
                  <span className="tnum font-semibold text-ink">{formatCurrency(totals.tax, effectiveCurrency)}</span>
                </div>

                <div className="mt-1 flex flex-col gap-1 border-t border-border pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13.5px] font-bold text-ink">Total Bill (With GST)</span>
                    <span className="tnum text-xl font-extrabold text-primary-600">{formatCurrency(totals.grandTotal, effectiveCurrency)}</span>
                  </div>
                  {baseGrandTotal !== null && (
                    <div className="flex items-center justify-between text-xs text-ink-muted">
                      <span>In Org Base ({baseCurrency}):</span>
                      <span className="font-mono font-bold text-ink">{formatCurrency(baseGrandTotal, baseCurrency)}</span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="pt-1 flex flex-col gap-1 border-t border-border mt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[13.5px] font-bold text-ink">Total Bill</span>
                  <span className="tnum text-xl font-extrabold text-primary-600">{formatCurrency(totals.grandTotal, effectiveCurrency)}</span>
                </div>
                {baseGrandTotal !== null && (
                  <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>In Org Base ({baseCurrency}):</span>
                    <span className="font-mono font-bold text-ink">{formatCurrency(baseGrandTotal, baseCurrency)}</span>
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card className="flex flex-col gap-4 p-5">
            <Field label="Delivery Status">
              <Select value={deliveryStatus} onChange={(e) => setDeliveryStatus(e.target.value as typeof deliveryStatus)} disabled={readOnly}>
                <option value="pending">Pending</option>
                <option value="in_process">In Process</option>
                <option value="ready">Ready</option>
                <option value="delivered">Delivered</option>
              </Select>
            </Field>
            <Field label="Payment Status">
              <Select value={paymentStatus} onChange={(e) => handlePaymentStatusChange(e.target.value as typeof paymentStatus)} disabled={readOnly}>
                <option value="pending">Pending (Unpaid)</option>
                <option value="advance">Advance (Advance Received)</option>
                <option value="partial">Partial (Partial Payment)</option>
                <option value="paid">Paid (Fully Paid)</option>
              </Select>
            </Field>

            {(paymentStatus === "advance" || paymentStatus === "partial") && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3.5 flex flex-col gap-3">
                <Field
                  label={paymentStatus === "advance" ? "Advance Amount Received" : "Partial Amount Received"}
                  hint={`Enter amount collected in ${effectiveCurrency}`}
                >
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    max={totals.grandTotal}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    disabled={readOnly}
                    className="font-mono font-bold bg-white text-emerald-700"
                  />
                </Field>

                <div className="pt-2 border-t border-amber-200/60 flex flex-col gap-1.5 text-xs">
                  <div className="flex justify-between text-ink-muted">
                    <span>Total Bill:</span>
                    <span className="font-mono font-semibold text-ink">{formatCurrency(totals.grandTotal, effectiveCurrency)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>{paymentStatus === "advance" ? "Advance Received:" : "Amount Received:"}</span>
                    <span className="font-mono">
                      {formatCurrency(parseFloat(paidAmount) || 0, effectiveCurrency)}
                    </span>
                  </div>
                  <div className="flex justify-between text-amber-900 font-bold border-t border-amber-200/60 pt-1 text-[13px]">
                    <span>Outstanding Due:</span>
                    <span className="font-mono text-rose-600">
                      {formatCurrency(calculatedDueAmount, effectiveCurrency)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {paymentStatus === "paid" && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs flex items-center justify-between text-emerald-800">
                <span className="font-bold">✓ Fully Settled</span>
                <span className="font-mono font-bold">{formatCurrency(totals.grandTotal, effectiveCurrency)}</span>
              </div>
            )}

            {paymentStatus === "pending" && (
              <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-3 text-xs flex items-center justify-between text-rose-800">
                <span className="font-bold">Pending Full Balance</span>
                <span className="font-mono font-bold">{formatCurrency(totals.grandTotal, effectiveCurrency)}</span>
              </div>
            )}
          </Card>

          <Card className="flex flex-col gap-3 p-5">
            <CardHeader title="Project Images / Proofs" />
            <ProjectImageUploader
              orderId={order?.id}
              existingImages={existingImages}
              pendingFiles={pendingFiles}
              onPendingFilesChange={setPendingFiles}
              onImageUploaded={(newImg) => setExistingImages((prev) => [...prev, newImg])}
              onImageDeleted={(delId) => setExistingImages((prev) => prev.filter((img) => img.id !== delId))}
              readOnly={readOnly}
            />
          </Card>
        </div>
      </div>

      {error && <p className="text-[13px] font-medium text-primary-600">{error}</p>}

      {/* Quick Add Client Modal */}
      <SlideOver
        open={quickAddClientOpen}
        onClose={() => setQuickAddClientOpen(false)}
        title="Add New Client"
        size="lg"
      >
        <ClientForm
          client={null}
          countries={countries}
          onCancel={() => setQuickAddClientOpen(false)}
          onSaved={(savedClient) => {
            setQuickAddClientOpen(false);
            if (savedClient) {
              setClients((prev) => [savedClient, ...prev]);
              handleClientChange(savedClient.id);
            } else {
              reloadClients();
            }
          }}
        />
      </SlideOver>

      {/* Quick Add Supplier Modal */}
      <SlideOver
        open={quickAddSupplierOpen}
        onClose={() => setQuickAddSupplierOpen(false)}
        title="Add New Supplier"
        size="lg"
      >
        <SupplierForm
          supplier={null}
          onCancel={() => setQuickAddSupplierOpen(false)}
          onSaved={(savedSupplier) => {
            setQuickAddSupplierOpen(false);
            if (savedSupplier) {
              setSuppliers((prev) => [savedSupplier, ...prev]);
              setSupplierIds((prev) =>
                prev.includes(savedSupplier.id) ? prev : [...prev, savedSupplier.id]
              );
            }
            reloadSuppliers();
          }}
        />
      </SlideOver>

      {/* Quick Add Product Modal */}
      <ProductModal
        open={quickAddProductOpen}
        onClose={() => setQuickAddProductOpen(false)}
        onSaved={(savedProduct) => {
          setQuickAddProductOpen(false);
          setProducts((prev) => [savedProduct, ...prev]);
          setProductId(savedProduct.id);
          reloadProducts();
        }}
      />

      {/* Confirm Save / Update Dialog */}
      <ConfirmDialog
        open={confirmSaveOpen && !isSavedRef.current}
        onClose={() => {
          if (!saving) setConfirmSaveOpen(false);
        }}
        onConfirm={proceedSave}
        title={order || savedOrderId ? "Update Project?" : "Save New Project?"}
        description={
          order || savedOrderId
            ? `Are you sure you want to save all changes to Project "${order?.order_no || "current"}"?`
            : "Are you sure you want to create and save this new project?"
        }
        confirmLabel={order || savedOrderId ? "Yes, Update" : "Yes, Save"}
        loading={saving}
        variant="primary"
      />

      {/* Fullscreen / Pop-out Modal for Description & Specifications */}
      <Modal
        open={descModalOpen}
        onClose={() => setDescModalOpen(false)}
        title="Description / Specifications — Full View"
        width="max-w-3xl"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span className="font-semibold text-ink">
              {projectTitle || "Project Specifications"} {productId ? `• Product #${productId}` : ""}
            </span>
            <span>
              {descLineCount} {descLineCount === 1 ? "line" : "lines"} • {description?.length || 0} characters
            </span>
          </div>

          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Type or paste comprehensive specifications, delivery quantities, finishing parameters..."
            rows={18}
            disabled={readOnly}
            className="w-full font-mono text-xs leading-relaxed resize-y min-h-[360px] border-primary-300 focus:border-primary-500"
            autoFocus
          />

          <div className="flex items-center justify-between pt-2 border-t border-border">
            <span className="text-xs text-ink-muted">
              Press Escape or click &apos;Done&apos; to return to the project form.
            </span>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setDescModalOpen(false)}
            >
              Done &amp; Close
            </Button>
          </div>
        </div>
      </Modal>

      {/* Decline Client Order Request Modal */}
      <Modal
        open={rejectModalOpen}
        onClose={() => {
          if (!reviewLoading) setRejectModalOpen(false);
        }}
        title="Decline Client Order Request"
        width="max-w-md"
      >
        <div className="flex flex-col gap-4 p-1">
          <p className="text-xs text-ink-muted">
            Please explain why this request is being declined. The client will see this note and receive an in-app notification.
          </p>
          <Field label="Reason for Declining *">
            <Textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g., Minimum order quantity is 500 pcs, or artwork resolution is too low..."
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={reviewLoading}
              onClick={() => setRejectModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={reviewLoading}
              disabled={reviewLoading || !rejectReason.trim()}
              onClick={handleRejectOrder}
            >
              Confirm Decline
            </Button>
          </div>
        </div>
      </Modal>
    </form>
  );
}

