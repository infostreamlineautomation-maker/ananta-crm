import uuid
from pathlib import Path
from django.conf import settings
from django.db import models
from django.utils.text import get_valid_filename

from apps.core.models import AuditedModel


def get_email_templates_root() -> Path:
    """Resolve `<repo>/crm_email_sender/email_templates`, falling back cleanly inside BASE_DIR if deployed backend-only."""
    repo_root = Path(settings.BASE_DIR).parent
    candidate = repo_root / "crm_email_sender" / "email_templates"
    if candidate.parent.exists():
        candidate.mkdir(parents=True, exist_ok=True)
        return candidate
    fallback = Path(settings.MEDIA_ROOT) / "email_templates"
    fallback.mkdir(parents=True, exist_ok=True)
    return fallback


def save_template_to_disk(
    org_slug: str,
    raw_filename: str,
    html_content: str,
    existing_rel_path: str = "",
) -> str:
    """Persist sanitized HTML template file under `email_templates/<org_slug>/` with collision safety."""
    root = get_email_templates_root().resolve()
    safe_org = get_valid_filename(org_slug or "org")
    safe_name = get_valid_filename(raw_filename or "template.html")
    if not safe_name.lower().endswith((".html", ".htm")):
        safe_name = f"{safe_name}.html"

    target_dir = (root / safe_org).resolve()
    if root not in target_dir.parents and target_dir != root:
        raise ValueError("Invalid organization folder path.")
    target_dir.mkdir(parents=True, exist_ok=True)

    candidate_rel = f"{safe_org}/{safe_name}"
    if existing_rel_path and existing_rel_path.replace("\\", "/") == candidate_rel:
        chosen_name = safe_name
    else:
        stem = safe_name.rsplit(".", 1)[0]
        ext = "." + safe_name.rsplit(".", 1)[1]
        chosen_name = safe_name
        idx = 2
        while (target_dir / chosen_name).exists():
            chosen_name = f"{stem}-{idx}{ext}"
            idx += 1

    target_file = (target_dir / chosen_name).resolve()
    if target_dir not in target_file.parents:
        raise ValueError("Invalid template filename.")

    target_file.write_text(html_content, encoding="utf-8")
    return f"{safe_org}/{chosen_name}"


def remove_template_from_disk(relative_path: str) -> None:
    """Best-effort delete of uploaded disk file if it sits inside `<org_slug>/` (preserves repo root defaults if shared)."""
    if not relative_path or "/" not in relative_path.replace("\\", "/"):
        return
    try:
        root = get_email_templates_root().resolve()
        candidate = (root / relative_path).resolve()
        if root in candidate.parents and candidate.is_file():
            candidate.unlink()
    except OSError:
        pass


class EmailTemplate(AuditedModel):
    """Organization-scoped HTML email template backed by both PostgreSQL and `crm_email_sender/email_templates`."""

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_templates",
    )
    name = models.CharField(max_length=160)
    slug = models.SlugField(max_length=180)
    default_subject = models.CharField(max_length=255, blank=True)
    file_name = models.CharField(max_length=200)
    disk_relative_path = models.CharField(max_length=260, blank=True)
    html_content = models.TextField()
    is_default = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["-is_default", "-updated_at", "name"]
        unique_together = ("organization", "slug")
        indexes = [
            models.Index(fields=["organization", "is_active", "-is_default"], name="mkt_tpl_org_act_idx"),
        ]

    def __str__(self):
        return f"{self.organization.slug}: {self.name}"


