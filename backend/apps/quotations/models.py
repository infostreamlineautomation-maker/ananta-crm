from django.db import models

from apps.core.models import AuditedModel, SoftDeleteModel


class Quotation(AuditedModel, SoftDeleteModel):
    """Independent from Order by design (see the audit's decisions section) —
    an accepted quotation is turned into an order via a one-off "create order
    from this quotation" action in the API, not a stored link."""

    DRAFT, SENT, ACCEPTED, REJECTED, REVISION_REQUESTED = "draft", "sent", "accepted", "rejected", "revision_requested"
    STATUS_CHOICES = [
        (DRAFT, "Draft"),
        (SENT, "Sent"),
        (ACCEPTED, "Accepted"),
        (REVISION_REQUESTED, "Revision Requested"),
        (REJECTED, "Rejected"),
    ]

    FORMAT_STANDARD = "standard"
    FORMAT_COSTING = "costing"
    FORMAT_DETAILED = "detailed"
    FORMAT_CHOICES = [
        (FORMAT_STANDARD, "Standard Quotation"),
        (FORMAT_COSTING, "Costing & Profit Calculator"),
        (FORMAT_DETAILED, "Detailed Costing Sheet"),
    ]

    organization = models.ForeignKey("organizations.Organization", on_delete=models.PROTECT, related_name="quotations")
    quotation_no = models.CharField(max_length=30, editable=False)
    quotation_date = models.DateField()
    quote_format = models.CharField(
        max_length=20,
        choices=FORMAT_CHOICES,
        default=FORMAT_STANDARD,
        help_text="Determines the active inline editor format (Standard Direct Rate vs Supplier Costing & Margin).",
    )
    client = models.ForeignKey(
        "clients.Client", null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations"
    )
    project = models.ForeignKey(
        "projects.Project", null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations"
    )
    supplier = models.ForeignKey(
        "suppliers.Supplier", null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations"
    )
    suppliers = models.ManyToManyField("suppliers.Supplier", blank=True, related_name="multi_quotations")
    to_name = models.CharField(max_length=200, blank=True)
    to_address = models.TextField(blank=True)
    subject = models.CharField(max_length=250, blank=True)
    intro_text = models.TextField(blank=True)
    notes = models.TextField(blank=True)
    footer_content = models.TextField(blank=True)
    whatsapp_message = models.TextField(blank=True)
    admin_remarks = models.TextField(blank=True, default="", help_text="Internal admin remarks/records for this quotation.")

    col_qty_label = models.CharField(max_length=50, default="Qty")
    col_rate_label = models.CharField(max_length=50, default="Rate")
    col_labels = models.JSONField(
        default=dict,
        blank=True,
        help_text="Custom labels for standard and costing table headers.",
    )
    columns_config = models.JSONField(
        default=list,
        blank=True,
        help_text="Extra custom columns beyond description/qty/rate, e.g. "
        '[{"key": "custom_size", "label": "Size"}]. Values live per-item in '
        "QuotationItem.extra_data under the same key.",
    )
    detailed_costing_data = models.JSONField(
        default=dict,
        blank=True,
        help_text="Stores the detailed Excel-style component costing table: { job_title, total_qty, columns, rows, summary }",
    )

    currency_code = models.CharField(
        max_length=3,
        default="INR",
        help_text="Defaults from the client's country at creation time, editable per-quotation.",
    )
    exchange_rate = models.DecimalField(
        max_digits=14,
        decimal_places=6,
        default=1.0,
        help_text="Conversion rate of 1 currency_code into organization base_currency_code",
    )
    base_currency_code = models.CharField(max_length=3, default="INR", help_text="Organization base currency at quotation creation")

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=DRAFT)
    accepted_at = models.DateTimeField(null=True, blank=True)
    client_feedback = models.TextField(blank=True, help_text="Feedback or revision notes from client")

    class Meta:
        ordering = ["-quotation_date", "-id"]
        unique_together = ("organization", "quotation_no")

    def __str__(self):
        return self.quotation_no

    @property
    def subtotal(self):
        return sum((item.qty * item.rate for item in self.items.all()), 0)

    @property
    def total_supplier_cost(self):
        return sum((item.supplier_rate * item.qty for item in self.items.all()), 0)

    @property
    def total_profit(self):
        return sum(((item.profit or (item.rate - item.supplier_rate)) * item.qty for item in self.items.all()), 0)


class QuotationItem(models.Model):
    quotation = models.ForeignKey(Quotation, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey(
        "catalog.Product", null=True, blank=True, on_delete=models.SET_NULL, related_name="quotation_items"
    )
    description = models.TextField(blank=True)
    qty = models.DecimalField(max_digits=10, decimal_places=2)
    rate = models.DecimalField(max_digits=12, decimal_places=2, help_text="Client Rate")
    supplier_rate = models.DecimalField(max_digits=12, decimal_places=2, default=0, blank=True)
    profit = models.DecimalField(max_digits=12, decimal_places=2, default=0, blank=True)
    margin_percent = models.DecimalField(max_digits=7, decimal_places=2, default=0, blank=True)
    total_profit = models.DecimalField(max_digits=14, decimal_places=2, default=0, blank=True)
    image = models.ImageField(
        upload_to="quotations/items/",
        null=True,
        blank=True,
        help_text="A real column — the legacy app buried this inside the extra_data JSON blob.",
    )
    extra_data = models.JSONField(default=dict, blank=True, help_text="Values for Quotation.columns_config keys.")
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]

    @property
    def amount(self):
        return self.qty * self.rate


class QuotationAttachment(models.Model):
    quotation = models.ForeignKey(Quotation, on_delete=models.CASCADE, related_name="attachments")
    file = models.FileField(upload_to="quotations/attachments/")
    file_name = models.CharField(max_length=255, blank=True)
    file_size = models.PositiveIntegerField(null=True, blank=True)
    file_type = models.CharField(max_length=50, blank=True, help_text="e.g. image, pdf, excel, document")
    include_in_pdf = models.BooleanField(default=False, help_text="Whether to append this attachment to the quotation PDF")
    annexure_title = models.CharField(max_length=200, blank=True, help_text="e.g. Annexure A: Technical Specifications")
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"Attachment #{self.pk} for Quote #{self.quotation_id} - {self.file_name}"
