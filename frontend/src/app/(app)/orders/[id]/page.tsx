"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { OrderDetail } from "@/lib/types";
import { useAuth } from "@/lib/auth-context";
import { OrderForm } from "../OrderForm";
import { ClientOrderPortalView } from "@/components/orders/ClientOrderPortalView";
import { ClientOrderRequestForm } from "@/components/orders/ClientOrderRequestForm";
import { LoadingState } from "@/components/ui/LoadingState";

export default function EditOrderPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const { isClientUser, can } = useAuth();
  const isViewOnly = searchParams.get("viewOnly") === "true" || searchParams.get("mode") === "view";
  const isPortalEditMode = searchParams.get("edit") === "true";
  const orderId = Number(params.id);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<OrderDetail>(`/api/orders/${orderId}/`)
      .then(setOrder)
      .finally(() => setLoading(false));
  }, [orderId]);

  const canPortalEditOrder = Boolean(
    isClientUser &&
      can("orders", "edit") &&
      order?.submitted_by_client &&
      order?.approval_status === "pending_approval"
  );

  return (
    <div className="flex flex-col gap-5">
      <Link href="/orders" className="flex w-fit items-center gap-1.5 text-[13px] font-semibold text-ink-muted hover:text-ink">
        <ArrowLeft className="h-3.5 w-3.5" /> {isClientUser ? "Back to My Orders" : "Back to Projects"}
      </Link>
      {loading ? (
        <div className="flex min-h-[50vh] items-center justify-center">
          <LoadingState size="lg" label="Loading Project..." sublabel="Preparing project details" />
        </div>
      ) : order ? (
        isClientUser ? (
          isPortalEditMode && canPortalEditOrder ? (
            <ClientOrderRequestForm order={order} />
          ) : (
            <ClientOrderPortalView order={order} canEdit={canPortalEditOrder} />
          )
        ) : (
          <OrderForm order={order} readOnly={isViewOnly} onOrderUpdated={setOrder} />
        )
      ) : (
        <p className="text-sm text-ink-faint">Project not found.</p>
      )}
    </div>
  );
}