class MarketingCampaign(AuditedModel):
    """Bulk or single-send email marketing campaign dispatched safely outside HTTP workers."""

    STATUS_DRAFT = "draft"
    STATUS_SCHEDULED = "scheduled"
    STATUS_SENDING = "sending"
    STATUS_PAUSED = "paused"
    STATUS_COMPLETED = "completed"
    STATUS_FAILED = "failed"
    STATUS_CANCELLED = "cancelled"

    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_SCHEDULED, "Scheduled"),
        (STATUS_SENDING, "Sending"),
        (STATUS_PAUSED, "Paused"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_FAILED, "Failed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    TYPE_BULK = "bulk"
    TYPE_RERUN = "rerun"
    TYPE_FOLLOWUP = "followup"
    TYPE_DIRECT = "direct"
    TYPE_CHOICES = [
        (TYPE_BULK, "Bulk Campaign"),
        (TYPE_RERUN, "Re-Run Campaign"),
        (TYPE_FOLLOWUP, "Segment Follow-Up"),
        (TYPE_DIRECT, "1-to-1 Lead Mail"),
    ]

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_campaigns",
    )
    campaign_type = models.CharField(max_length=20, choices=TYPE_CHOICES, default=TYPE_BULK)
    parent_campaign = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="followups",
    )
    rerun_segment = models.CharField(max_length=32, blank=True)
    template = models.ForeignKey(
        EmailTemplate,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="campaigns",
    )
    template_name_snapshot = models.CharField(max_length=160, blank=True)
    html_snapshot = models.TextField(blank=True)
    name = models.CharField(max_length=200)
    subject = models.CharField(max_length=255)
    reply_to = models.EmailField(blank=True)
    cc_emails = models.CharField(max_length=500, blank=True)
    bcc_emails = models.CharField(max_length=500, blank=True)
    disable_cc = models.BooleanField(default=False)
    delay_seconds = models.DecimalField(max_digits=4, decimal_places=1, default=2.0)

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    scheduled_for = models.DateTimeField(null=True, blank=True)
    total_recipients = models.PositiveIntegerField(default=0)
    sent_count = models.PositiveIntegerField(default=0)
    failed_count = models.PositiveIntegerField(default=0)
    skipped_count = models.PositiveIntegerField(default=0)
    policy_blocked_count = models.PositiveIntegerField(default=0)
    spam_rejected_count = models.PositiveIntegerField(default=0)
    bounced_count = models.PositiveIntegerField(default=0)
    auto_replied_count = models.PositiveIntegerField(default=0)

    # Zero-lag tracking settings & aggregates
    track_opens = models.BooleanField(default=True)
    track_clicks = models.BooleanField(default=True)
    include_unsubscribe = models.BooleanField(default=True)
    tracking_base_url = models.CharField(max_length=255, blank=True)
    unique_opens_count = models.PositiveIntegerField(default=0)
    total_opens_count = models.PositiveIntegerField(default=0)
    unique_clicks_count = models.PositiveIntegerField(default=0)
    total_clicks_count = models.PositiveIntegerField(default=0)
    bot_filtered_clicks_count = models.PositiveIntegerField(default=0)
    unsubscribed_count = models.PositiveIntegerField(default=0)

    attachment_file = models.FileField(upload_to="marketing/attachments/", null=True, blank=True)
    attachment_name = models.CharField(max_length=255, blank=True)
    last_error = models.TextField(blank=True)

    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["organization", "status", "-created_at"], name="mkt_cmp_org_st_idx"),
            models.Index(fields=["organization", "campaign_type", "-created_at"], name="mkt_cmp_org_type_idx"),
        ]

    def __str__(self):
        return f"{self.organization.slug}: {self.name} ({self.status})"


