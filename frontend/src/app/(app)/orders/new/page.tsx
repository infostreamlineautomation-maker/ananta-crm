"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { OrderForm } from "../OrderForm";
import { ClientOrderRequestForm } from "@/components/orders/ClientOrderRequestForm";

export default function NewOrderPage() {
  const searchParams = useSearchParams();
  const { isClientUser, can } = useAuth();
  const projectParam = searchParams.get("project");
  const initialProjectId = projectParam ? Number(projectParam) : undefined;

  return (
    <div className="flex flex-col gap-5">
      <Link href="/orders" className="flex w-fit items-center gap-1.5 text-[13px] font-semibold text-ink-muted hover:text-ink">
        <ArrowLeft className="h-3.5 w-3.5" /> {isClientUser ? "Back to My Orders" : "Back to Projects"}
      </Link>
      {isClientUser ? (
        can("orders", "add") ? (
          <ClientOrderRequestForm />
        ) : (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
            You do not have permission to place new orders. Please contact your administrator.
          </div>
        )
      ) : (
        <OrderForm initialProjectId={initialProjectId} />
      )}
    </div>
  );
}
