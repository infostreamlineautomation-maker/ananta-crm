from django.conf import settings
from django.db import models
from django.utils import timezone


class Notification(models.Model):
    """A real, persisted event log — the legacy app had no notifications table
    at all and recomputed "notifications" from order state on every request
    within a rolling 28-day window. This is created by signal handlers in the
    orders/quotations apps when the relevant state actually changes, which
    also opens the door to email/WhatsApp delivery later without touching
    this model."""

    ORDER_CREATED = "order_created"
    PAYMENT_PENDING = "payment_pending"
    PAYMENT_ADVANCE = "payment_advance"
    PAYMENT_PARTIAL = "payment_partial"
    PAYMENT_RECEIVED = "payment_received"
    DELIVERY_PENDING = "delivery_pending"
    DELIVERY_IN_PROCESS = "delivery_in_process"
    DELIVERY_READY = "delivery_ready"
    DELIVERY_DELIVERED = "delivery_delivered"
    PRICE_UPDATED = "price_updated"
    CLIENT_ORDER_REQUESTED = "client_order_requested"
    ORDER_APPROVED = "order_approved"
    ORDER_REJECTED = "order_rejected"
    QUOTATION_SENT = "quotation_sent"
    QUOTATION_ACCEPTED = "quotation_accepted"
    QUOTATION_REVISION = "quotation_revision"
    QUOTATION_REJECTED = "quotation_rejected"
    EVENT_TYPE_CHOICES = [
        (ORDER_CREATED, "Order Created"),
        (PAYMENT_PENDING, "Payment Pending"),
        (PAYMENT_ADVANCE, "Advance Payment Received"),
        (PAYMENT_PARTIAL, "Partial Payment Received"),
        (PAYMENT_RECEIVED, "Payment Received"),
        (DELIVERY_PENDING, "Delivery Pending"),
        (DELIVERY_IN_PROCESS, "Delivery In Process"),
        (DELIVERY_READY, "Order Ready"),
        (DELIVERY_DELIVERED, "Order Delivered"),
        (PRICE_UPDATED, "Order Price Updated"),
        (CLIENT_ORDER_REQUESTED, "Client Order Requested"),
        (ORDER_APPROVED, "Order Approved"),
        (ORDER_REJECTED, "Order Rejected"),
        (QUOTATION_SENT, "Quotation Sent"),
        (QUOTATION_ACCEPTED, "Quotation Accepted"),
        (QUOTATION_REVISION, "Quotation Revision Requested"),
        (QUOTATION_REJECTED, "Quotation Declined"),
    ]

    AUDIENCE_STAFF = "staff"
    AUDIENCE_CLIENT = "client"
    AUDIENCE_ALL = "all"
    AUDIENCE_CHOICES = [
        (AUDIENCE_STAFF, "Staff & Admin"),
        (AUDIENCE_CLIENT, "Client Portal"),
        (AUDIENCE_ALL, "All Users"),
    ]

    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE, related_name="notifications")
    audience = models.CharField(max_length=12, choices=AUDIENCE_CHOICES, default=AUDIENCE_STAFF, db_index=True)
    event_type = models.CharField(max_length=30, choices=EVENT_TYPE_CHOICES)
    title = models.CharField(max_length=200)
    message = models.CharField(max_length=500, blank=True)
    client = models.ForeignKey(
        "clients.Client", null=True, blank=True, on_delete=models.CASCADE, related_name="notifications"
    )
    order = models.ForeignKey(
        "orders.Order", null=True, blank=True, on_delete=models.CASCADE, related_name="notifications"
    )
    quotation = models.ForeignKey(
        "quotations.Quotation", null=True, blank=True, on_delete=models.CASCADE, related_name="notifications"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["organization", "audience", "-created_at"]),
            models.Index(fields=["organization", "client", "-created_at"]),
        ]


class NotificationRead(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notification_reads")
    notification = models.ForeignKey(Notification, on_delete=models.CASCADE, related_name="reads")
    read_at = models.DateTimeField(null=True, blank=True)
    is_dismissed = models.BooleanField(default=False)

    class Meta:
        unique_together = ("user", "notification")


class InboxMessage(models.Model):
    """Two-way WhatsApp-style inbox messages per client thread (client-visible)
    or internal team channel (staff/admin only)."""

    CHANNEL_CLIENT = "client"
    CHANNEL_TEAM = "team"
    CHANNEL_CHOICES = [
        (CHANNEL_CLIENT, "Client Thread"),
        (CHANNEL_TEAM, "Internal Team Chat"),
    ]

    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE, related_name="inbox_messages")
    channel = models.CharField(max_length=16, choices=CHANNEL_CHOICES, default=CHANNEL_CLIENT, db_index=True)
    client = models.ForeignKey(
        "clients.Client", null=True, blank=True, on_delete=models.CASCADE, related_name="inbox_messages"
    )
    sender = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="sent_inbox_messages"
    )
    order = models.ForeignKey(
        "orders.Order", null=True, blank=True, on_delete=models.SET_NULL, related_name="inbox_messages"
    )
    quotation = models.ForeignKey(
        "quotations.Quotation", null=True, blank=True, on_delete=models.SET_NULL, related_name="inbox_messages"
    )
    body = models.TextField(blank=True)
    attachment = models.FileField(upload_to="inbox/attachments/", null=True, blank=True)
    attachment_name = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["created_at"]
        indexes = [
            models.Index(fields=["organization", "channel", "client", "created_at"]),
        ]


class InboxReadCursor(models.Model):
    """Lightweight O(1) read watermark per user & thread so unread counts never require
    creating N NotificationRead rows per message."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="inbox_cursors")
    organization = models.ForeignKey("organizations.Organization", on_delete=models.CASCADE)
    channel = models.CharField(max_length=16, default=InboxMessage.CHANNEL_CLIENT)
    client = models.ForeignKey("clients.Client", null=True, blank=True, on_delete=models.CASCADE)
    last_read_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = ("user", "organization", "channel", "client")