class CampaignRecipient(models.Model):
    """Per-recipient dispatch record enabling error isolation, pause/resume, and retry failed."""

    STATUS_PENDING = "pending"
    STATUS_SENT = "sent"
    STATUS_FAILED = "failed"
    STATUS_SKIPPED = "skipped"

    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_SENT, "Sent"),
        (STATUS_FAILED, "Failed"),
        (STATUS_SKIPPED, "Skipped"),
    ]

    OUTCOME_PENDING = "pending"
    OUTCOME_ACCEPTED = "accepted"
    OUTCOME_DOMAIN_BLOCKED = "domain_blocked"
    OUTCOME_SUPPRESSED = "suppressed"
    OUTCOME_NOT_ALLOWED = "not_allowed_policy"
    OUTCOME_SPAM_REJECTED = "spam_rejected"
    OUTCOME_BOUNCED_HARD = "bounced_hard"
    OUTCOME_BOUNCED_SOFT = "bounced_soft"
    OUTCOME_AUTO_REPLIED = "auto_replied"
    OUTCOME_FAILED = "failed"

    OUTCOME_CHOICES = [
        (OUTCOME_PENDING, "Pending"),
        (OUTCOME_ACCEPTED, "Accepted (250 OK)"),
        (OUTCOME_DOMAIN_BLOCKED, "Domain Not Allowed (Pre-Blocked)"),
        (OUTCOME_SUPPRESSED, "Unsubscribed / Suppressed"),
        (OUTCOME_NOT_ALLOWED, "Not Allowed by Recipient Policy"),
        (OUTCOME_SPAM_REJECTED, "Rejected as Spam (5xx)"),
        (OUTCOME_BOUNCED_HARD, "Hard Bounced (Invalid Email)"),
        (OUTCOME_BOUNCED_SOFT, "Soft Bounced / Temporary"),
        (OUTCOME_AUTO_REPLIED, "Auto-Replied (OOO / System)"),
        (OUTCOME_FAILED, "Send Error"),
    ]

    SOURCE_LEAD_GROUP = "lead_group"
    SOURCE_LEAD_BOOK = "lead_book"
    SOURCE_CRM_CLIENT = "crm_client"
    SOURCE_MANUAL = "manual"
    SOURCE_CSV = "csv"

    SOURCE_CHOICES = [
        (SOURCE_LEAD_GROUP, "Lead Group"),
        (SOURCE_LEAD_BOOK, "Leads Book"),
        (SOURCE_CRM_CLIENT, "CRM Client"),
        (SOURCE_MANUAL, "Manual Entry"),
        (SOURCE_CSV, "CSV Upload"),
    ]

    campaign = models.ForeignKey(
        MarketingCampaign,
        on_delete=models.CASCADE,
        related_name="recipients",
    )
    email = models.EmailField()
    name = models.CharField(max_length=160, blank=True)
    company_name = models.CharField(max_length=200, blank=True)
    source = models.CharField(max_length=20, choices=SOURCE_CHOICES, default=SOURCE_LEAD_BOOK)
    client = models.ForeignKey(
        "clients.Client",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="marketing_deliveries",
    )
    lead = models.ForeignKey(
        "marketing.MarketingLead",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="campaign_deliveries",
    )
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING)
    delivery_outcome = models.CharField(max_length=25, choices=OUTCOME_CHOICES, default=OUTCOME_PENDING)
    smtp_code = models.CharField(max_length=12, blank=True)
    outbound_message_id = models.CharField(max_length=255, blank=True, db_index=True)
    error_message = models.TextField(blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    auto_reply_subject = models.CharField(max_length=255, blank=True)
    auto_reply_snippet = models.CharField(max_length=400, blank=True)
    auto_reply_at = models.DateTimeField(null=True, blank=True)

    tracking_token = models.UUIDField(default=uuid.uuid4, unique=True, db_index=True)
    opened_count = models.PositiveIntegerField(default=0)
    first_opened_at = models.DateTimeField(null=True, blank=True)
    last_opened_at = models.DateTimeField(null=True, blank=True)
    clicked_count = models.PositiveIntegerField(default=0)
    first_clicked_at = models.DateTimeField(null=True, blank=True)
    last_clicked_at = models.DateTimeField(null=True, blank=True)
    unsubscribed_at = models.DateTimeField(null=True, blank=True)

    def save(self, *args, **kwargs):
        if self.email:
            self.email = self.email.strip().lower()
        super().save(*args, **kwargs)

    class Meta:
        ordering = ["id"]
        unique_together = ("campaign", "email")
        indexes = [
            models.Index(fields=["campaign", "status"], name="mkt_rec_cmp_st_idx"),
            models.Index(fields=["campaign", "sent_at"], name="mkt_rec_cmp_snt_idx"),
            models.Index(fields=["campaign", "delivery_outcome"], name="mkt_rec_cmp_out_idx"),
        ]

    def __str__(self):
        return f"{self.email} [{self.status}]"


class MarketingSuppression(models.Model):
    """Opt-out / hard-bounce blocklist per organization so unsubscribed leads are excluded."""

    REASON_UNSUBSCRIBED = "unsubscribed"
    REASON_BOUNCED = "bounced"
    REASON_MANUAL = "manual"

    REASON_CHOICES = [
        (REASON_UNSUBSCRIBED, "Unsubscribed"),
        (REASON_BOUNCED, "Bounced"),
        (REASON_MANUAL, "Manual Block"),
    ]

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_suppressions",
    )
    email = models.EmailField()
    reason = models.CharField(max_length=20, choices=REASON_CHOICES, default=REASON_MANUAL)
    notes = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        unique_together = ("organization", "email")

    def __str__(self):
        return f"{self.organization.slug}: {self.email} ({self.reason})"


