"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import {
  LayoutDashboard,
  Users,
  Building2,
  Package,
  Truck,
  FolderKanban,
  ClipboardCheck,
  MessageSquare,
  Mail,
  FileText,
  Calculator,
  BarChart3,
  UserCog,
  ShieldCheck,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { apiFetch, Paginated } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useSidebar } from "@/lib/sidebar-context";
import { MODULES } from "@/lib/modules";
import { OrgSwitcher } from "./OrgSwitcher";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  module: (typeof MODULES)[keyof typeof MODULES] | null;
}

const NAV_GROUPS: { label: string | null; items: NavItem[] }[] = [
  {
    label: null,
    items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, module: null }],
  },
  {
    label: "Master Data",
    items: [
      { href: "/clients", label: "Clients", icon: Users, module: MODULES.CLIENTS },
      { href: "/companies", label: "Companies", icon: Building2, module: MODULES.COMPANIES },
      { href: "/products", label: "Products", icon: Package, module: MODULES.CATALOG },
      { href: "/suppliers", label: "Suppliers", icon: Truck, module: MODULES.SUPPLIERS },
    ],
  },
  {
    label: "Work",
    items: [
      { href: "/orders", label: "Projects", icon: FolderKanban, module: MODULES.ORDERS },
      { href: "/quotations", label: "Quotations", icon: FileText, module: MODULES.QUOTATIONS },
      { href: "/costing", label: "Costing", icon: Calculator, module: MODULES.COSTING },
      { href: "/marketing", label: "Marketing", icon: Mail, module: MODULES.MARKETING },
    ],
  },
  {
    label: null,
    items: [
      { href: "/reports", label: "Reports", icon: BarChart3, module: MODULES.REPORTS },
      { href: "/order-requests", label: "Order Requests", icon: ClipboardCheck, module: MODULES.ORDERS },
      { href: "/notifications", label: "Inbox & Alerts", icon: MessageSquare, module: MODULES.NOTIFICATIONS },
    ],
  },
  {
    label: "Admin",
    items: [
      { href: "/users", label: "Users", icon: UserCog, module: MODULES.USERS },
      { href: "/roles", label: "Roles & Permissions", icon: ShieldCheck, module: MODULES.USERS },
      { href: "/settings", label: "Settings", icon: Settings, module: MODULES.SETTINGS },
    ],
  },
];

