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
    STATUS_SENDING = "sending"
    STATUS_PAUSED = "paused"
    STATUS_COMPLETED = "completed"
    STATUS_FAILED = "failed"
    STATUS_CANCELLED = "cancelled"

    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_SENDING, "Sending"),
        (STATUS_PAUSED, "Paused"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_FAILED, "Failed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    organization = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        related_name="marketing_campaigns",
    )
    template = models.ForeignKey(
        EmailTemplate,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="campaigns",
    )
    template_name_snapshot = models.CharField(max_length=160, blank=True)
    name = models.CharField(max_length=200)
    subject = models.CharField(max_length=255)
    reply_to = models.EmailField(blank=True)
    cc_emails = models.CharField(max_length=500, blank=True)
    bcc_emails = models.CharField(max_length=500, blank=True)
    disable_cc = models.BooleanField(default=False)
    delay_seconds = models.DecimalField(max_digits=4, decimal_places=1, default=2.0)

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    total_recipients = models.PositiveIntegerField(default=0)
    sent_count = models.PositiveIntegerField(default=0)
    failed_count = models.PositiveIntegerField(default=0)

    attachment_file = models.FileField(upload_to="marketing/attachments/", null=True, blank=True)
    attachment_name = models.CharField(max_length=255, blank=True)
    last_error = models.TextField(blank=True)

    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["organization", "status", "-created_at"], name="mkt_cmp_org_st_idx"),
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

    campaign = models.ForeignKey(
        MarketingCampaign,
        on_delete=models.CASCADE,
        related_name="recipients",
    )
    email = models.EmailField()
    name = models.CharField(max_length=160, blank=True)
    company_name = models.CharField(max_length=200, blank=True)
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
    error_message = models.TextField(blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["id"]
        unique_together = ("campaign", "email")
        indexes = [
            models.Index(fields=["campaign", "status"], name="mkt_rec_cmp_st_idx"),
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

    class Meta:
        ordering = ["-created_at", "email"]
        unique_together = ("organization", "email")
        indexes = [
            models.Index(fields=["organization", "list_name"], name="mkt_lead_org_list_idx"),
            models.Index(fields=["organization", "last_send_status"], name="mkt_lead_org_st_idx"),
        ]

    def __str__(self):
        return f"{self.organization.slug}: {self.email}"