class MarketingLead(AuditedModel):
    """Persistent organization-scoped marketing lead contact imported from Excel/CSV or added manually."""

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_leads",
    )
    email = models.EmailField()
    name = models.CharField(max_length=160, blank=True)
    company_name = models.CharField(max_length=200, blank=True)
    phone = models.CharField(max_length=60, blank=True)
    city = models.CharField(max_length=120, blank=True)
    country = models.CharField(max_length=120, blank=True)
    list_name = models.CharField(max_length=160, blank=True, default="Imported Leads")
    tags = models.CharField(max_length=255, blank=True)
    notes = models.TextField(blank=True)

    emails_sent_count = models.PositiveIntegerField(default=0)
    last_sent_at = models.DateTimeField(null=True, blank=True)
    last_send_status = models.CharField(max_length=20, blank=True)
    last_send_error = models.TextField(blank=True)
    last_campaign = models.ForeignKey(
        MarketingCampaign,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="last_targeted_leads",
    )

    SCORE_COLD, SCORE_WARM, SCORE_HOT = "cold", "warm", "hot"
    ENGAGEMENT_CHOICES = [
        (SCORE_COLD, "Cold"),
        (SCORE_WARM, "Warm"),
        (SCORE_HOT, "Hot"),
    ]
    total_opens = models.PositiveIntegerField(default=0)
    total_clicks = models.PositiveIntegerField(default=0)
    last_opened_at = models.DateTimeField(null=True, blank=True)
    last_clicked_at = models.DateTimeField(null=True, blank=True)
    engagement_score = models.CharField(max_length=10, choices=ENGAGEMENT_CHOICES, default=SCORE_COLD)

    class Meta:
        ordering = ["-created_at", "email"]
        unique_together = ("organization", "email")
        indexes = [
            models.Index(fields=["organization", "list_name"], name="mkt_lead_org_list_idx"),
            models.Index(fields=["organization", "last_send_status"], name="mkt_lead_org_st_idx"),
            models.Index(fields=["organization", "engagement_score"], name="mkt_lead_org_eng_idx"),
        ]

    def __str__(self):
        return f"{self.organization.slug}: {self.email}"


class CampaignTrackedLink(models.Model):
    """Registered clickable target URL rewritten cleanly per campaign for click tracking + open-redirect protection."""

    campaign = models.ForeignKey(MarketingCampaign, on_delete=models.CASCADE, related_name="tracked_links")
    token = models.UUIDField(default=uuid.uuid4, unique=True, db_index=True)
    original_url = models.URLField(max_length=1000)
    label = models.CharField(max_length=200, blank=True)
    total_clicks = models.PositiveIntegerField(default=0)
    unique_clicks = models.PositiveIntegerField(default=0)

    class Meta:
        unique_together = ("campaign", "original_url")
        ordering = ["-total_clicks", "id"]

    def __str__(self):
        return f"Camp {self.campaign_id} -> {self.original_url[:60]}"


class EmailTrackingEvent(models.Model):
    """Immutable log of opens, link clicks, and unsubscribes per campaign recipient."""

    OPEN, CLICK, UNSUBSCRIBE = "open", "click", "unsubscribe"
    EVENT_CHOICES = [(OPEN, "Open"), (CLICK, "Click"), (UNSUBSCRIBE, "Unsubscribe")]

    DEVICE_DESKTOP, DEVICE_MOBILE, DEVICE_PROXY, DEVICE_UNKNOWN = "desktop", "mobile", "proxy", "unknown"

    campaign = models.ForeignKey(MarketingCampaign, on_delete=models.CASCADE, related_name="tracking_events")
    recipient = models.ForeignKey(CampaignRecipient, on_delete=models.CASCADE, related_name="tracking_events")
    tracked_link = models.ForeignKey(
        CampaignTrackedLink, null=True, blank=True, on_delete=models.SET_NULL, related_name="events"
    )
    event_type = models.CharField(max_length=20, choices=EVENT_CHOICES)
    device_type = models.CharField(max_length=20, default=DEVICE_UNKNOWN)
    is_bot_suspected = models.BooleanField(default=False)
    ip_hash = models.CharField(max_length=64, blank=True)
    user_agent = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["campaign", "event_type", "-created_at"], name="mkt_evt_cmp_type_idx"),
            models.Index(fields=["recipient", "event_type"], name="mkt_evt_rec_type_idx"),
            models.Index(fields=["campaign", "created_at"], name="mkt_evt_cmp_dt_idx"),
            models.Index(fields=["created_at", "event_type"], name="mkt_evt_dt_type_idx"),
        ]


