"""Creates real Notification rows when order state actually changes — the
legacy app had no notifications table at all and recomputed "notifications"
from order state on every page load within a rolling 28-day window. This is
event-sourced instead: a row is written once, when something happens."""

from decimal import Decimal

from django.db.models.signals import post_save, pre_save
from django.dispatch import receiver

from apps.notifications.models import Notification

from .models import Order


@receiver(pre_save, sender=Order)
def _stash_previous_state(sender, instance, **kwargs):
    if instance.pk:
        try:
            previous = Order.objects.get(pk=instance.pk)
            instance._previous_delivery_status = previous.delivery_status
            instance._previous_payment_status = previous.payment_status
            instance._previous_grand_total = previous.grand_total
            instance._previous_approval_status = previous.approval_status
        except Order.DoesNotExist:
            instance._previous_delivery_status = None
            instance._previous_payment_status = None
            instance._previous_grand_total = None
            instance._previous_approval_status = None
    else:
        instance._previous_delivery_status = None
        instance._previous_payment_status = None
        instance._previous_grand_total = None
        instance._previous_approval_status = None


@receiver(post_save, sender=Order)
def _notify_on_order_change(sender, instance, created, **kwargs):
    # Order-created notifications are fired explicitly by OrderSerializer.create()
    # once totals are computed (items don't exist yet at the instant this row is
    # first inserted, so grand_total isn't final here) — this handler only
    # covers status & pricing changes on an existing approved order.
    if created or instance.approval_status != Order.APPROVAL_APPROVED:
        return

    client_name = instance.client.client_name if instance.client else "Client"

    prev_payment = getattr(instance, "_previous_payment_status", None)
    if prev_payment and prev_payment != instance.payment_status:
        if instance.payment_status == Order.PAYMENT_PAID:
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_STAFF,
                event_type=Notification.PAYMENT_RECEIVED,
                title=f"Payment received for {instance.order_no}",
                message=client_name,
                client=instance.client,
                order=instance,
            )
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_CLIENT,
                event_type=Notification.PAYMENT_RECEIVED,
                title=f"Payment Confirmed — {instance.order_no}",
                message=f"Full payment received ({instance.currency_code} {instance.grand_total:,.2f}). Thank you!",
                client=instance.client,
                order=instance,
            )
        elif instance.payment_status in (Order.PAYMENT_ADVANCE, Order.PAYMENT_PARTIAL):
            due_val = max((instance.grand_total or Decimal("0")) - (instance.paid_amount or Decimal("0")), Decimal("0"))
            ev = Notification.PAYMENT_ADVANCE if instance.payment_status == Order.PAYMENT_ADVANCE else Notification.PAYMENT_PARTIAL
            label = "Advance" if instance.payment_status == Order.PAYMENT_ADVANCE else "Partial"
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_CLIENT,
                event_type=ev,
                title=f"{label} Payment Recorded — {instance.order_no}",
                message=f"Received {instance.currency_code} {(instance.paid_amount or Decimal('0')):,.2f} (Balance due: {instance.currency_code} {due_val:,.2f}).",
                client=instance.client,
                order=instance,
            )

    prev_delivery = getattr(instance, "_previous_delivery_status", None)
    if prev_delivery and prev_delivery != instance.delivery_status:
        if instance.delivery_status == Order.IN_PROCESS:
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_STAFF,
                event_type=Notification.DELIVERY_IN_PROCESS,
                title=f"{instance.order_no} delivery is now In Process",
                message=client_name,
                client=instance.client,
                order=instance,
            )
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_CLIENT,
                event_type=Notification.DELIVERY_IN_PROCESS,
                title=f"Order {instance.order_no} In Production",
                message="Your order is now in production. Reply in Inbox if you have any instructions.",
                client=instance.client,
                order=instance,
            )
        elif instance.delivery_status == Order.READY:
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_STAFF,
                event_type=Notification.DELIVERY_READY,
                title=f"{instance.order_no} delivery is now Ready",
                message=client_name,
                client=instance.client,
                order=instance,
            )
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_CLIENT,
                event_type=Notification.DELIVERY_READY,
                title=f"Order {instance.order_no} Ready",
                message="Your order is ready for dispatch / pickup!",
                client=instance.client,
                order=instance,
            )
            try:
                from apps.marketing.automations import enqueue_crm_event_rules
                enqueue_crm_event_rules("order_ready", instance.organization_id, "order", instance.id)
            except Exception:
                pass
        elif instance.delivery_status == Order.DELIVERED:
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_CLIENT,
                event_type=Notification.DELIVERY_DELIVERED,
                title=f"Order {instance.order_no} Delivered",
                message="Your order has been delivered. Message us in Inbox if you need anything else!",
                client=instance.client,
                order=instance,
            )
            try:
                from apps.marketing.automations import enqueue_crm_event_rules
                enqueue_crm_event_rules("order_delivered", instance.organization_id, "order", instance.id)
            except Exception:
                pass
        elif instance.delivery_status == Order.PENDING:
            Notification.objects.create(
                organization=instance.organization,
                audience=Notification.AUDIENCE_STAFF,
                event_type=Notification.DELIVERY_PENDING,
                title=f"{instance.order_no} delivery is now Pending",
                message=client_name,
                client=instance.client,
                order=instance,
            )

    prev_approval = getattr(instance, "_previous_approval_status", None)
    prev_total = getattr(instance, "_previous_grand_total", None)
    cur_total = instance.grand_total or Decimal("0")
    if (
        prev_approval == Order.APPROVAL_APPROVED
        and prev_total is not None
        and cur_total > Decimal("0")
        and abs(cur_total - prev_total) > Decimal("0.01")
    ):
        Notification.objects.create(
            organization=instance.organization,
            audience=Notification.AUDIENCE_CLIENT,
            event_type=Notification.PRICE_UPDATED,
            title=f"Order Amount Updated — {instance.order_no}",
            message=f"Updated order total is {instance.currency_code} {cur_total:,.2f}. Reply in Inbox if you want to convey anything to our team.",
            client=instance.client,
            order=instance,
        )
