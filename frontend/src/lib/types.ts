export type CustomFieldModule =
  | "order_item"
  | "quotation_item"
  | "costing_item"
  | "product"
  | "client"
  | "company"
  | "supplier"
  | "project";

export type CustomFieldType = "text" | "number" | "select" | "date" | "boolean";

export interface CustomFieldDefinition {
  id: number;
  module: CustomFieldModule;
  field_key: string;
  label: string;
  field_type: CustomFieldType;
  options: string[];
  default_value: string;
  is_required: boolean;
  show_in_table: boolean;
  show_in_print: boolean;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface OrderItemDetail {
  id?: number;
  product: number | "";
  product_name?: string;
  description: string;
  qty: string;
  rate: string;
  amount?: string;
  extra_data: Record<string, string>;
  sort_order?: number;
}

export interface OrderImage {
  id: number;
  order: number;
  image: string;
  caption?: string;
  uploaded_at: string;
}

export type OrderApprovalStatus = "approved" | "pending_approval" | "rejected";

export interface OrderDetail {
  id: number;
  order_no: string;
  date: string;
  client: number;
  client_name: string;
  company_name?: string | null;
  project?: number | null;
  project_name?: string | null;
  project_title?: string;
  product_names?: string;
  total_qty?: number | string;
  rates_preview?: string;
  supplier: number | null;
  supplier_name: string | null;
  suppliers?: number[];
  supplier_names?: string[];
  delivery_time?: string;
  description: string;
  columns_config: QuotationColumn[];
  tax_percent: string;
  subtotal: string;
  tax_amount: string;
  grand_total: string;
  currency_code?: string;
  exchange_rate?: string;
  base_currency_code?: string;
  delivery_status: "pending" | "in_process" | "ready" | "delivered";
  payment_status: "pending" | "advance" | "partial" | "paid";
  paid_amount?: string;
  due_amount?: string;
  approval_status?: OrderApprovalStatus;
  submitted_by_client?: boolean;
  rejection_reason?: string;
  approved_by?: number | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  is_visible_to_staff: boolean;
  copied_from: number | null;
  created_by: number | null;
  created_by_name: string | null;
  items: OrderItemDetail[];
  images?: OrderImage[];
  created_at: string;
  updated_at: string;
}


export interface RolePermissionRow {
  id: number;
  module: string;
  can_view: boolean;
  can_add: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_submit?: boolean;
  can_cancel?: boolean;
  can_print?: boolean;
  can_export?: boolean;
  apply_user_permissions?: boolean;
  only_if_creator?: boolean;
  permlevel?: number;
}

export interface Role {
  id: number;
  name: string;
  description: string;
  is_system: boolean;
  user_count?: number;
  permissions: RolePermissionRow[];
}

export interface AppUser {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  user_type?: "system_user" | "portal_user";
  linked_client?: number | null;
  linked_client_name?: string | null;
  linked_client_company_name?: string | null;
  organization_id?: number | null;
  organization_name?: string | null;
  is_portal_client?: boolean;
  role: number | null;
  role_name: string | null;
  is_active: boolean;
  is_superuser: boolean;
  date_joined: string;
}

export interface NotificationEntry {
  id: number;
  audience?: "staff" | "client" | "all" | string;
  event_type: string;
  title: string;
  message: string;
  client?: number | null;
  client_id_resolved?: number | null;
  client_name?: string | null;
  order: number | null;
  order_no: string | null;
  quotation?: number | null;
  quotation_no?: string | null;
  order_approval_status?: string | null;
  requires_action?: boolean;
  created_at: string;
  is_read: boolean;
  is_dismissed: boolean;
}

export interface InboxThread {
  key: string;
  channel: "client" | "team";
  client_id: number | null;
  title: string;
  subtitle: string;
  preview: string;
  last_at: string | null;
  unread_count: number;
  pending_approvals: number;
}

export interface InboxMessage {
  id: number;
  channel: "client" | "team";
  client: number | null;
  client_name: string | null;
  sender: number | null;
  sender_name: string;
  sender_role: string;
  is_from_client: boolean;
  is_mine: boolean;
  order: number | null;
  order_no: string | null;
  quotation: number | null;
  quotation_no: string | null;
  body: string;
  attachment: string | null;
  attachment_url: string | null;
  attachment_name: string;
  created_at: string;
}

export interface InboxTimelineItem {
  uid: string;
  kind: "system" | "message";
  created_at: string;
  notification?: NotificationEntry;
  message?: InboxMessage;
}

export interface Organization {
  id: number;
  name: string;
  slug: string;
  logo: string | null;
  report_logo?: string | null;
  quotation_background_image?: string | null;
  primary_color: string;
  default_currency_code?: string;
  tagline?: string;
  whatsapp_number?: string;
  whatsapp_default_country_code?: string;
  whatsapp_order_template?: string;
  whatsapp_quote_template?: string;
  whatsapp_payment_template?: string;
  whatsapp_provider?: "manual_web" | "meta_cloud" | "custom_webhook";
  whatsapp_phone_number_id?: string;
  whatsapp_waba_id?: string;
  whatsapp_access_token?: string;
  whatsapp_webhook_verify_token?: string;
  whatsapp_custom_endpoint?: string;
  whatsapp_custom_api_key?: string;
  automation_enabled?: boolean;
  automation_business_hours_start?: string;
  automation_business_hours_end?: string;
}

export interface Country {
  code: string;
  name: string;
  currency_code: string;
  currency_symbol: string;
}

export interface ExchangeRate {
  id: number;
  source_currency: string;
  target_currency: string;
  rate: string;
  market_rate: string;
  is_manual_override: boolean;
  last_synced_at: string;
}

export interface AppSettings {
  app_name: string;
  app_logo: string | null;
  report_logo?: string | null;
  name?: string;
  logo?: string | null;
  primary_color?: string;
  tagline?: string;
  company_name: string;
  company_email: string;
  company_phone: string;
  company_address: string;
  default_currency_code: string;
  default_tax_percent: string;
  order_prefix?: string;
  quotation_prefix: string;
  quotation_intro: string;
  quotation_terms: string;
  quotation_signature_name: string;
  quotation_designation: string;
  quotation_contact_person: string;
  quotation_background_image: string | null;
  quotation_signature_image: string | null;
  smtp_host?: string;
  smtp_port?: number;
  smtp_user?: string;
  smtp_password?: string;
  smtp_use_tls?: boolean;
  smtp_use_ssl?: boolean;
  smtp_from_email?: string;
  smtp_from_name?: string;
  imap_host?: string;
  imap_port?: number;
  imap_user?: string;
  imap_password?: string;
  imap_use_ssl?: boolean;
  notify_admin_email?: string;
  notify_on_new_order?: boolean;
  notify_on_order_delivered?: boolean;
  notify_on_quote_accepted?: boolean;
  notify_on_payment_received?: boolean;
  whatsapp_number?: string;
  whatsapp_default_country_code?: string;
  whatsapp_order_template?: string;
  whatsapp_quote_template?: string;
  whatsapp_payment_template?: string;
  whatsapp_provider?: "manual_web" | "meta_cloud" | "custom_webhook";
  whatsapp_phone_number_id?: string;
  whatsapp_waba_id?: string;
  whatsapp_access_token?: string;
  whatsapp_webhook_verify_token?: string;
  whatsapp_custom_endpoint?: string;
  whatsapp_custom_api_key?: string;
  automation_enabled?: boolean;
  automation_business_hours_start?: string;
  automation_business_hours_end?: string;
}

export interface CommunicationLog {
  id: number;
  channel: "email" | "whatsapp";
  recipient: string;
  subject: string;
  message: string;
  status: "sent" | "failed" | "logged";
  error_message?: string;
  sent_by: number | null;
  sent_by_name: string | null;
  client: number | null;
  client_name: string | null;
  order: number | null;
  order_no: string | null;
  quotation: number | null;
  quotation_no: string | null;
  created_at: string;
}

export interface QuotationColumn {
  key: string;
  label: string;
}

export interface QuotationItemDetail {
  id?: number;
  product?: number | null;
  product_name?: string | null;
  description: string;
  qty: string;
  rate: string;
  supplier_rate?: string;
  profit?: string;
  margin_percent?: string;
  total_profit?: string;
  amount?: string;
  image?: string | null;
  extra_data: Record<string, string>;
  sort_order?: number;
}

export type QuotationStatus = "draft" | "sent" | "accepted" | "rejected" | "revision_requested";

export interface QuotationAttachment {
  id?: number;
  file?: string | null;
  file_name: string;
  file_size?: number | null;
  file_type?: string;
  include_in_pdf?: boolean;
  annexure_title?: string;
  uploaded_at?: string;
  file_url?: string | null;
}

export interface QuotationAnnexure {
  id: number;
  title: string;
  file_name: string;
  file_type: string;
  pages: string[];
}

export interface DetailedCostingCustomColumn {
  key: string;
  label: string;
}

export interface DetailedCostingComparisonColumn {
  id: string;
  qty: string;
  label?: string;
  total_cost?: string;
  cost_per_unit?: string;
  margin_percent?: string;
  margin_amount?: string;
  client_rate?: string;
  client_subtotal?: string;
}

export interface DetailedCostingRowComparisonItem {
  qty: string;
  rate: string;
  total?: string;
  is_custom?: boolean;
}

export interface DetailedCostingRow {
  id: string;
  item_name: string;
  qty: string;
  rate: string;
  total?: string;
  custom_fields?: Record<string, string>;
  comparisons?: Record<string, DetailedCostingRowComparisonItem>;
}

export interface DetailedCostingQuantityTier {
  id: string;
  qty: string;
  total_amount: string;
  unit_rate: string;
  margin_percent?: string;
  include_in_whatsapp: boolean;
  notes?: string;
}

export interface DetailedCostingBulkQuote {
  id: string;
  label?: string;
  target_qty: string;
  margin_percent: string;
  col_item_label?: string;
  col_qty_label?: string;
  col_rate_label?: string;
  col_total_label?: string;
  custom_columns?: DetailedCostingCustomColumn[];
  rows: DetailedCostingRow[];
  total_cost: string;
  cost_per_unit: string;
  client_rate: string;
  client_subtotal: string;
  notes?: string;
}

export interface DetailedCostingData {
  job_title?: string;
  total_qty: string;
  qty_mode?: "sum" | "custom";
  col_item_label?: string;
  col_qty_label?: string;
  col_rate_label?: string;
  col_total_label?: string;
  custom_columns?: DetailedCostingCustomColumn[];
  comparison_columns?: DetailedCostingComparisonColumn[];
  selected_comparison_id?: string | null;
  rows: DetailedCostingRow[];
  total_cost?: string;
  cost_per_unit?: string;
  margin_percent?: string;
  client_rate?: string;
  client_subtotal?: string;
  costing_notes?: string;
  quantity_tiers?: DetailedCostingQuantityTier[];
  bulk_quotes?: DetailedCostingBulkQuote[];
  custom_process_templates?: string[];
}

export interface QuotationDetail {
  id: number;
  quotation_no: string;
  quotation_date: string;
  client: number | null;
  client_name: string | null;
  company_name?: string | null;
  client_address?: string | null;
  project: number | null;
  project_name: string | null;
  supplier?: number | null;
  supplier_name?: string | null;
  suppliers?: number[];
  supplier_names?: string[];
  to_name: string;
  to_address: string;
  subject: string;
  intro_text: string;
  notes: string;
  footer_content: string;
  whatsapp_message?: string;
  admin_remarks?: string;
  attachments?: QuotationAttachment[];
  col_qty_label: string;
  col_rate_label: string;
  col_labels?: Record<string, any>;
  columns_config: QuotationColumn[];
  detailed_costing_data?: DetailedCostingData;
  quote_format?: "standard" | "costing" | "detailed";
  currency_code: string;
  exchange_rate?: string | number;
  base_currency_code?: string;
  status: QuotationStatus;
  accepted_at?: string | null;
  client_feedback?: string;
  subtotal: string;
  total_supplier_cost?: string;
  total_profit?: string;
  items: QuotationItemDetail[];
  is_deleted: boolean;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface QuotationSummary {
  id: number;
  quotation_no: string;
  quotation_date: string;
  quote_format?: "standard" | "costing" | "detailed";
  client: number | null;
  client_name: string | null;
  company_name?: string | null;
  client_address?: string | null;
  project: number | null;
  project_name?: string | null;
  supplier?: number | null;
  supplier_name?: string | null;
  suppliers?: number[];
  supplier_names?: string[];
  to_name?: string | null;
  to_address?: string | null;
  subject: string;
  intro_text?: string;
  notes?: string;
  footer_content?: string;
  status: QuotationStatus;
  accepted_at?: string | null;
  client_feedback?: string;
  currency_code: string;
  exchange_rate?: string | number;
  base_currency_code?: string;
  subtotal: string;
  total_supplier_cost?: string;
  total_profit?: string;
  col_qty_label?: string;
  col_rate_label?: string;
  col_labels?: Record<string, any>;
  columns_config?: QuotationColumn[];
  detailed_costing_data?: DetailedCostingData;
  items?: QuotationItemDetail[];
  attachments?: QuotationAttachment[];
  created_at?: string;
  updated_at?: string;
}

export interface CostingItemDetail {
  id?: number;
  product?: number | null;
  product_name?: string | null;
  description?: string;
  supplier_rate: string;
  quantity: string;
  client_rate?: string;
  profit?: string;
  extra_data: Record<string, string>;
  sort_order?: number;
}

export interface CostingFile {
  id?: number;
  file?: string | null;
  file_name?: string | null;
  file_size?: number | null;
  category?: "catalogue" | "rate_list" | string;
  uploaded_at?: string;
  file_url?: string | null;
}

export interface CostingDetail {
  id: number;
  costing_date: string;
  project: number | null;
  project_name: string | null;
  supplier: number | null;
  supplier_display: string | null;
  suppliers?: number[];
  supplier_names?: string[];
  product: number | null;
  product_display: string | null;
  product_names?: string | null;
  client: number | null;
  client_display: string | null;
  company_name?: string | null;
  file?: string | null;
  file_name?: string | null;
  files?: CostingFile[];
  description: string;
  columns_config: QuotationColumn[];
  items: CostingItemDetail[];
  supplier_cost: string;
  client_revenue: string;
  profit: string;
  profit_percent: string;
  is_deleted: boolean;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface OrderSummary {
  id: number;
  order_no: string;
  date: string;
  client: number;
  client_name: string;
  company_name?: string | null;
  project?: number | null;
  project_name?: string | null;
  project_title?: string;
  product_names?: string;
  total_qty?: number | string;
  rates_preview?: string;
  supplier: number | null;
  supplier_name: string | null;
  suppliers?: number[];
  supplier_names?: string[];
  delivery_time?: string;
  description?: string;
  items?: OrderItemDetail[];
  subtotal?: string;
  tax_percent?: string;
  tax_amount?: string;
  grand_total: string;
  currency_code?: string;
  exchange_rate?: string | number;
  base_currency_code?: string;
  delivery_status: "pending" | "in_process" | "ready" | "delivered";
  payment_status: "pending" | "advance" | "partial" | "paid";
  paid_amount?: string;
  due_amount?: string;
  approval_status?: OrderApprovalStatus;
  submitted_by_client?: boolean;
  rejection_reason?: string;
  approved_by_name?: string | null;
  approved_at?: string | null;
  images?: OrderImage[];
  created_at?: string;
  updated_at?: string;
}

export interface ProjectSummary {
  id: number;
  name: string;
  client: number;
  client_name: string;
  company_name?: string | null;
  description: string;
  status: "active" | "on_hold" | "completed" | "cancelled";
  extra_data?: Record<string, any>;
  orders_count: number;
  quotations_count: number;
  costings_count: number;
  total_order_value: string | number;
}

export interface ReportSummary {
  total_orders: number;
  total_revenue: number;
  paid_revenue: number;
  pending_revenue: number;
  avg_order_value?: number;
}

export interface TimeSeriesPoint {
  date: string;
  label: string;
  revenue: number;
  paid: number;
  orders_count: number;
}

export interface StatusBreakdownItem {
  status: string;
  label: string;
  count: number;
  amount: number;
  color: string;
}

export interface QuotationFunnel {
  total_quotations: number;
  draft: number;
  sent: number;
  accepted: number;
  rejected: number;
  conversion_rate: number;
}

export interface CostingOverview {
  total_costings: number;
  total_supplier_cost: number | string;
  total_client_revenue: number | string;
  total_profit: number | string;
  avg_margin_percent: number;
}

export interface TopProductMetric {
  id?: number | null;
  name: string;
  qty: number;
  orders_count?: number;
  revenue: number;
  avg_price?: number;
  share_pct: number;
}

export interface TopClientMetric {
  id?: number | null;
  name: string;
  company_name?: string;
  email?: string;
  phone?: string;
  revenue: number;
  paid_revenue?: number;
  pending_revenue?: number;
  order_count: number;
  avg_order_value?: number;
  share_pct: number;
}

export interface AnalyticsKPIs {
  total_revenue: number;
  paid_revenue: number;
  pending_revenue: number;
  total_orders: number;
  avg_order_value: number;
  active_clients: number;
  revenue_growth: number;
  orders_growth: number;
  prev_revenue: number;
  prev_orders: number;
}

export interface AnalyticsReport {
  date_from: string;
  date_to: string;
  base_currency_code?: string;
  kpis: AnalyticsKPIs;
  trend: TimeSeriesPoint[];
  payment_breakdown: StatusBreakdownItem[];
  delivery_breakdown: StatusBreakdownItem[];
  quotation_funnel: QuotationFunnel;
  costing_overview: CostingOverview;
  top_products: TopProductMetric[];
  top_clients: TopClientMetric[];
}

export interface Product {
  id: number;
  product_name: string;
  description: string;
  extra_data?: Record<string, any>;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface Country {
  code: string;
  name: string;
  currency_code: string;
  currency_symbol: string;
}

export interface Company {
  id: number;
  company_name: string;
  contact_name: string;
  gstin: string;
  msin_number: string;
  vat_id: string;
  reg_no: string;
  contact_email: string;
  contact_phone: string;
  company_phone: string;
  country: string | null;
  country_name: string | null;
  state: string;
  city: string;
  zip_code: string;
  address: string;
  facebook: string;
  twitter: string;
  linkedin: string;
  remarks: string;
  logo: string | null;
  extra_data?: Record<string, any>;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export type ClientType = "A" | "B" | "C";

export interface ClientGroup {
  id: number;
  name: string;
  description: string;
  color?: string;
  clients: number[];
  clients_count?: number;
  created_at: string;
  updated_at: string;
}

export interface Client {
  id: number;
  organization?: number | null;
  organization_name?: string | null;
  client_name: string;
  client_type: ClientType;
  company: number | null;
  company_name: string | null;
  phone: string;
  email: string;
  address: string;
  country: string | null;
  country_name: string | null;
  currency_code: string | null;
  group_ids?: number[];
  extra_data?: Record<string, any>;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface SupplierContact {
  id: number;
  supplier: number;
  contact_name: string;
  contact_number: string;
  designation: string;
}

export interface SupplierProduct {
  id: number;
  supplier: number;
  product: number;
  product_name: string;
  product_description?: string;
  product_extra_data?: Record<string, any>;
}

export interface SupplierFile {
  id: number;
  supplier: number;
  file_type: "quotation" | "rate_card" | "brochure";
  file: string;
  file_size: number;
  mime_type: string;
  uploaded_by: number | null;
  uploaded_by_name: string | null;
  uploaded_at: string;
}

export interface ActivityLogEntry {
  id: number;
  user: number | null;
  user_name: string | null;
  user_full_name?: string | null;
  module: string;
  object_id: string;
  action: string;
  details: string;
  created_at: string;
}

export interface TimelineEvent {
  id: string;
  event_type: "created" | "delivery_changed" | "payment_updated" | "amount_updated" | "updated" | "comm_email" | "comm_whatsapp" | string;
  title: string;
  description: string;
  user_name: string;
  created_at: string;
  source: "activity" | "communication";
}

export type SupplierRating = "A" | "B" | "C";

export interface Supplier {
  id: number;
  supplier_name: string;
  rating?: SupplierRating;
  company?: number | null;
  company_name?: string;
  owner_name_contact?: string;
  contact: string;
  source: string;
  product_details?: string;
  address: string;
  email: string;
  website: string;
  remark: string;
  extra_data?: Record<string, any>;
  is_deleted: boolean;
  contacts: SupplierContact[];
  supplier_products: SupplierProduct[];
  files: SupplierFile[];
  created_at: string;
  updated_at: string;
}

export interface MarketingTemplate {
  id: number;
  name: string;
  slug: string;
  default_subject: string;
  file_name: string;
  disk_relative_path: string;
  html_content?: string;
  is_default: boolean;
  is_active: boolean;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface MarketingCampaign {
  id: number;
  campaign_type?: "bulk" | "rerun" | "followup" | "direct";
  parent_campaign?: number | null;
  parent_campaign_name?: string;
  rerun_segment?: string;
  template: number | null;
  template_name: string;
  name: string;
  subject: string;
  reply_to: string;
  cc_emails: string;
  bcc_emails: string;
  disable_cc: boolean;
  delay_seconds: string;
  status: "draft" | "scheduled" | "sending" | "paused" | "completed" | "failed" | "cancelled";
  scheduled_for?: string | null;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  skipped_count?: number;
  pending_count: number;
  policy_blocked_count?: number;
  spam_rejected_count?: number;
  bounced_count?: number;
  auto_replied_count?: number;
  followups_count?: number;
  track_opens?: boolean;
  track_clicks?: boolean;
  include_unsubscribe?: boolean;
  unique_opens_count?: number;
  total_opens_count?: number;
  unique_clicks_count?: number;
  total_clicks_count?: number;
  bot_filtered_clicks_count?: number;
  unsubscribed_count?: number;
  open_rate?: number;
  click_rate?: number;
  ctor?: number;
  delivery_rate?: number;
  attachment_name: string;
  last_error: string;
  created_by_name?: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface CampaignRecipientItem {
  id: number;
  email: string;
  name: string;
  company_name: string;
  client: number | null;
  client_name?: string;
  lead?: number | null;
  source?: "lead_group" | "lead_book" | "crm_client" | "manual" | "csv" | string;
  status: "pending" | "sent" | "failed" | "skipped";
  delivery_outcome?: string;
  smtp_code?: string;
  error_message: string;
  sent_at: string | null;
  auto_reply_subject?: string;
  auto_reply_snippet?: string;
  auto_reply_at?: string | null;
  opened_count?: number;
  first_opened_at?: string | null;
  last_opened_at?: string | null;
  clicked_count?: number;
  first_clicked_at?: string | null;
  last_clicked_at?: string | null;
  unsubscribed_at?: string | null;
}

export interface MarketingSuppressionItem {
  id: number;
  email: string;
  reason: "unsubscribed" | "bounced" | "manual";
  notes: string;
  created_at: string;
}

export interface MarketingWorkspace {
  organization: {
    id: number;
    name: string;
    slug: string;
    primary_color: string;
    contact_email: string;
  };
  smtp: {
    configured: boolean;
    smtp_host?: string;
    smtp_port?: number;
    smtp_user?: string;
    from_email?: string;
    from_name?: string;
    reply_to?: string;
  };
  has_templates: boolean;
  templates: MarketingTemplate[];
  clients: {
    id: number;
    client_name: string;
    email: string;
    client_type: string;
    company_name: string;
  }[];
  client_groups: {
    id: number;
    name: string;
    color: string;
    client_ids: number[];
  }[];
  lead_groups?: {
    id: number;
    name: string;
    color: string;
    leads_count: number;
  }[];
  suppressed_count: number;
  blocked_domains_count?: number;
  leads_count?: number;
  lead_lists?: { list_name: string; count: number }[];
  permissions: Record<string, boolean>;
}

export interface MarketingLeadGroupItem {
  id: number;
  name: string;
  description: string;
  color: string;
  leads_count: number;
  created_at?: string;
  updated_at?: string;
}

export interface MarketingDomainBlockItem {
  id: number;
  domain: string;
  reason: "policy_not_allowed" | "spam_risk" | "internal_domain" | "manual";
  notes: string;
  created_at: string;
}

export interface MarketingLeadItem {
  id: number;
  email: string;
  name: string;
  company_name: string;
  phone: string;
  city: string;
  country: string;
  list_name: string;
  tags: string;
  notes: string;
  emails_sent_count: number;
  last_sent_at: string | null;
  last_send_status: string;
  last_send_error: string;
  last_campaign?: number | null;
  last_campaign_name?: string;
  total_opens?: number;
  total_clicks?: number;
  last_opened_at?: string | null;
  last_clicked_at?: string | null;
  engagement_score?: "hot" | "warm" | "cold";
  groups?: { id: number; name: string; color: string }[];
  created_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface ExcelPreviewResponse {
  filename: string;
  sheets: string[];
  sheet_name: string;
  has_header: boolean;
  headers: string[];
  mapping: Record<string, number | null>;
  total_rows: number;
  sample_rows: string[][];
}

export interface LeadImportSummary {
  import_batch_id?: number;
  list_name: string;
  created_count: number;
  updated_count: number;
  skipped_existing_count: number;
  suppressed_count: number;
  duplicate_in_file_count: number;
  invalid_count: number;
  invalid_samples: string[];
  groups_added_count?: number;
}

export interface RecentLeadImportBatch {
  id: number;
  file_name: string;
  list_name: string;
  created_count: number;
  updated_count: number;
  created_at: string | null;
  groups_linked_count: number;
}

export interface CampaignTrackedLink {
  id: number;
  original_url: string;
  label: string;
  total_clicks: number;
  unique_clicks: number;
}

export interface EmailTrackingEventItem {
  id: number;
  event_type: "open" | "click" | "unsubscribe";
  device_type: "desktop" | "mobile" | "proxy" | "bot" | "unknown";
  is_bot_suspected?: boolean;
  recipient_email: string;
  recipient_name: string;
  link_url: string | null;
  created_at: string;
}

export interface CampaignAnalyticsResponse {
  campaign: MarketingCampaign;
  funnel?: { key: string; label: string; count: number }[];
  segment_counts?: Record<string, number>;
  timeline_buckets?: { label: string; opens: number; clicks: number }[];
  domain_breakdown?: {
    provider: string;
    sent: number;
    opened: number;
    clicked: number;
    not_allowed: number;
    spam_rejected: number;
    bounced: number;
    auto_replied: number;
    open_rate: number;
    click_rate: number;
    spam_risk_flag: boolean;
  }[];
  source_breakdown?: {
    source: string;
    label: string;
    targeted: number;
    accepted: number;
    opened: number;
    clicked: number;
    failed: number;
  }[];
  tracked_links: CampaignTrackedLink[];
  top_engaged_recipients: CampaignRecipientItem[];
  recent_events: EmailTrackingEventItem[];
  device_breakdown: { device_type: string; count: number }[];
  html_snapshot?: string;
}

export interface DnsCheckResponse {
  domain: string;
  spf_ok: boolean;
  spf_record?: string;
  dkim_ok: boolean;
  dmarc_ok: boolean;
  dmarc_record?: string;
  warnings: string[];
}

export interface LeadActivityResponse {
  lead: MarketingLeadItem;
  deliveries: {
    id: number;
    campaign_id: number;
    campaign_name: string;
    campaign_type: string;
    subject: string;
    status: string;
    delivery_outcome: string;
    smtp_code: string;
    error_message: string;
    opened_count: number;
    clicked_count: number;
    sent_at: string | null;
    first_opened_at: string | null;
    last_clicked_at: string | null;
    auto_reply_subject: string;
  }[];
  events: EmailTrackingEventItem[];
}

export type AutomationTriggerType =
  | "pending_payment"
  | "deliverable_overdue"
  | "quotation_followup"
  | "order_ready"
  | "order_delivered"
  | "client_order_received"
  | "quote_accepted"
  | "marketing_high_intent"
  | "inbox_auto_reply"
  | "whatsapp_inbound_keyword";

export interface AutomationRuleItem {
  id: number;
  name: string;
  description: string;
  is_active: boolean;
  trigger_type: AutomationTriggerType;
  trigger_label?: string;
  send_email: boolean;
  send_whatsapp: boolean;
  send_portal_inbox: boolean;
  notify_admin: boolean;
  email_template: number | null;
  email_template_name?: string | null;
  email_subject: string;
  email_body: string;
  whatsapp_message: string;
  whatsapp_meta_template_name: string;
  conditions: Record<string, unknown>;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationExecutionLogItem {
  id: number;
  rule: number | null;
  rule_name: string;
  trigger_type: string;
  channel: "email" | "whatsapp" | "inbox";
  target_type: string;
  target_id: number;
  recipient: string;
  attempt_number: number;
  status: "sent" | "queued_manual" | "skipped" | "failed";
  provider_message_id: string;
  rendered_preview: string;
  whatsapp_launch_url: string;
  error_message: string;
  next_eligible_at: string | null;
  created_at: string;
}

export interface AutomationPresetItem {
  key: string;
  name: string;
  description: string;
  trigger_type: AutomationTriggerType;
  send_email: boolean;
  send_whatsapp: boolean;
  send_portal_inbox: boolean;
  notify_admin: boolean;
  email_subject: string;
  email_body: string;
  whatsapp_message: string;
  conditions: Record<string, unknown>;
  already_added: boolean;
}

export interface MarketingDailyPoint {
  date: string;
  label: string;
  sent: number;
  opens: number;
  clicks: number;
  auto_replies: number;
}

export interface MarketingDashboardResponse {
  date_from: string;
  date_to: string;
  system_health: {
    smtp_configured: boolean;
    templates_count: number;
    whatsapp_provider: "manual_web" | "meta_cloud" | "custom_webhook";
    automation_enabled: boolean;
    active_rules_count: number;
    paused_rules_count: number;
    pending_manual_wa_count: number;
  };
  kpis: {
    emails_sent: number;
    campaign_emails_sent: number;
    auto_emails_sent: number;
    emails_failed: number;
    delivery_rate: number;
    unique_opens: number;
    total_opens: number;
    open_rate: number;
    unique_clicks: number;
    total_clicks: number;
    click_rate: number;
    ctor: number;
    unsubscribes_in_range: number;
    total_suppressed: number;
    total_leads: number;
    hot_leads: number;
    warm_leads: number;
    cold_leads: number;
    auto_replies_sent: number;
    auto_replies_failed: number;
  };
  daily_trend: MarketingDailyPoint[];
  engagement_funnel: {
    key: string;
    label: string;
    count: number;
  }[];
  breakdowns: {
    lead_temperature: StatusBreakdownItem[];
    devices: StatusBreakdownItem[];
    automation_channels: StatusBreakdownItem[];
  };
  top_campaigns: MarketingCampaign[];
  hot_leads: MarketingLeadItem[];
  trigger_breakdown: {
    trigger_type: string;
    label: string;
    sent: number;
    queued_manual: number;
    failed: number;
  }[];
  recent_activity: {
    id: string;
    kind: "tracking" | "automation";
    type: string;
    title: string;
    subtitle: string;
    device: string;
    created_at: string;
  }[];
}