class AutomationRule(AuditedModel):
    """CRM-wide & Marketing auto-reply / follow-up rule scoped cleanly per organization."""

    TRIGGER_PENDING_PAYMENT = "pending_payment"
    TRIGGER_DELIVERABLE_OVERDUE = "deliverable_overdue"
    TRIGGER_QUOTATION_FOLLOWUP = "quotation_followup"
    TRIGGER_ORDER_READY = "order_ready"
    TRIGGER_ORDER_DELIVERED = "order_delivered"
    TRIGGER_CLIENT_ORDER_RECEIVED = "client_order_received"
    TRIGGER_QUOTE_ACCEPTED = "quote_accepted"
    TRIGGER_MARKETING_HIGH_INTENT = "marketing_high_intent"
    TRIGGER_WHATSAPP_KEYWORD = "whatsapp_inbound_keyword"
    TRIGGER_INBOX_AUTO_REPLY = "inbox_auto_reply"

    TRIGGER_CHOICES = [
        (TRIGGER_PENDING_PAYMENT, "Pending Payment Reminder"),
        (TRIGGER_DELIVERABLE_OVERDUE, "Deliverables Due / Overdue Reminder"),
        (TRIGGER_QUOTATION_FOLLOWUP, "Quotation Follow-Up Reminder"),
        (TRIGGER_ORDER_READY, "Order Ready Notification / Auto-Reply"),
        (TRIGGER_ORDER_DELIVERED, "Order Delivered Thank-You / Auto-Reply"),
        (TRIGGER_CLIENT_ORDER_RECEIVED, "Client Order Request Confirmation"),
        (TRIGGER_QUOTE_ACCEPTED, "Quotation Accepted Confirmation"),
        (TRIGGER_MARKETING_HIGH_INTENT, "Marketing High-Intent Open/Click Follow-Up"),
        (TRIGGER_WHATSAPP_KEYWORD, "WhatsApp Incoming Auto-Reply"),
        (TRIGGER_INBOX_AUTO_REPLY, "Portal Inbox Unanswered Auto-Reply"),
    ]

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="automation_rules",
    )
    name = models.CharField(max_length=180)
    description = models.CharField(max_length=300, blank=True)
    is_active = models.BooleanField(default=True)
    trigger_type = models.CharField(max_length=40, choices=TRIGGER_CHOICES)

    send_email = models.BooleanField(default=True)
    send_whatsapp = models.BooleanField(default=True)
    send_portal_inbox = models.BooleanField(default=False)
    notify_admin = models.BooleanField(default=False)

    email_template = models.ForeignKey(
        EmailTemplate,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="automation_rules",
    )
    email_subject = models.CharField(max_length=255, blank=True)
    email_body = models.TextField(blank=True)

    whatsapp_message = models.TextField(blank=True)
    whatsapp_meta_template_name = models.CharField(max_length=120, blank=True)

    conditions = models.JSONField(
        default=dict,
        blank=True,
        help_text="e.g. {trigger_delay_days, repeat_interval_days, max_attempts, min_due_amount, min_opens, keywords, respect_business_hours}",
    )

    class Meta:
        ordering = ["-is_active", "trigger_type", "name"]
        indexes = [
            models.Index(fields=["organization", "trigger_type", "is_active"], name="mkt_rule_org_trg_idx"),
        ]

    def __str__(self):
        return f"{self.organization.slug}: {self.name} ({self.trigger_type})"


