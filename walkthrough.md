# Ananta CRM — System Architecture & Technical Walkthrough

## 1. Overview & Tech Stack

**Ananta CRM** is a multi-organization ERP, Client Portal, Sales Pipeline, and Email/WhatsApp Marketing platform tailored for print & packaging workflows.

| Layer | Technology / Stack | Key Implementation Files |
| :--- | :--- | :--- |
| **Backend Framework** | Python 3.12, Django 6.1, Django REST Framework 3.18, `django-filter` | [settings.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/config/settings.py), [urls.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/config/urls.py) |
| **Database** | PostgreSQL (via `DATABASE_URL` with `dj-database-url` or local `ananta_crm`), SQLite supported for isolated tests | [settings.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/config/settings.py) |
| **WSGI & Static Files** | Gunicorn (`--workers 3`), WhiteNoise (`CompressedStaticFilesStorage`) | [render.yaml](file:///d:/work/anantagraphics.com/ananta-crm/render.yaml), [settings.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/config/settings.py) |
| **Media & Document Processing** | Local `FileSystemStorage` (`/uploads`) or Cloudinary (`DynamicCloudinaryStorage`), `pypdfium2`, `pypdf`, `openpyxl`, `Pillow` | [storage.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/storage.py), [requirements.txt](file:///d:/work/anantagraphics.com/ananta-crm/backend/requirements.txt) |
| **Frontend** | Next.js 16.3.4 (App Router), React 19.2.8, TypeScript 5, Tailwind CSS v4 | [package.json](file:///d:/work/anantagraphics.com/ananta-crm/frontend/package.json), [next.config.ts](file:///d:/work/anantagraphics.com/ananta-crm/frontend/next.config.ts) |
| **Client Utilities** | `lucide-react`, `clsx`, `jspdf`, `jspdf-autotable`, `xlsx` | [package.json](file:///d:/work/anantagraphics.com/ananta-crm/frontend/package.json) |
| **Messaging & External APIs** | Per-org SMTP (`django.core.mail`), optional IMAP (`imaplib`), Meta WhatsApp Cloud API (`v20.0`), Custom Webhooks, DNS DoH (`dns.google`), `open.er-api.com` | [mailer.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/organizations/mailer.py), [deliverability.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/marketing/deliverability.py), [automations.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/marketing/automations.py) |

### High-Level Architecture Diagram

```mermaid
flowchart LR
    Browser["Next.js 16 App Router Frontend"] -->|Session Cookie + X-CSRFToken| Django["Django 6.1 + DRF API"]
    Django --> MW["OrganizationMiddleware (session active_organization_id)"]
    MW --> Auth["ModulePermission & Portal Row Scoping"]
    Auth --> ERP["ERP Apps: Clients, Catalog, Suppliers, Orders/Projects, Quotations, Costing, Reports"]
    Auth --> Notif["Notifications & Inbox Chat"]
    Auth --> Mkt["Marketing: Campaigns, Leads Book, Groups, Tracking, Automations"]

    ERP --> DB[("PostgreSQL")]
    Notif --> DB
    Mkt --> DB
    ERP --> Media["Local Disk / DynamicCloudinaryStorage"]
    Mkt --> SMTP["Per-Org SMTP / Optional IMAP"]
    Mkt --> WA["Meta WhatsApp Cloud API v20.0 / Webhook / 1-Click wa.me"]
    ERP --> Forex["open.er-api.com Forex Sync"]
```

---

## 2. Request Lifecycle, Security, Session Auth & Multi-Tenancy

### Authentication & CSRF Mechanics
- **Session-Cookie Auth**: DRF uses `SessionAuthentication` globally with `IsAuthenticated` as default permission ([settings.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/config/settings.py)). There are no JWT or Bearer tokens for user sessions.
- **CSRF Handling**:
  - Frontend `ensureCsrf()` in [api.ts](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/lib/api.ts) inspects `document.cookie` for `csrftoken`; if absent, calls `GET /api/auth/csrf/` before login or any mutating request (`POST`/`PUT`/`PATCH`/`DELETE`), injecting `X-CSRFToken`.
  - All `apiFetch` calls pass `credentials: "include"`.
  - In production (`DJANGO_DEBUG=false`), cookies use `SESSION_COOKIE_SECURE=True`, `CSRF_COOKIE_SECURE=True`, `SESSION_COOKIE_HTTPONLY=True`, `SameSite="None"` (for cross-origin Vercel → Render deployments), `SECURE_SSL_REDIRECT=True`, and HSTS (`31536000s`).
- **Rate Limiting**: `LoginRateThrottle(AnonRateThrottle)` enforces `5/min` (`DEFAULT_THROTTLE_RATES["login"]`) on `POST /api/auth/login/` ([views.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/accounts/views.py)).

### Multi-Organization Scoping (`OrganizationMiddleware`)
- Implemented in [middleware.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/organizations/middleware.py), executed right after Django's `AuthenticationMiddleware`.
- **Bypassed Paths**: Public marketing pixel/click/unsubscribe URLs (`/api/marketing/t/`), inbound WhatsApp webhooks (`/api/marketing/webhooks/`), and token-protected cron ticks (`/api/marketing/cron-tick/`) bypass org session resolution.
- **Resolution Rules**:
  - Reads `request.session.get("active_organization_id")` — **no `X-Organization-Id` or `X-Organization-Slug` headers are used**.
  - Superusers can switch across all organizations (`Organization`); regular staff access organizations linked via `OrganizationMembership` (if a non-portal user has zero membership rows, all organizations are auto-linked); portal client users are strictly pinned to `user.linked_client.organization`.
  - Switching active org via `POST /api/organizations/switch/` updates the session cookie, and [organization-context.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/lib/organization-context.tsx) triggers a full reload to `/dashboard` to clear org-scoped React state.
- **Per-Org Branding**: `Organization` stores `name`, `slug`, `logo`, `report_logo`, `primary_color`, `tagline`, quotation print assets (`quotation_background_image`, `quotation_signature_image`), and communication settings. [layout.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/app/layout.tsx) executes an inline pre-hydration script from `localStorage` (`crm_active_org_name`, `crm_active_org_logo`, `crm_active_org_color`) to apply theme colors immediately before paint.

---

## 3. RBAC & Client Portal Isolation

### Role-Based Permissions ([accounts/models.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/accounts/models.py), [permissions.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/accounts/permissions.py))
- **Modules (12 keys in [modules.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/modules.py))**:
  `clients`, `companies`, `catalog` ("Products"), `suppliers`, `orders` (alias `PROJECTS`), `quotations`, `costing`, `reports`, `users`, `settings`, `notifications`, `marketing`.
- **Granular Actions (8 flags per module in `RolePermission`)**:
  `can_view`, `can_add`, `can_edit`, `can_delete`, `can_submit`, `can_cancel`, `can_print`, `can_export` — plus `apply_user_permissions`, `only_if_creator`, and `permlevel`.
- **Automatic Enforcement (`ModulePermission`)**:
  - Attached to every `ModuleViewSet`. Maps `GET/HEAD/OPTIONS -> view`, `POST -> add`, `PUT/PATCH -> edit`, `DELETE -> delete`.
  - Custom actions that require different capabilities (e.g., `MarketingLeadGroupViewSet` `add-leads`/`remove-leads`/`set-leads`/`member-ids`, `QuotationViewSet.create-order`, `OrderViewSet.accept`/`reject`, campaign dispatch `submit`) check explicit action permissions.
  - Superusers bypass all module checks.

### Client Portal Access (`UserType.PORTAL_USER`)
- Identified via `User.is_portal_client` (`user_type == "portal_user"` or role name `"client"` / `"customer"`, never for superusers).
- If a portal user's role has no configured `can_view=True` rows, `get_effective_permissions_dict` applies `PORTAL_CLIENT_DEFAULT_MATRIX` (read/submit access to `quotations`, `orders`, `catalog`, `clients`, `companies`, `notifications`).
- **Row-Level Enforcement in `ModuleViewSet.get_queryset()`** ([viewsets.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/viewsets.py)):
  - Portal users only see records belonging to their `linked_client` (`client_id`, `client`, self `Client`, own `Company`, or read-only catalogs); sensitive internal modules (`costing`, `suppliers`, `reports`, `marketing`, `users`, `settings`) return `.none()` or HTTP `403`.
- **Field Masking**:
  - `OrderSerializer` forces `client=linked_client`, zeros out unit `rate`, `tax_percent`, and `paid_amount`, strips supplier fields, and marks portal-submitted orders as `approval_status="pending_approval"` (`REQ-YYYY-001`).
  - `QuotationSerializer` strips `supplier_rate`, `profit`, `margin_percent`, `total_profit`, `total_supplier_cost`, `supplier*`, `admin_remarks`, and internal cost breakdown rows from `detailed_costing_data`.

---

## 4. Core Infrastructure (`apps/core`)

- **Base Models ([core/models.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/models.py))**:
  - `AuditedModel` (`created_at`, `updated_at`, `created_by`, `updated_by`) automatically populated by `ModuleViewSet.perform_create` / `perform_update`.
  - `SoftDeleteModel` (`is_deleted`, `deleted_at`) managed by `SoftDeleteModuleViewSet` (excludes deleted rows unless `?include_deleted=1`; `DELETE` flips `is_deleted=True`).
- **Atomic Document Numbering ([numbering.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/numbering.py))**:
  - Uses `NumberSequence` locked with `select_for_update()` inside `transaction.atomic()`.
  - Produces sequential org-prefixed IDs: `PREFIX/001-YY` (e.g., `AG/001-26`) for approved `Order` and `Quotation` records, and `REQ-YYYY-001` for portal-submitted order requests.
- **Custom Fields & Dynamic Filtering ([filters.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/filters.py), [core/views.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/views.py))**:
  - `CustomFieldDefinition` lets each org define `text`, `number`, `select`, `date`, or `boolean` fields per module (`order_item`, `quotation_item`, `costing_item`, `product`, `client`, `company`, `supplier`, `project`), persisted inside model `extra_data` `JSONField`s.
  - `DynamicQueryFilterBackend` supports `custom__<key>[__<lookup>]`, `*_min`/`*_from` (`gte`), `*_max`/`*_to` (`lte`), `col__<field>`, comma-separated `__in`, and foreign-key name searches. `CRMOrderingFilter` adds semantic aliases (`date`, `client`, `supplier`, `profit`, `amount`) plus deterministic `-id`/`id` tiebreakers.
- **Multi-Currency & Forex Engine ([forex.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/forex.py))**:
  - `ExchangeRate` stores org-scoped conversion pairs `(source_currency, target_currency)` with `rate`, `market_rate`, and `is_manual_override`.
  - `get_exchange_rate()` checks direct DB rate → inverse DB rate (`1 / rate`) → live fetch from `https://open.er-api.com/v6/latest/{base}` → `FALLBACK_USD_RATES`. Endpoints: `POST /api/exchange-rates/sync/` and `POST /api/exchange-rates/override/`.
- **Pagination & Media Storage**:
  - `StandardPagination` ([pagination.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/pagination.py)): `page_size=20`, configurable up to `max_page_size=200` via `?page_size=`.
  - `DynamicCloudinaryStorage` ([storage.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/core/storage.py)): routes `.pdf/.xlsx/.csv/.doc*` to `raw`, video extensions to `video`, and images to `image` when `CLOUDINARY_CLOUD_NAME` is configured; otherwise writes to `MEDIA_ROOT` served on `/media/` and `/uploads/`. Also handles Next.js proxy rewrites in [next.config.ts](file:///d:/work/anantagraphics.com/ananta-crm/frontend/next.config.ts).
- **Quick Search & Audit Ledger**: `GET /api/quick-search/?q=...` searches across core entities; `ActivityLog` logs every create/update/delete action cleanly for `GET /api/activity-log/`.

---

## 5. ERP & Operational Modules Technical Workings

### A. Master Data (`clients`, `catalog`, `suppliers`)
- **Companies (`Company`)**: Stores tax/registration IDs (auto-mirroring `gstin` ↔ `vat_id` on save when one is blank), `country` (`Country`), contact info, social links, logo, and `extra_data`.
- **Clients & Client Groups (`Client`, `ClientGroup`)**: `Client` tracks tier (`A`/`B`/`C`), optional `Company` link, and `effective_country` (client country or company fallback) for default quotation/order currency resolution. `ClientGroup` groups CRM clients for bulk communications.
  - `GET /api/clients/{id}/timeline/` merges client `ActivityLog`, order/quotation logs, and `CommunicationLog` entries chronologically.
  - `POST /api/clients/{id}/send-notification/` sends branded emails (`send_organization_email`) or logs manual WhatsApp outreach (`CommunicationLog`).
- **Catalog (`Product`)**: Single org-scoped `Product` catalog (`product_name`, `description`, `extra_data`).
- **Suppliers (`Supplier`, `SupplierContact`, `SupplierProduct`, `SupplierFile`)**:
  - Enforces case/org uniqueness on active supplier names (`unique_active_supplier_name_per_org`).
  - `_sync_supplier_products` links `product_ids` and parses comma/newline-separated items in `product_details` to auto-resolve or create `Product` rows.
  - `SupplierFile` validates `.pdf`, `.jpg`, `.jpeg`, `.png`, `.xls`, `.xlsx` uploads and provides `POST /api/supplier-files/bulk_upload/`. `SupplierContact` overrides `_log_object_id` so contact edits appear directly inside the parent Supplier's Activity Log.

### B. Unified Projects & Multi-Image Workflow (`orders`, `projects`)
> Orders and Projects share a unified workflow on `/orders` (labeled **Projects** in [Sidebar.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/components/Sidebar.tsx)), while [projects/models.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/projects/models.py) retains `Project` records for summary rollups (`orders_count`, `quotations_count`, `costings_count`, `total_order_value`).

- **Order / Project Model (`Order`, `OrderItem`, `OrderImage`)**:
  - Status tracks `delivery_status` (`pending` → `in_process` → `ready` → `delivered`), `payment_status` (`pending`, `advance`, `partial`, `paid`), and `approval_status` (`approved`, `pending_approval`, `rejected`).
  - `Order.recalc_totals()` sums `qty * rate` across `OrderItem` rows, computes `tax_amount` and `grand_total`, auto-fills `paid_amount = grand_total` when marked `paid` with zero paid amount, and calculates `due_amount`.
  - Stamps `currency_code`, `base_currency_code`, and `exchange_rate` at creation/update via `forex.py`.
- **Multi-Image Gallery & Lightbox**:
  - `OrderImage` ([orders/models.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/orders/models.py)) stores multiple project images (`upload_to="orders/images/"`) managed via `/api/order-images/` (`OrderImageViewSet`).
  - Frontend uses [ProjectImageUploader.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/components/orders/ProjectImageUploader.tsx) inside [OrderForm.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/app/(app)/orders/OrderForm.tsx) (supporting multi-file drag-and-drop & live add/delete) and [ImageLightboxModal.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/components/ui/ImageLightboxModal.tsx) (keyboard navigation, zoom controls, thumbnail carousel).
- **Client Order Request Approval Queue (`/order-requests`)**:
  - Portal submissions get `submitted_by_client=True`, `approval_status="pending_approval"`, `REQ-YYYY-001` numbering, staff `Notification`, and `client_order_received` automation trigger. Default `/api/orders/` list hides pending requests unless `?scope=requests` is passed.
  - `POST /api/orders/{id}/accept/` promotes `REQ-...` to an official `PREFIX/001-YY` project number, optionally sets rates/suppliers/tax, recalculates totals, notifies the client (`ORDER_APPROVED`), and marks staff request notifications resolved. `POST /api/orders/{id}/reject/` stores `rejection_reason` and notifies the client.
- **Signals, Cloning & Print**:
  - [orders/signals.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/orders/signals.py) detects payment, delivery status, and price updates on approved orders, generates client/staff `Notification` records, and enqueues `order_ready` / `order_delivered` automation rules.
  - `POST /api/orders/{id}/copy/` clones an order (`copied_from`), items, suppliers, and `OrderImage` gallery.
  - Print view runs client-side at `/orders/[id]/print` via `window.print()`.

### C. Quotations Engine (`quotations`)
- **Models**: `Quotation`, `QuotationItem` (supports base64 or uploaded item images via `Base64OrURLImageField`), `QuotationAttachment`.
- **Formats & Columns**: Supports `standard`, `costing`, and `detailed` layouts (`detailed_costing_data`), custom column labels (`col_qty_label`, `col_rate_label`, `col_labels`), and dynamic `columns_config` mapped to `QuotationItem.extra_data`.
- **Workflow Actions (`/api/quotations/{id}/...`)**:
  - `/accept/`: marks `status="accepted"`, sets `accepted_at`, notifies staff, triggers `quote_accepted` automation.
  - `/reject/` & `/request-revision/`: records `client_feedback`, notifies staff.
  - `/create-order/`: verifies `ORDERS.add` permission, creates a new `Order` + `OrderItem`s (auto-resolving/creating `Product` if needed), copies M2M `suppliers`, sets quotation `accepted`, logs cross-module `ActivityLog`, and optionally sends `notify_on_quote_accepted` admin alert.
  - `/copy/`, `/timeline/`, `/send-notification/`, `/upload-attachment/`, `/attachments/{attachment_id}/`, `/parse-import/`.
- **PDF Annexure Print Rendering**: `GET /api/quotations/{id}/pdf-pages/` uses `pypdfium2` to rasterize uploaded `QuotationAttachment` PDFs marked `include_in_pdf=True` into base64 JPEG pages rendered seamlessly in [quotations/[id]/print/page.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/app/(print)/quotations/[id]/print/page.tsx).

### D. Costing Module (`costing`)
- **Models**: `Costing`, `CostingItem`, `CostingFile` (`catalogue`, `rate_list`). Supports inline find-or-create for `supplier_name`, `product_name`, and `client_name`.
- **Margin Math**:
  - Item profit = `(client_rate - supplier_rate) * quantity`
  - Document `supplier_cost = Σ(supplier_rate * quantity)`, `client_revenue = Σ(client_rate * quantity)`, `profit = client_revenue - supplier_cost`, `profit_percent = (profit / supplier_cost) * 100` (markup on supplier cost).
  - Replicated in SQL queryset annotations inside `CostingViewSet` for fast server sorting/totals. Supports cloning via `POST /api/costings/{id}/copy/`.

### E. Multi-Currency Reports (`reports`)
- Accessible via `/api/reports/{summary,analytics,export,sales-by-product,top-clients}/` gated by `reports.view`.
- Restricts to approved orders (`Order.APPROVAL_APPROVED`) within `date_from`/`date_to` and converts multi-currency values dynamically in SQL (`Case/When` over `TRACKED_CURRENCIES`) into the organization's `default_currency_code`.
- `analytics` calculates period-over-period revenue/order growth, daily trend, payment/delivery breakdowns, `Quotation` status funnel, `Costing` profit overview, top products, and top clients.
- `export` streams UTF-8 BOM CSV (`sales_report_<CURR>_<TS>.csv`) with executive KPIs, itemized order register, and top product/client tables.

### F. Real-Time Notifications & Dual-Channel Chat (`notifications`)
- **Notifications**: `Notification` covers 17 lifecycle event types targeted at `staff`, `client`, or `all`. Per-user state is tracked cleanly via `NotificationRead` (`read_at`, `is_dismissed`).
- **Inbox Chat**: `InboxMessage` supports two isolated channels (`client` scoped per client & staff, and `team` internal staff channel) with file attachments (`inbox/attachments/`), order/quotation tags, and per-user `InboxReadCursor` timestamps.
- `GET /api/notifications/` embeds `unread_notification_count`, `unread_chat_count`, and `total_unread_count`. Sidebar polls/listens to `ananta:unread-count` custom browser events cleanly.

---

## 6. Email Marketing, Deliverability & CRM Automation Engine (`apps/marketing`)

### A. Templates, Workspace Bootstrap & Leads Book
- **`MarketingWorkspaceView` (`GET /api/marketing/workspace/`)**: Single bootstrap call returning org info, SMTP readiness summary, active `EmailTemplate` list, CRM clients & `ClientGroup` list, saved `MarketingLeadGroup` list (`leads_count`), `MarketingLead` list buckets, suppressed count, blocked domain count, and module permissions.
- **Email Templates (`EmailTemplate`)**: Stored in DB (`html_content`) and synced collision-safely to disk under `crm_email_sender/email_templates/<org_slug>/`. Supports `set-default` and `.html` file downloads.
- **Excel/CSV Leads Book (`MarketingLead`)** ([LeadsBookTab.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/components/marketing/LeadsBookTab.tsx)):
  - 2-step `openpyxl` importer (`preview-excel` → column mapping → `import-excel`) with sample template generation (`sample-excel`) and filtered `.xlsx` export (`export-excel`).
  - Tracks `emails_sent_count`, `last_send_status`, `last_send_error`, `last_campaign`, `total_opens`, `total_clicks`, and `engagement_score` (`cold`, `warm`, `hot`).
  - **1-Click Lead Activity Timeline** (`GET /api/marketing/leads/{id}/activity/`): Paginated campaign delivery history & tracking events per lead.
- **Persistent Saved Lead Groups (`MarketingLeadGroup`)**:
  - Reusable M2M segments (`add-leads` by IDs or Lead Book filters, `remove-leads`, `set-leads`, `member-ids`).
  - Both `MARKETING.add` and `MARKETING.edit` roles can assign/manage group members (`MarketingLeadGroupViewSet.check_permissions` relaxes DRF's HTTP `POST -> add` mapping for membership actions).
  - Includes per-row **Add to Group** button and a searchable, server-paginated lead picker inside the Create/Edit Group modal.

### B. Campaign Dispatch, Deliverability & RFC Compliance ([services.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/marketing/services.py), [deliverability.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/marketing/deliverability.py))
- **Pre-Send Filtering**: Excludes addresses in `MarketingSuppression` (`unsubscribed`, `bounced`, `manual`), `MarketingDomainBlock` (`policy_not_allowed`, `spam_risk`, `internal_domain`, `manual`), and system/role addresses (`noreply@`, `no-reply@`, `donotreply@`, `mailer-daemon@`, `postmaster@`, `bounce@`) both on campaign creation and at worker send time (`skipped_count`).
- **RFC 5322 & RFC 8058 Email Construction (`build_rfc_message`)**:
  - Generates clean `MIMEMultipart("mixed")` / `"alternative"` (plain text + HTML) with **no `X-Mailer` header**, unique domain-matched `Message-ID` persisted to `CampaignRecipient.outbound_message_id`, optional attachments, and `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers.
  - Falls back to authenticating user (`smtp_user`) automatically if SMTP server rejects `From` alias with `550`/`554`/`535`/`SendAsDenied`.
- **SMTP Error Classification & Auto-Suppression (`classify_smtp_error`)**:
  - Classifies SMTP/DSN failures into:
    - `not_allowed_policy` (`5.7.1`, policy/prohibited/SendAsDenied/relay denied) → `policy_blocked_count`
    - `spam_rejected` (spam/blocklist/DMARC/`5.7.25`/`5.7.26`) → `spam_rejected_count`
    - `bounced_hard` (user unknown/5.1.1/no such user) → `bounced_count` + **auto-adds to `MarketingSuppression`**
    - `bounced_soft` (mailbox full/greylisted/4xx temp errors) → `bounced_count`
- **DNS Auth Checker (`POST /api/marketing/campaigns/check-dns/`)**: Queries Google Public DNS DoH (`https://dns.google/resolve`) for sending domain `SPF`, common `DKIM` selectors (`default`, `google`, `selector1`, `selector2`, `k1`, `mail`, `dkim`), and `_dmarc` TXT records.
- **Optional IMAP Bounce & Auto-Reply Collector**:
  - Organizations can configure optional IMAP credentials in Settings (`imap_host`, `imap_port`, `imap_user`, `imap_password`, `imap_use_ssl`, `imap_last_uid`), test connectivity (`/test-imap/`), and scan incremental UIDs via `/sync-signals/` or `manage.py run_marketing_automations --sync-imap`.
  - Matches `In-Reply-To`/`References` against `outbound_message_id` or `X-Failed-Recipients` / `Final-Recipient` to log delayed NDR rejections (`Mailer-Daemon`/`multipart/report`) and machine Out-of-Office auto-replies (`Auto-Submitted`/`X-Auto-Response-Suppress`).
  - *Note*: Regular human email replies are not auto-notified as CRM alerts (skipped in `deliverability.py`), as the reply-recommendation inbox remains on hold.

### C. Zero-Auth Engagement Tracking, Bot Filtering, Re-Runs & Full-Width Analytics
- **Tracking Endpoints ([tracking_views.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/marketing/tracking_views.py))**:
  - `GET /api/marketing/t/o/<token>.gif`: 1×1 transparent GIF open pixel (`cache-control: no-store`), increments unique/total opens, moves cold leads to `warm` (and `hot` on ≥3 opens).
  - `GET /api/marketing/t/c/<link_token>/?r=<recipient_token>`: Validates `http(s)://` target URL, detects security-scanner clicks via UA patterns (`safelinks`, `defender`, `proofpoint`, `barracuda`, `mimecast`, `curl/`, `headlesschrome`, etc.) OR clicks `< 3.0s` after `sent_at` (`is_bot_suspected=True`, counted separately in `bot_filtered_clicks_count`), logs real clicks (`EmailTrackingEvent`), promotes lead to `hot`, and redirects via `302`.
  - `GET/POST /api/marketing/t/u/<token>/`: One-click unsubscribe page/endpoint writing `unsubscribed_at` and upserting `MarketingSuppression`.
- **Campaign Re-Run, Cloning & Scheduling**:
  - `POST /api/marketing/campaigns/{id}/rerun/`: Clones eligible non-suppressed/non-blocked recipients by segment (`all`, `unopened`, `opened_no_click`, `clicked`, `failed`) into a child wave linked via `parent_campaign` and `rerun_segment`, using `html_snapshot` or a new template, supporting immediate launch or future `scheduled_for`.
  - `GET /api/marketing/campaigns/{id}/clone-payload/` loads any historical campaign back into the composer.
  - `POST /api/marketing/campaigns/{id}/save-segment-group/` turns any campaign cohort (`clicked`, `unopened`, etc.) into a saved `MarketingLeadGroup`.
  - `dispatch_due_scheduled_campaigns()` launches `scheduled` campaigns when `scheduled_for <= now` via `cron-tick` or `run_marketing_automations`.
  - Direct 1-to-1 sends (`campaign_type="direct"`) are isolated from the default Bulk view (`?exclude_direct=1`).
- **Full-Width Campaign Analytics Panel ([CampaignAnalyticsModal.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/components/marketing/CampaignAnalyticsModal.tsx), [campaign_analytics.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/marketing/campaign_analytics.py))**:
  - Opens as a full-width inline panel (replacing the tab view with a **Back to Dashboard / Campaigns** header) with 4 tabs:
    1. **Overview & Domain Health**: 6 delivery/rejection KPI tiles, cohort funnel with 1-click `Follow-Up →` triggers, horizontally scrollable hourly/daily Engagement Velocity chart, Receiving Domain Deliverability table (highlighting `0% Opens Risk` spam alerts after 12h+), Top Engaged Recipients, and Recent Events stream.
    2. **Tracked Links**: Clickable link leaderboard with server-paginated per-link human clicker drilldown (`?link_id=`).
    3. **Recipients**: 10 engagement/delivery outcome segment chips, search, paginated recipient ledger, segment CSV export (`/export-csv/?segment=...`), **Save Segment as Lead Group**, and **Re-Run Segment**.
    4. **Sent Email Preview**: Desktop/Mobile sandboxed `<iframe>` preview of the campaign's immutable `html_snapshot`.

### D. CRM Automations & WhatsApp Dispatch ([automations.py](file:///d:/work/anantagraphics.com/ananta-crm/backend/apps/marketing/automations.py))
- **10 Trigger Types**:
  - *Instant Event Triggers* (`ThreadPoolExecutor` via `transaction.on_commit`): `order_ready`, `order_delivered`, `client_order_received`, `quote_accepted`, `marketing_high_intent` (1st click or 3rd open).
  - *Scheduled Cron Triggers* (guarded by PostgreSQL advisory lock `982451`): `pending_payment`, `deliverable_overdue`, `quotation_followup`, `inbox_auto_reply`.
  - *Webhook Trigger*: `whatsapp_inbound_keyword`.
- **Cooldown & Idempotency**: `AutomationExecutionLog` tracks `attempt_number` and `next_eligible_at`, enforcing `max_attempts`, `repeat_interval_days` cooldowns, and org business hours (`09:30`–`19:30` default).
- **Multi-Channel Execution**: Supports Branded Email, Portal `InboxMessage`, Internal Staff `Notification`, and 3-mode WhatsApp delivery (`meta_cloud` Graph API `v20.0`, `custom_webhook`, or `queued_manual` `https://wa.me/...` 1-click queue in [AutomationsTab.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/components/marketing/AutomationsTab.tsx)).
- **Cron & Management Command**: External schedulers hit `GET/POST /api/marketing/cron-tick/?token=<MARKETING_CRON_SECRET>` (or run `python manage.py run_marketing_automations [--sync-imap]`).

---

## 7. Frontend Architecture & Route Map ([frontend/src/](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src))

- **Root Providers ([layout.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/app/layout.tsx))**: `ToastProvider` → `AuthProvider` (`GET /api/auth/me/`, `can(module, action)`) → `OrganizationProvider` (`GET /api/organizations/mine/`, `switchOrganization()`).
- **App Shell ([(app)/layout.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/app/(app)/layout.tsx))**: Authenticated wrapper (`SidebarProvider`, `Sidebar`, `Topbar`, `NavigationTracker`). Uses unified pagination ([Pagination.tsx](file:///d:/work/anantagraphics.com/ananta-crm/frontend/src/components/ui/Pagination.tsx)) backed by DRF `StandardPagination` across all tables/pickers.
- **Route Inventory**:
  - **Public / Redirect**: `/` (redirects to `/dashboard`), `/login`
  - **Authenticated Staff & Portal Views (`(app)`)**:
    - `/dashboard` (Role-aware staff KPIs vs Client Portal overview)
    - `/clients`, `/clients/[id]` (Clients, Client Groups, Activity Timeline, Quick Notify)
    - `/companies`, `/companies/[id]`, `/products`, `/suppliers`, `/suppliers/[id]`
    - `/projects`, `/projects/[id]`, `/orders` (Unified Projects list), `/orders/new`, `/orders/[id]`, `/order-requests` (Portal submission approval queue)
    - `/quotations`, `/quotations/new`, `/quotations/[id]`
    - `/costing`, `/costing/new`, `/costing/[id]`
    - `/marketing` (7 tabs: Dashboard, Send Campaign, Leads Book, Templates, Campaigns, Auto-Replies, Opt-Out List + full-width Campaign Analytics Panel)
    - `/reports`, `/notifications` (Alert center + Client/Team Inbox chat)
    - `/users`, `/roles`, `/settings` (Org info, Quotation defaults, Custom Fields, SMTP + optional IMAP Sync, WhatsApp API config, Exchange Rates)
  - **Clean Print Layouts (`(print)`, outside `(app)` chrome)**: `/orders/[id]/print`, `/projects/[id]/print`, `/quotations/[id]/print`.