const CLIENT_NAV_GROUPS: { label: string | null; items: NavItem[] }[] = [
  {
    label: "Client Portal",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, module: null },
      { href: "/quotations", label: "My Quotations", icon: FileText, module: MODULES.QUOTATIONS },
      { href: "/orders", label: "My Orders & Tracking", icon: FolderKanban, module: MODULES.ORDERS },
      { href: "/notifications", label: "Inbox & Updates", icon: MessageSquare, module: MODULES.NOTIFICATIONS },
      { href: "/products", label: "Product Catalog", icon: Package, module: MODULES.CATALOG },
      { href: "/companies", label: "My Company Profile", icon: Building2, module: MODULES.COMPANIES },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const { can, user, isClientUser } = useAuth();
  const { isCollapsed, toggleSidebar } = useSidebar();
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);

  const canViewOrders = can(MODULES.ORDERS, "view");
  const canViewNotifications = can(MODULES.NOTIFICATIONS, "view");

  useEffect(() => {
    if (!canViewNotifications) {
      setUnreadNotificationsCount(0);
      return;
    }
    const cached = (window as Window & { __anantaUnreadCount?: number }).__anantaUnreadCount;
    if (typeof cached === "number") {
      setUnreadNotificationsCount(cached);
    }
    const onUnreadUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ count?: number }>).detail;
      if (typeof detail?.count === "number") {
        setUnreadNotificationsCount(detail.count);
      }
    };
    window.addEventListener("ananta:unread-count", onUnreadUpdate);
    return () => {
      window.removeEventListener("ananta:unread-count", onUnreadUpdate);
    };
  }, [canViewNotifications]);
  useEffect(() => {
    if (isClientUser || !canViewOrders) return;
    let active = true;
    const loadCount = () => {
      apiFetch<Paginated<unknown>>("/api/orders/?scope=requests&page_size=1")
        .then((res) => {
          if (active) setPendingRequestsCount(res.pending_approval_count ?? 0);
        })
        .catch(() => {});
    };
    loadCount();
    const handleUpdate = () => loadCount();
    window.addEventListener("ananta:order-requests-updated", handleUpdate);
    return () => {
      active = false;
      window.removeEventListener("ananta:order-requests-updated", handleUpdate);
    };
  }, [isClientUser, canViewOrders, pathname]);

  // Keyboard shortcut Ctrl+B / Cmd+B to toggle sidebar
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleSidebar]);

  return (
    <aside
      className={clsx(
        "flex flex-none flex-col border-r border-border bg-surface transition-[width] duration-300 ease-in-out relative select-none",
        isCollapsed ? "w-[72px]" : "w-64"
      )}
    >
      {/* Top Organization Branding Header */}
      <OrgSwitcher isCollapsed={isCollapsed} />

      {/* Frappe Portal Badge when Client User */}
      {!isCollapsed && isClientUser && (
        <div className="mx-3 my-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs select-none">
          <div className="font-bold text-emerald-900 flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Client Portal</span>
          </div>
          {user?.linked_client_name && (
            <div className="text-[11px] text-emerald-700 font-semibold truncate mt-0.5">
              {user.linked_client_name}
              {user.linked_client_company_name ? ` (${user.linked_client_company_name})` : ""}
            </div>
          )}
        </div>
      )}

      {/* Main Navigation List */}
      <nav className={clsx("flex-1 overflow-y-auto pb-4 overflow-x-hidden", isCollapsed ? "px-2" : "px-3")}>
        {(isClientUser ? CLIENT_NAV_GROUPS : NAV_GROUPS).map((group, gi) => {
          const items = group.items.filter((item) => item.module === null || can(item.module, "view"));
          if (items.length === 0) return null;
          return (
            <div key={gi} className={gi === 0 ? "" : isCollapsed ? "mt-3" : "mt-5"}>
              {group.label && (
                <>
                  {isCollapsed ? (
                    <div className="mx-auto my-2 w-7 border-t border-border/70" />
                  ) : (
                    <div className="mb-1.5 px-3 text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                      {group.label}
                    </div>
                  )}
                </>
              )}
              <div className="flex flex-col gap-0.5">
                {items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(item.href + "/");
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      prefetch={true}
                      title={isCollapsed ? item.label : undefined}
                      className={clsx(
                        "group relative flex items-center rounded-lg transition-all",
                        isCollapsed
                          ? "h-10 w-10 mx-auto justify-center"
                          : "gap-2.5 border-l-[3px] px-3 py-2 text-[13.5px] font-semibold",
                        active
                          ? isCollapsed
                            ? "bg-primary-50 text-primary-600 ring-1 ring-primary-200"
                            : "border-primary-500 bg-primary-50 text-primary-600 font-bold"
                          : isCollapsed
                            ? "text-ink-muted hover:bg-surface-sunken hover:text-ink"
                            : "border-transparent text-ink-muted hover:bg-surface-sunken hover:text-ink",
                      )}
                    >
                      <Icon
                        className={clsx(
                          "flex-none transition-transform duration-150 group-hover:scale-110",
                          isCollapsed ? "h-5 w-5" : "h-[18px] w-[18px]"
                        )}
                        strokeWidth={active ? 2.2 : 2}
                      />
                      {!isCollapsed && (
                        <>
                          <span className="truncate flex-1">{item.label}</span>
                          {item.href === "/order-requests" && pendingRequestsCount > 0 && (
                            <span className="ml-auto inline-flex items-center justify-center rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-800 font-mono">
                              {pendingRequestsCount}
                            </span>
                          )}
                          {item.href === "/notifications" && unreadNotificationsCount > 0 && (
                            <span
                              className="ml-auto inline-flex items-center gap-1.5"
                              title={`${unreadNotificationsCount} unread`}
                            >
                              <span className="relative flex h-2 w-2">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-primary-500" />
                              </span>
                              <span className="inline-flex items-center justify-center rounded-full bg-primary-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white font-mono">
                                {unreadNotificationsCount > 99 ? "99+" : unreadNotificationsCount}
                              </span>
                            </span>
                          )}
                        </>
                      )}
                      {isCollapsed && item.href === "/order-requests" && pendingRequestsCount > 0 && (
                        <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-surface" />
                      )}
                      {isCollapsed && item.href === "/notifications" && unreadNotificationsCount > 0 && (
                        <span
                          className="absolute top-1.5 right-1.5 flex h-2.5 w-2.5"
                          title={`${unreadNotificationsCount} unread`}
                        >
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary-500 ring-2 ring-surface" />
                        </span>
                      )}

                      {/* Tooltip on hover when collapsed */}
                      {isCollapsed && (
                        <div className="pointer-events-none absolute left-[calc(100%+10px)] z-50 hidden whitespace-nowrap rounded-md bg-ink px-2.5 py-1 text-[12px] font-semibold text-white shadow-md transition-all group-hover:flex items-center animate-in fade-in zoom-in-95 duration-100">
                          {item.label}
                        </div>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Bottom Footer with Sidebar Collapse Toggle */}
      <div className={clsx("border-t border-border p-2.5 transition-all", isCollapsed ? "flex justify-center" : "px-3")}>
        <button
          onClick={toggleSidebar}
          title={isCollapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
          className={clsx(
            "flex items-center rounded-lg text-[13px] font-semibold text-ink-muted hover:bg-surface-sunken hover:text-ink transition-colors cursor-pointer group",
            isCollapsed ? "h-10 w-10 justify-center" : "w-full gap-2.5 px-2.5 py-2"
          )}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="h-[18px] w-[18px] text-ink-faint group-hover:text-ink transition-colors" />
          ) : (
            <>
              <PanelLeftClose className="h-[18px] w-[18px] text-ink-faint group-hover:text-ink transition-colors" />
              <span className="flex-1 text-left truncate">Collapse menu</span>
              <kbd className="hidden sm:inline-block rounded border border-border bg-surface-sunken px-1.5 py-0.5 text-[10px] font-mono text-ink-faint">
                Ctrl+B
              </kbd>
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