class AutomationExecutionLog(models.Model):
    """Idempotency ledger + audit log preventing duplicate reminders & showing dispatch status."""

    STATUS_SENT, STATUS_QUEUED_MANUAL, STATUS_FAILED, STATUS_SKIPPED = (
        "sent",
        "queued_manual",
        "failed",
        "skipped",
    )
    STATUS_CHOICES = [
        (STATUS_SENT, "Sent Automatically"),
        (STATUS_QUEUED_MANUAL, "Queued (1-Click WhatsApp)"),
        (STATUS_FAILED, "Failed"),
        (STATUS_SKIPPED, "Skipped"),
    ]

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="automation_logs",
    )
    rule = models.ForeignKey(
        AutomationRule,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="execution_logs",
    )
    trigger_type = models.CharField(max_length=40)
    channel = models.CharField(max_length=20)
    target_type = models.CharField(max_length=30)
    target_id = models.PositiveIntegerField()
    recipient = models.CharField(max_length=200)
    attempt_number = models.PositiveIntegerField(default=1)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_SENT)
    provider_message_id = models.CharField(max_length=160, blank=True)
    rendered_preview = models.TextField(blank=True)
    whatsapp_launch_url = models.TextField(blank=True)
    error_message = models.TextField(blank=True)
    next_eligible_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["organization", "-created_at"], name="mkt_auto_org_dt_idx"),
            models.Index(
                fields=["rule", "channel", "target_type", "target_id"],
                name="mkt_auto_idemp_idx",
            ),
            models.Index(
                fields=["organization", "created_at", "channel"],
                name="mkt_auto_org_dt_ch_idx",
            ),
        ]

    def __str__(self):
        return f"{self.channel}:{self.recipient} [{self.status}]"


class MarketingLeadGroup(AuditedModel):
    """Saved reusable groups of MarketingLead contacts for instant campaign targeting."""

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_lead_groups",
    )
    name = models.CharField(max_length=150)
    description = models.TextField(blank=True)
    color = models.CharField(max_length=30, blank=True, default="#881337")
    leads = models.ManyToManyField(MarketingLead, blank=True, related_name="groups")

    class Meta:
        ordering = ["name"]
        unique_together = ("organization", "name")

    def __str__(self):
        return f"{self.organization.slug}: {self.name}"


class MarketingDomainBlock(models.Model):
    """Organization-level domain blocklist (domains that forbid marketing emails)."""

    REASON_POLICY = "policy_not_allowed"
    REASON_SPAM = "spam_risk"
    REASON_INTERNAL = "internal_domain"
    REASON_MANUAL = "manual"
    REASON_CHOICES = [
        (REASON_POLICY, "Marketing Not Allowed (Policy)"),
        (REASON_SPAM, "Spam Rejection / Risk"),
        (REASON_INTERNAL, "Internal / Restricted Domain"),
        (REASON_MANUAL, "Manual Block"),
    ]

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_blocked_domains",
    )
    domain = models.CharField(max_length=190)
    reason = models.CharField(max_length=30, choices=REASON_CHOICES, default=REASON_POLICY)
    notes = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    created_at = models.DateTimeField(auto_now_add=True)

    def save(self, *args, **kwargs):
        if self.domain:
            self.domain = self.domain.strip().lower().lstrip("@")
        super().save(*args, **kwargs)

    class Meta:
        ordering = ["domain"]
        unique_together = ("organization", "domain")

    def __str__(self):
        return f"{self.organization.slug}: @{self.domain}"


class MarketingLeadImportBatch(AuditedModel):
    """Audit snapshot of an Excel/CSV lead import enabling exact 1-click revert of mistaken uploads."""

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_import_batches",
    )
    file_name = models.CharField(max_length=255)
    list_name = models.CharField(max_length=120)
    created_count = models.PositiveIntegerField(default=0)
    updated_count = models.PositiveIntegerField(default=0)
    created_lead_ids = models.JSONField(default=list, blank=True)
    updated_snapshots = models.JSONField(default=list, blank=True)
    added_group_links = models.JSONField(default=list, blank=True)
    reverted_at = models.DateTimeField(null=True, blank=True)
    reverted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["organization", "reverted_at", "-created_at"], name="mkt_imp_org_rev_idx"),
        ]

    def __str__(self):
        state = "reverted" if self.reverted_at else "active"
        return f"{self.organization.slug}: {self.file_name} -> {self.list_name} ({state})"
