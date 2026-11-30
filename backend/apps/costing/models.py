from django.db import models

from apps.core.models import AuditedModel, SoftDeleteModel


class Costing(AuditedModel, SoftDeleteModel):
    """Supplier-cost vs client-rate margin calculator. Fixed from the legacy
    version to hold real FKs instead of free-text names matched at save time —
    the API layer still supports picking-or-creating a supplier/product/client
    inline (the "fast-track" UX pattern the legacy app used), it just resolves
    to a real row before saving here instead of after."""

    organization = models.ForeignKey("organizations.Organization", on_delete=models.PROTECT, related_name="costings")
    costing_date = models.DateField()
    project = models.ForeignKey(
        "projects.Project", null=True, blank=True, on_delete=models.SET_NULL, related_name="costings"
    )
    supplier = models.ForeignKey(
        "suppliers.Supplier", null=True, blank=True, on_delete=models.PROTECT, related_name="costings"
    )
    suppliers = models.ManyToManyField("suppliers.Supplier", blank=True, related_name="multi_costings")
    product = models.ForeignKey("catalog.Product", null=True, blank=True, on_delete=models.SET_NULL, related_name="costings")
    client = models.ForeignKey("clients.Client", on_delete=models.PROTECT, related_name="costings")
    file = models.FileField(upload_to="costings/files/", null=True, blank=True)
    file_name = models.CharField(max_length=255, blank=True)
    description = models.TextField(blank=True)
    columns_config = models.JSONField(
        default=list,
        blank=True,
        help_text="Extra custom columns beyond supplier_rate/quantity/client_rate, e.g. "
        '[{"key": "custom_wastage", "label": "Wastage %"}]. Values live per-item in '
        "CostingItem.extra_data under the same key.",
    )

    class Meta:
        ordering = ["-costing_date", "-id"]
        verbose_name_plural = "costings"

    def __str__(self):
        return f"Costing #{self.pk} — {self.client.client_name}"

    @property
    def supplier_cost(self):
        return sum((item.supplier_rate * item.quantity for item in self.items.all()), 0)

    @property
    def client_revenue(self):
        return sum((item.client_rate * item.quantity for item in self.items.all()), 0)

    @property
    def profit(self):
        return self.client_revenue - self.supplier_cost

    @property
    def profit_percent(self):
        cost = self.supplier_cost
        return (self.profit / cost * 100) if cost else 0


class CostingItem(models.Model):
    costing = models.ForeignKey(Costing, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey("catalog.Product", null=True, blank=True, on_delete=models.SET_NULL, related_name="costing_items")
    product_name = models.CharField(max_length=255, blank=True)
    description = models.TextField(blank=True)
    supplier_rate = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    quantity = models.DecimalField(max_digits=10, decimal_places=2, default=1)
    client_rate = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    extra_data = models.JSONField(default=dict, blank=True, help_text="Values for Costing.columns_config keys.")
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]

    @property
    def profit(self):
        return (self.client_rate - self.supplier_rate) * self.quantity


class CostingFile(models.Model):
    CATEGORY_CATALOGUE = "catalogue"
    CATEGORY_RATE_LIST = "rate_list"
    CATEGORY_CHOICES = [
        (CATEGORY_CATALOGUE, "Catalogue"),
        (CATEGORY_RATE_LIST, "Rate List"),
    ]

    costing = models.ForeignKey(Costing, on_delete=models.CASCADE, related_name="files")
    file = models.FileField(upload_to="costings/files/")
    file_name = models.CharField(max_length=255, blank=True)
    file_size = models.PositiveIntegerField(null=True, blank=True)
    category = models.CharField(max_length=50, choices=CATEGORY_CHOICES, default=CATEGORY_CATALOGUE)
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"File #{self.pk} ({self.category}) for Costing #{self.costing_id} - {self.file_name}"

