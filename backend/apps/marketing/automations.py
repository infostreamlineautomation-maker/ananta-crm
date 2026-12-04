import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from decimal import Decimal

from django.conf import settings
from django.db import connection, connections, transaction
from django.db.models import F, Q
from django.utils import timezone
from django.utils.html import escape

from apps.accounts.models import User, UserType
from apps.clients.models import Client
from apps.notifications.models import InboxMessage, Notification
from apps.orders.models import Order
from apps.organizations.mailer import build_branded_html_email, send_organization_email
from apps.organizations.models import CommunicationLog, Organization
from apps.quotations.models import Quotation

from .models import (
    AutomationExecutionLog,
    AutomationRule,
    CampaignRecipient,
    MarketingLead,
    MarketingSuppression,
)
from .services import html_to_plain_text, render_personalized_html

logger = logging.getLogger(__name__)

_EVENT_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="crm-autoreply")

STARTER_RULE_PRESETS = [
    {
        "key": "pending_payment",
        "name": "Pending Payment Reminder (Due Amount)",
        "description": "Remind clients automatically when an approved order has an unpaid balance after 3 days (repeats every 5 days, max 3 times).",
        "trigger_type": AutomationRule.TRIGGER_PENDING_PAYMENT,
        "send_email": True,
        "send_whatsapp": True,
        "send_portal_inbox": True,
        "notify_admin": False,
        "email_subject": "Payment Reminder: {order_no} — Balance {due_amount}",
        "email_body": (
            "<p>Dear {client_name},</p>"
            "<p>This is a friendly reminder regarding your order <strong>{order_no}</strong> ({project_title}).</p>"
            "<p><strong>Order Total:</strong> {grand_total}<br>"
            "<strong>Paid:</strong> {paid_amount}<br>"
            "<strong>Pending Balance Due:</strong> {due_amount}</p>"
            "<p>You can view your invoice and status anytime in your Client Portal.</p>"
        ),
        "whatsapp_message": (
            "Hello {client_name}, friendly reminder from {org_name}: "
            "Order *{order_no}* ({project_title}) has a pending balance of *{due_amount}* "
            "(Total: {grand_total}). Track details here: {portal_url}"
        ),
        "conditions": {
            "trigger_delay_days": 3,
            "repeat_interval_days": 5,
            "max_attempts": 3,
            "min_due_amount": 1,
            "respect_business_hours": True,
        },
    },
    {
        "key": "order_ready",
        "name": "Order Ready Auto-Reply (Email + WhatsApp)",
        "description": "Notify client immediately on Email & WhatsApp when order delivery status changes to Ready.",
        "trigger_type": AutomationRule.TRIGGER_ORDER_READY,
        "send_email": True,
        "send_whatsapp": True,
        "send_portal_inbox": False,
        "notify_admin": False,
        "email_subject": "Your Order {order_no} is Ready for Dispatch!",
        "email_body": (
            "<p>Dear {client_name},</p>"
            "<p>Great news! Your order <strong>{order_no}</strong> ({project_title}) is now <strong>Ready</strong> for dispatch/pickup.</p>"
            "<p>Pending balance (if any): <strong>{due_amount}</strong>.</p>"
        ),
        "whatsapp_message": (
            "Hello {client_name}, great news from {org_name}! Your order *{order_no}* ({project_title}) "
            "is now *Ready* for dispatch/pickup. Pending balance: {due_amount}. Track: {portal_url}"
        ),
        "conditions": {"respect_business_hours": False},
    },
    {
        "key": "order_delivered",
        "name": "Order Delivered Follow-Up & Feedback",
        "description": "Send automated thank-you & reorder link on Email & WhatsApp when an order is marked Delivered.",
        "trigger_type": AutomationRule.TRIGGER_ORDER_DELIVERED,
        "send_email": True,
        "send_whatsapp": True,
        "send_portal_inbox": False,
        "notify_admin": False,
        "email_subject": "Order {order_no} Delivered — Thank You from {org_name}",
        "email_body": (
            "<p>Dear {client_name},</p>"
            "<p>Your order <strong>{order_no}</strong> ({project_title}) has been marked <strong>Delivered</strong>.</p>"
            "<p>Thank you for choosing {org_name}! Reply to this message anytime for reorders or support.</p>"
        ),
        "whatsapp_message": (
            "Hello {client_name}, your order *{order_no}* from {org_name} has been delivered! "
            "Thank you for your business — message us anytime if you need anything else."
        ),
        "conditions": {"respect_business_hours": False},
    },
    {
        "key": "deliverable_overdue",
        "name": "Deliverables In-Process / Overdue Alert",
        "description": "Alert internal admin & optionally remind when an active order remains Pending or In Process beyond 7 days.",
        "trigger_type": AutomationRule.TRIGGER_DELIVERABLE_OVERDUE,
        "send_email": False,
        "send_whatsapp": False,
        "send_portal_inbox": False,
        "notify_admin": True,
        "email_subject": "Deliverable Follow-Up Needed: {order_no}",
        "email_body": (
            "<p>Order <strong>{order_no}</strong> for <strong>{client_name}</strong> "
            "is still in status <strong>{delivery_status}</strong>.</p>"
        ),
        "whatsapp_message": (
            "Update from {org_name}: Your order *{order_no}* ({project_title}) is currently in *{delivery_status}*. "
            "View progress: {portal_url}"
        ),
        "conditions": {
            "trigger_delay_days": 7,
            "repeat_interval_days": 7,
            "max_attempts": 2,
            "respect_business_hours": True,
        },
    },
    {
        "key": "quotation_followup",
        "name": "Quotation Follow-Up Reminder",
        "description": "Follow up automatically on sent quotations with no client response after 4 days.",
        "trigger_type": AutomationRule.TRIGGER_QUOTATION_FOLLOWUP,
        "send_email": True,
        "send_whatsapp": True,
        "send_portal_inbox": True,
        "notify_admin": False,
        "email_subject": "Following up on Quotation {quote_no} from {org_name}",
        "email_body": (
            "<p>Dear {client_name},</p>"
            "<p>We wanted to follow up on quotation <strong>{quote_no}</strong> ({grand_total}) sent recently.</p>"
            "<p>Please let us know if you would like any revisions or are ready to approve in the portal.</p>"
        ),
        "whatsapp_message": (
            "Hello {client_name}, checking in regarding quotation *{quote_no}* ({grand_total}) from {org_name}. "
            "View/approve anytime here: {portal_url}"
        ),
        "conditions": {
            "trigger_delay_days": 4,
            "repeat_interval_days": 7,
            "max_attempts": 2,
            "respect_business_hours": True,
        },
    },
    {
        "key": "marketing_high_intent",
        "name": "Marketing Hot Lead Follow-Up (Clicked / Opened 3x)",
        "description": "Automatically send a personal follow-up email & notify sales when a marketing contact clicks a link or opens an email 3+ times.",
        "trigger_type": AutomationRule.TRIGGER_MARKETING_HIGH_INTENT,
        "send_email": True,
        "send_whatsapp": False,
        "send_portal_inbox": False,
        "notify_admin": True,
        "email_subject": "Quick follow-up from {org_name}",
        "email_body": (
            "<p>Hello {client_name},</p>"
            "<p>Hope you found our recent packaging &amp; printing catalog helpful! "
            "Would you like samples or a custom quote for <strong>{company_name}</strong>?</p>"
        ),
        "whatsapp_message": (
            "Hello {client_name}, thanks for checking out {org_name}! Reply here if you'd like pricing or samples."
        ),
        "conditions": {"respect_business_hours": False},
    },
    {
        "key": "whatsapp_inbound_keyword",
        "name": "WhatsApp Instant Auto-Reply (Status / Balance / Greeting)",
        "description": "Reply automatically on WhatsApp when a customer messages keywords like 'status', 'payment', 'balance', 'quote', or 'hi'.",
        "trigger_type": AutomationRule.TRIGGER_WHATSAPP_KEYWORD,
        "send_email": False,
        "send_whatsapp": True,
        "send_portal_inbox": False,
        "notify_admin": True,
        "email_subject": "",
        "email_body": "",
        "whatsapp_message": (
            "Hello {client_name}, thanks for messaging {org_name}! "
            "Your latest order *{order_no}* is *{delivery_status}* (Pending balance: *{due_amount}*). "
            "Portal: {portal_url} — Our team will reply shortly if you need more help."
        ),
        "conditions": {"keywords": ["hi", "hello", "status", "order", "payment", "balance", "price", "quote"]},
    },
]


def _within_business_hours(org: Organization, now_dt=None) -> bool:
    local_now = timezone.localtime(now_dt or timezone.now())
    try:
        sh, sm = [int(x) for x in (org.automation_business_hours_start or "09:30").split(":")]
        eh, em = [int(x) for x in (org.automation_business_hours_end or "19:30").split(":")]
        cur_m = local_now.hour * 60 + local_now.minute
        return (sh * 60 + sm) <= cur_m <= (eh * 60 + em)
    except Exception:
        return True


def normalize_phone_digits(org: Organization, raw_phone: str) -> str:
    digits = re.sub(r"\D+", "", raw_phone or "")
    if not digits:
        return ""
    if len(digits) == 10:
        cc = re.sub(r"\D+", "", getattr(org, "whatsapp_default_country_code", "") or "91") or "91"
        return f"{cc}{digits}"
    return digits.lstrip("0")


def build_whatsapp_web_url(org: Organization, phone: str, text: str) -> str:
    digits = normalize_phone_digits(org, phone)
    if not digits:
        return ""
    return f"https://wa.me/{digits}?text={urllib.parse.quote(text or '')}"


def render_automation_text(raw: str, ctx: dict) -> str:
    out = raw or ""
    for key, val in ctx.items():
        token = "{" + key + "}"
        if token in out:
            out = out.replace(token, str(val if val is not None else ""))
    return out


def dispatch_whatsapp_message(
    *,
    org: Organization,
    phone: str,
    message_text: str,
    meta_template_name: str = "",
    client=None,
    order=None,
    quotation=None,
    user=None,
) -> tuple[str, str, str, str]:
    """Send automated WhatsApp via Meta Cloud API / Custom Gateway or generate 1-click fallback URL.
    Returns (status, provider_msg_id, launch_url, error_message)."""
    digits = normalize_phone_digits(org, phone)
    if not digits:
        return AutomationExecutionLog.STATUS_SKIPPED, "", "", "No valid phone number for WhatsApp."

    launch_url = f"https://wa.me/{digits}?text={urllib.parse.quote(message_text)}"
    provider = getattr(org, "whatsapp_provider", Organization.WHATSAPP_MANUAL)

    if provider == Organization.WHATSAPP_META_CLOUD and org.whatsapp_phone_number_id and org.whatsapp_access_token:
        api_url = f"https://graph.facebook.com/v20.0/{org.whatsapp_phone_number_id.strip()}/messages"
        if meta_template_name.strip():
            payload = {
                "messaging_product": "whatsapp",
                "to": digits,
                "type": "template",
                "template": {
                    "name": meta_template_name.strip(),
                    "language": {"code": "en"},
                },
            }
        else:
            payload = {
                "messaging_product": "whatsapp",
                "recipient_type": "individual",
                "to": digits,
                "type": "text",
                "text": {"preview_url": True, "body": message_text[:4000]},
            }

        req = urllib.request.Request(
            api_url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {org.whatsapp_access_token.strip()}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                body = json.loads(resp.read().decode("utf-8", errors="replace"))
                msg_id = (body.get("messages") or [{}])[0].get("id", "")
                CommunicationLog.objects.create(
                    organization=org,
                    client=client,
                    order=order,
                    quotation=quotation,
                    channel="whatsapp",
                    recipient=digits,
                    subject="Automated WhatsApp",
                    message=message_text,
                    status="sent",
                    sent_by=user,
                )
                return AutomationExecutionLog.STATUS_SENT, msg_id, launch_url, ""
        except Exception as exc:
            err_msg = str(exc)
            if isinstance(exc, urllib.error.HTTPError):
                try:
                    err_msg = exc.read().decode("utf-8", errors="replace")[:500]
                except Exception:
                    pass
            CommunicationLog.objects.create(
                organization=org,
                client=client,
                order=order,
                quotation=quotation,
                channel="whatsapp",
                recipient=digits,
                subject="Automated WhatsApp",
                message=message_text,
                status="failed",
                error_message=err_msg,
                sent_by=user,
            )
            return AutomationExecutionLog.STATUS_FAILED, "", launch_url, err_msg

    if provider == Organization.WHATSAPP_WEBHOOK and org.whatsapp_custom_endpoint:
        headers = {"Content-Type": "application/json"}
        if org.whatsapp_custom_api_key:
            headers["Authorization"] = f"Bearer {org.whatsapp_custom_api_key.strip()}"
        payload = {
            "to": digits,
            "message": message_text,
            "template_name": meta_template_name.strip(),
            "organization_slug": org.slug,
        }
        req = urllib.request.Request(
            org.whatsapp_custom_endpoint.strip(),
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                raw_resp = resp.read().decode("utf-8", errors="replace")
                msg_id = ""
                try:
                    msg_id = str(json.loads(raw_resp).get("id") or "")
                except Exception:
                    pass
                CommunicationLog.objects.create(
                    organization=org,
                    client=client,
                    order=order,
                    quotation=quotation,
                    channel="whatsapp",
                    recipient=digits,
                    subject="Automated WhatsApp Gateway",
                    message=message_text,
                    status="sent",
                    sent_by=user,
                )
                return AutomationExecutionLog.STATUS_SENT, msg_id, launch_url, ""
        except Exception as exc:
            err_msg = str(exc)[:500]
            return AutomationExecutionLog.STATUS_FAILED, "", launch_url, err_msg

    # Safe hybrid fallback when API credentials are not configured yet
    return AutomationExecutionLog.STATUS_QUEUED_MANUAL, "", launch_url, ""


def _order_context(org: Organization, order: Order) -> dict:
    portal_base = getattr(settings, "PUBLIC_FRONTEND_URL", "https://crm.meewaindustries.com")
    due = order.due_amount
    curr = order.currency_code or org.default_currency_code or "INR"
    return {
        "org_name": org.name,
        "client_name": order.client.client_name if order.client_id else "Client",
        "company_name": (order.client.company.company_name if (order.client_id and order.client.company_id) else ""),
        "order_no": order.order_no,
        "project_title": order.project_title or order.order_no,
        "quote_no": "",
        "grand_total": f"{curr} {order.grand_total}",
        "paid_amount": f"{curr} {order.paid_amount}",
        "due_amount": f"{curr} {due}",
        "delivery_status": order.get_delivery_status_display(),
        "approval_status": order.get_approval_status_display(),
        "portal_url": f"{portal_base}/orders/{order.id}",
    }


def _quotation_context(org: Organization, quote: Quotation) -> dict:
    portal_base = getattr(settings, "PUBLIC_FRONTEND_URL", "https://crm.meewaindustries.com")
    curr = quote.currency_code or org.default_currency_code or "INR"
    client_name = quote.client.client_name if quote.client_id else (quote.to_name or "Client")
    return {
        "org_name": org.name,
        "client_name": client_name,
        "company_name": (quote.client.company.company_name if (quote.client_id and quote.client.company_id) else ""),
        "order_no": "",
        "project_title": quote.subject or quote.quotation_no,
        "quote_no": quote.quotation_no,
        "grand_total": f"{curr} {quote.grand_total}",
        "paid_amount": f"{curr} 0.00",
        "due_amount": f"{curr} {quote.grand_total}",
        "delivery_status": quote.get_status_display(),
        "approval_status": quote.get_status_display(),
        "portal_url": f"{portal_base}/quotations/{quote.id}",
    }


def find_matching_targets(rule: AutomationRule, now_ts=None) -> list[dict]:
    """Identify matching CRM entities for scheduled triggers (shared by Dry-Run Preview and Cron Runner)."""
    now_ts = now_ts or timezone.now()
    org = rule.organization
    cond = rule.conditions or {}
    delay_days = float(cond.get("trigger_delay_days", 3) or 0)
    cutoff_dt = now_ts - timedelta(days=delay_days)
    targets: list[dict] = []

    if rule.trigger_type == AutomationRule.TRIGGER_PENDING_PAYMENT:
        min_due = Decimal(str(cond.get("min_due_amount", 1) or 0))
        qs = (
            Order.objects.filter(
                organization=org,
                approval_status=Order.APPROVAL_APPROVED,
                grand_total__gt=F("paid_amount"),
                created_at__lte=cutoff_dt,
            )
            .select_related("client", "client__company")
            .order_by("created_at")[:100]
        )
        for o in qs:
            if o.due_amount < min_due:
                continue
            targets.append({
                "target_type": "order",
                "target_id": o.id,
                "label": f"{o.order_no} — {o.client.client_name} (Due {o.currency_code} {o.due_amount})",
                "client": o.client,
                "order": o,
                "quotation": None,
                "email": (o.client.email or "").strip(),
                "phone": (o.client.phone or "").strip(),
                "ctx": _order_context(org, o),
            })

    elif rule.trigger_type == AutomationRule.TRIGGER_DELIVERABLE_OVERDUE:
        qs = (
            Order.objects.filter(
                organization=org,
                approval_status=Order.APPROVAL_APPROVED,
                delivery_status__in=[Order.PENDING, Order.IN_PROCESS],
                created_at__lte=cutoff_dt,
            )
            .select_related("client", "client__company")
            .order_by("created_at")[:100]
        )
        for o in qs:
            targets.append({
                "target_type": "order",
                "target_id": o.id,
                "label": f"{o.order_no} — {o.client.client_name} ({o.get_delivery_status_display()})",
                "client": o.client,
                "order": o,
                "quotation": None,
                "email": (o.client.email or "").strip(),
                "phone": (o.client.phone or "").strip(),
                "ctx": _order_context(org, o),
            })

    elif rule.trigger_type == AutomationRule.TRIGGER_QUOTATION_FOLLOWUP:
        qs = (
            Quotation.objects.filter(
                organization=org,
                is_deleted=False,
                status=Quotation.SENT,
                updated_at__lte=cutoff_dt,
            )
            .select_related("client", "client__company")
            .order_by("updated_at")[:100]
        )
        for q in qs:
            c_email = (q.client.email if q.client_id else "") or ""
            c_phone = (q.client.phone if q.client_id else "") or ""
            c_name = q.client.client_name if q.client_id else (q.to_name or "Client")
            targets.append({
                "target_type": "quotation",
                "target_id": q.id,
                "label": f"{q.quotation_no} — {c_name} ({q.currency_code} {q.grand_total})",
                "client": q.client,
                "order": None,
                "quotation": q,
                "email": c_email.strip(),
                "phone": c_phone.strip(),
                "ctx": _quotation_context(org, q),
            })

    elif rule.trigger_type == AutomationRule.TRIGGER_INBOX_AUTO_REPLY:
        delay_mins = int(cond.get("delay_minutes", 15) or 15)
        msg_cutoff = now_ts - timedelta(minutes=delay_mins)
        recent_inbound = (
            InboxMessage.objects.filter(
                organization=org,
                channel=InboxMessage.CHANNEL_CLIENT,
                client__isnull=False,
                created_at__lte=msg_cutoff,
                created_at__gte=now_ts - timedelta(hours=24),
            )
            .filter(Q(sender__user_type=UserType.PORTAL_USER) | Q(sender__isnull=True, body__startswith="[WhatsApp]"))
            .select_related("client", "client__company")
            .order_by("-created_at")[:50]
        )
        seen_clients = set()
        for msg in recent_inbound:
            if msg.client_id in seen_clients:
                continue
            seen_clients.add(msg.client_id)
            has_reply = (
                InboxMessage.objects.filter(
                    organization=org,
                    channel=InboxMessage.CHANNEL_CLIENT,
                    client_id=msg.client_id,
                    created_at__gt=msg.created_at,
                )
                .exclude(sender__user_type=UserType.PORTAL_USER)
                .exclude(sender__isnull=True, body__startswith="[WhatsApp]")
                .exists()
            )
            if not has_reply:
                cl = msg.client
                targets.append({
                    "target_type": "inbox_message",
                    "target_id": msg.id,
                    "label": f"{cl.client_name} — unanswered inbox message",
                    "client": cl,
                    "order": None,
                    "quotation": None,
                    "email": (cl.email or "").strip(),
                    "phone": (cl.phone or "").strip(),
                    "ctx": {
                        "org_name": org.name,
                        "client_name": cl.client_name,
                        "company_name": cl.company.company_name if cl.company_id else "",
                        "order_no": "",
                        "quote_no": "",
                        "grand_total": "",
                        "paid_amount": "",
                        "due_amount": "",
                        "delivery_status": "",
                        "portal_url": f"{getattr(settings, 'PUBLIC_FRONTEND_URL', '')}/notifications",
                    },
                })

    return targets


def _check_idempotency(rule: AutomationRule, target_type: str, target_id: int, now_ts) -> tuple[bool, int]:
    """Return (should_run, next_attempt_number) based on max_attempts & cooldown."""
    cond = rule.conditions or {}
    max_attempts = int(cond.get("max_attempts", 1) or 1)
    logs = AutomationExecutionLog.objects.filter(
        rule=rule,
        target_type=target_type,
        target_id=target_id,
    ).order_by("-attempt_number", "-created_at")

    latest = logs.first()
    if not latest:
        return True, 1
    if latest.attempt_number >= max_attempts:
        return False, latest.attempt_number + 1
    if latest.next_eligible_at and now_ts < latest.next_eligible_at:
        return False, latest.attempt_number + 1
    return True, latest.attempt_number + 1


def execute_rule_for_target(rule: AutomationRule, target: dict, now_ts=None) -> list[AutomationExecutionLog]:
    """Execute enabled channels for a single rule+target and log idempotent records."""
    now_ts = now_ts or timezone.now()
    org = rule.organization
    cond = rule.conditions or {}
    repeat_days = float(cond.get("repeat_interval_days", 0) or 0)
    next_eligible = (now_ts + timedelta(days=repeat_days)) if repeat_days > 0 else None

    should_run, attempt_no = _check_idempotency(rule, target["target_type"], target["target_id"], now_ts)
    if not should_run:
        return []

    ctx = target["ctx"]
    client = target.get("client")
    order = target.get("order")
    quotation = target.get("quotation")
    created_logs: list[AutomationExecutionLog] = []

    # 1. Email Channel
    email = (target.get("email") or "").strip().lower()
    if rule.send_email and email:
        is_suppressed = MarketingSuppression.objects.filter(organization=org, email=email).exists()
        if is_suppressed:
            created_logs.append(
                AutomationExecutionLog.objects.create(
                    organization=org,
                    rule=rule,
                    trigger_type=rule.trigger_type,
                    channel="email",
                    target_type=target["target_type"],
                    target_id=target["target_id"],
                    recipient=email,
                    attempt_number=attempt_no,
                    status=AutomationExecutionLog.STATUS_SKIPPED,
                    error_message="Opted out in MarketingSuppression.",
                    next_eligible_at=next_eligible,
                )
            )
        elif org.smtp_host:
            subj = render_automation_text(rule.email_subject or rule.name, ctx)
            if rule.email_template_id and rule.email_template:
                raw_html = render_personalized_html(
                    rule.email_template.html_content,
                    name=ctx.get("client_name", ""),
                    company_name=ctx.get("company_name", ""),
                    org_name=org.name,
                )
                html_body = render_automation_text(raw_html, ctx)
            else:
                body_content = render_automation_text(rule.email_body or rule.description, ctx)
                html_body = build_branded_html_email(
                    org,
                    subj,
                    body_content,
                    action_url=ctx.get("portal_url") or None,
                    action_label="View Details",
                )
            plain = html_to_plain_text(html_body)
            try:
                send_organization_email(
                    org=org,
                    recipient_list=[email],
                    subject=subj,
                    html_content=html_body,
                    text_content=plain,
                    client=client,
                    order=order,
                    quotation=quotation,
                )
                created_logs.append(
                    AutomationExecutionLog.objects.create(
                        organization=org,
                        rule=rule,
                        trigger_type=rule.trigger_type,
                        channel="email",
                        target_type=target["target_type"],
                        target_id=target["target_id"],
                        recipient=email,
                        attempt_number=attempt_no,
                        status=AutomationExecutionLog.STATUS_SENT,
                        rendered_preview=subj,
                        next_eligible_at=next_eligible,
                    )
                )
            except Exception as exc:
                created_logs.append(
                    AutomationExecutionLog.objects.create(
                        organization=org,
                        rule=rule,
                        trigger_type=rule.trigger_type,
                        channel="email",
                        target_type=target["target_type"],
                        target_id=target["target_id"],
                        recipient=email,
                        attempt_number=attempt_no,
                        status=AutomationExecutionLog.STATUS_FAILED,
                        rendered_preview=subj,
                        error_message=str(exc)[:500],
                        next_eligible_at=next_eligible,
                    )
                )

    # 2. WhatsApp Channel (Meta Cloud API / Gateway / 1-Click Manual Queue Fallback)
    phone = (target.get("phone") or "").strip()
    if rule.send_whatsapp and phone and (rule.whatsapp_message or rule.whatsapp_meta_template_name):
        wa_text = render_automation_text(rule.whatsapp_message, ctx)
        st, prov_id, launch_url, err_txt = dispatch_whatsapp_message(
            org=org,
            phone=phone,
            message_text=wa_text,
            meta_template_name=rule.whatsapp_meta_template_name,
            client=client,
            order=order,
            quotation=quotation,
        )
        created_logs.append(
            AutomationExecutionLog.objects.create(
                organization=org,
                rule=rule,
                trigger_type=rule.trigger_type,
                channel="whatsapp",
                target_type=target["target_type"],
                target_id=target["target_id"],
                recipient=normalize_phone_digits(org, phone) or phone,
                attempt_number=attempt_no,
                status=st,
                provider_message_id=prov_id,
                rendered_preview=wa_text,
                whatsapp_launch_url=launch_url,
                error_message=err_txt,
                next_eligible_at=next_eligible,
            )
        )

    # 3. Portal Inbox Message Channel
    if rule.send_portal_inbox and client is not None:
        inbox_text = render_automation_text(rule.whatsapp_message or html_to_plain_text(rule.email_body or rule.name), ctx)
        InboxMessage.objects.create(
            organization=org,
            client=client,
            channel=InboxMessage.CHANNEL_CLIENT,
            sender=None,
            body=inbox_text[:2000],
            order=order,
            quotation=quotation,
        )
        created_logs.append(
            AutomationExecutionLog.objects.create(
                organization=org,
                rule=rule,
                trigger_type=rule.trigger_type,
                channel="inbox",
                target_type=target["target_type"],
                target_id=target["target_id"],
                recipient=client.client_name,
                attempt_number=attempt_no,
                status=AutomationExecutionLog.STATUS_SENT,
                rendered_preview=inbox_text[:500],
                next_eligible_at=next_eligible,
            )
        )

    # 4. Internal Admin Notification
    if rule.notify_admin:
        Notification.objects.create(
            organization=org,
            audience=Notification.AUDIENCE_STAFF,
            event_type=Notification.PAYMENT_PENDING if "payment" in rule.trigger_type else Notification.ORDER_CREATED,
            title=f"[Auto-Rule] {rule.name}",
            message=target.get("label") or render_automation_text(rule.email_subject or rule.name, ctx),
            client=client,
            order=order,
            quotation=quotation,
        )

    return created_logs


def _run_event_rules_worker(trigger_type: str, org_id: int, target_type: str, target_id: int):
    connections.close_all()
    try:
        org = Organization.objects.filter(id=org_id, automation_enabled=True).first()
        if not org:
            return
        rules = list(
            AutomationRule.objects.filter(
                organization=org,
                trigger_type=trigger_type,
                is_active=True,
            ).select_related("email_template")
        )
        if not rules:
            return

        target = None
        if target_type == "order":
            o = Order.objects.select_related("client", "client__company").filter(id=target_id, organization=org).first()
            if o and o.client_id:
                target = {
                    "target_type": "order",
                    "target_id": o.id,
                    "label": f"{o.order_no} — {o.client.client_name}",
                    "client": o.client,
                    "order": o,
                    "quotation": None,
                    "email": (o.client.email or "").strip(),
                    "phone": (o.client.phone or "").strip(),
                    "ctx": _order_context(org, o),
                }
        elif target_type == "quotation":
            q = Quotation.objects.select_related("client", "client__company").filter(id=target_id, organization=org).first()
            if q:
                target = {
                    "target_type": "quotation",
                    "target_id": q.id,
                    "label": f"{q.quotation_no}",
                    "client": q.client,
                    "order": None,
                    "quotation": q,
                    "email": (q.client.email if q.client_id else "") or "",
                    "phone": (q.client.phone if q.client_id else "") or "",
                    "ctx": _quotation_context(org, q),
                }
        elif target_type == "campaign_recipient":
            rec = CampaignRecipient.objects.select_related("campaign", "lead", "client").filter(id=target_id).first()
            if rec:
                lead = rec.lead
                phone = (lead.phone if lead else "") or (rec.client.phone if rec.client_id else "")
                target = {
                    "target_type": "campaign_recipient",
                    "target_id": rec.id,
                    "label": f"Hot Marketing Lead: {rec.email} ({rec.opened_count} opens, {rec.clicked_count} clicks)",
                    "client": rec.client,
                    "order": None,
                    "quotation": None,
                    "email": rec.email,
                    "phone": phone,
                    "ctx": {
                        "org_name": org.name,
                        "client_name": rec.name or rec.email,
                        "company_name": rec.company_name or "",
                        "order_no": "",
                        "quote_no": "",
                        "grand_total": "",
                        "paid_amount": "",
                        "due_amount": "",
                        "delivery_status": "",
                        "portal_url": getattr(settings, "PUBLIC_FRONTEND_URL", ""),
                    },
                }

        if not target:
            return
        now_ts = timezone.now()
        for rule in rules:
            cond = rule.conditions or {}
            if cond.get("respect_business_hours") and not _within_business_hours(org, now_ts):
                continue
            execute_rule_for_target(rule, target, now_ts=now_ts)
    except Exception:
        logger.exception("CRM auto-reply event worker error (%s %s:%s)", trigger_type, target_type, target_id)
    finally:
        connections.close_all()


def enqueue_crm_event_rules(trigger_type: str, org_id: int, target_type: str, target_id: int):
    """Queue event-triggered auto-replies cleanly after DB commit using bounded executor (0 HTTP lag)."""
    try:
        transaction.on_commit(
            lambda: _EVENT_EXECUTOR.submit(_run_event_rules_worker, trigger_type, org_id, target_type, target_id)
        )
    except Exception:
        _EVENT_EXECUTOR.submit(_run_event_rules_worker, trigger_type, org_id, target_type, target_id)


def _acquire_pg_advisory_lock(lock_id: int = 982451) -> bool:
    if connection.vendor != "postgresql":
        return True
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT pg_try_advisory_lock(%s)", [lock_id])
            row = cur.fetchone()
            return bool(row and row[0])
    except Exception:
        return False


def _release_pg_advisory_lock(lock_id: int = 982451):
    if connection.vendor != "postgresql":
        return
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT pg_advisory_unlock(%s)", [lock_id])
    except Exception:
        pass


def run_due_automations(*, org_id: int | None = None, rule_id: int | None = None, dry_run: bool = False) -> dict:
    """Evaluate scheduled automation rules once across eligible orgs (guarded against overlapping cron ticks)."""
    if not dry_run and not _acquire_pg_advisory_lock():
        return {"skipped_locked": True, "rules_evaluated": 0, "dispatched": 0}

    now_ts = timezone.now()
    summary = {"rules_evaluated": 0, "matched": 0, "dispatched": 0, "queued_manual": 0, "failed": 0, "previews": []}
    try:
        qs = AutomationRule.objects.select_related("organization", "email_template").filter(
            trigger_type__in=[
                AutomationRule.TRIGGER_PENDING_PAYMENT,
                AutomationRule.TRIGGER_DELIVERABLE_OVERDUE,
                AutomationRule.TRIGGER_QUOTATION_FOLLOWUP,
                AutomationRule.TRIGGER_INBOX_AUTO_REPLY,
            ]
        )
        if rule_id:
            qs = qs.filter(id=rule_id)
        else:
            qs = qs.filter(is_active=True, organization__automation_enabled=True)
        if org_id:
            qs = qs.filter(organization_id=org_id)

        for rule in qs:
            org = rule.organization
            cond = rule.conditions or {}
            if not dry_run and cond.get("respect_business_hours", True) and not _within_business_hours(org, now_ts):
                continue
            summary["rules_evaluated"] += 1
            targets = find_matching_targets(rule, now_ts=now_ts)
            for tgt in targets:
                ok_run, attempt_no = _check_idempotency(rule, tgt["target_type"], tgt["target_id"], now_ts)
                if not ok_run:
                    continue
                summary["matched"] += 1
                if dry_run:
                    summary["previews"].append({
                        "rule_id": rule.id,
                        "rule_name": rule.name,
                        "target_type": tgt["target_type"],
                        "target_id": tgt["target_id"],
                        "label": tgt["label"],
                        "email": tgt["email"],
                        "phone": tgt["phone"],
                        "attempt_number": attempt_no,
                    })
                else:
                    logs = execute_rule_for_target(rule, tgt, now_ts=now_ts)
                    for lg in logs:
                        if lg.status == AutomationExecutionLog.STATUS_SENT:
                            summary["dispatched"] += 1
                        elif lg.status == AutomationExecutionLog.STATUS_QUEUED_MANUAL:
                            summary["queued_manual"] += 1
                        elif lg.status == AutomationExecutionLog.STATUS_FAILED:
                            summary["failed"] += 1
    finally:
        if not dry_run:
            _release_pg_advisory_lock()

    return summary


def handle_inbound_whatsapp_webhook(org: Organization, payload: dict) -> dict:
    """Process Meta WhatsApp Cloud API or custom webhook inbound messages & send live CRM auto-reply."""
    incoming_items = []

    # Format 1: Official Meta Cloud API webhook payload
    if isinstance(payload.get("entry"), list):
        for entry in payload.get("entry", []):
            for ch in entry.get("changes", []):
                val = ch.get("value") or {}
                contacts_map = {
                    c.get("wa_id"): (c.get("profile") or {}).get("name", "")
                    for c in (val.get("contacts") or [])
                }
                for msg in (val.get("messages") or []):
                    sender_wa = msg.get("from", "")
                    msg_type = msg.get("type", "")
                    body = ""
                    if msg_type == "text":
                        body = (msg.get("text") or {}).get("body", "")
                    elif msg_type == "button":
                        body = (msg.get("button") or {}).get("text", "")
                    elif msg_type == "interactive":
                        inter = msg.get("interactive") or {}
                        body = (inter.get("button_reply") or inter.get("list_reply") or {}).get("title", "")
                    if sender_wa and body:
                        incoming_items.append({"from": sender_wa, "text": body, "name": contacts_map.get(sender_wa, "")})
    # Format 2: Generic / custom webhook JSON { from, text, name }
    elif payload.get("from") and payload.get("text"):
        incoming_items.append({
            "from": str(payload.get("from")),
            "text": str(payload.get("text")),
            "name": str(payload.get("name") or ""),
        })

    if not incoming_items:
        return {"processed": 0, "replies": 0}

    rules = list(
        AutomationRule.objects.filter(
            organization=org,
            trigger_type=AutomationRule.TRIGGER_WHATSAPP_KEYWORD,
            is_active=True,
        )
    )

    replies_sent = 0
    for inc in incoming_items:
        digits = re.sub(r"\D+", "", inc["from"])
        tail10 = digits[-10:] if len(digits) >= 10 else digits
        client = None
        if tail10:
            client = Client.objects.filter(
                organization=org, is_deleted=False, phone__icontains=tail10
            ).select_related("company").first()

        latest_order = (
            Order.objects.filter(organization=org, client=client).order_by("-date", "-id").first()
            if client
            else None
        )

        # Log incoming WhatsApp message into CommunicationLog & Client Portal Inbox if client matched
        CommunicationLog.objects.create(
            organization=org,
            client=client,
            order=latest_order,
            channel="whatsapp",
            recipient=digits,
            subject="Inbound WhatsApp Message",
            message=inc["text"][:2000],
            status="logged",
        )
        if client:
            portal_sender = User.objects.filter(linked_client=client, user_type=UserType.PORTAL_USER).first()
            InboxMessage.objects.create(
                organization=org,
                client=client,
                channel=InboxMessage.CHANNEL_CLIENT,
                sender=portal_sender,
                body=f"[WhatsApp] {inc['text'][:1800]}",
                order=latest_order,
            )

        if not org.automation_enabled or not rules:
            continue

        msg_lower = inc["text"].lower()
        for rule in rules:
            kws = [str(k).strip().lower() for k in (rule.conditions or {}).get("keywords", []) if str(k).strip()]
            if kws and "*" not in kws and not any(k in msg_lower for k in kws):
                continue

            if latest_order:
                ctx = _order_context(org, latest_order)
            else:
                ctx = {
                    "org_name": org.name,
                    "client_name": (client.client_name if client else None) or inc.get("name") or "Valued Partner",
                    "company_name": (client.company.company_name if (client and client.company_id) else ""),
                    "order_no": "your recent order",
                    "quote_no": "",
                    "grand_total": "",
                    "paid_amount": "",
                    "due_amount": "0",
                    "delivery_status": "in progress",
                    "portal_url": getattr(settings, "PUBLIC_FRONTEND_URL", ""),
                }

            reply_txt = render_automation_text(rule.whatsapp_message, ctx)
            st, prov_id, launch_url, err_txt = dispatch_whatsapp_message(
                org=org,
                phone=digits,
                message_text=reply_txt,
                client=client,
                order=latest_order,
            )
            AutomationExecutionLog.objects.create(
                organization=org,
                rule=rule,
                trigger_type=AutomationRule.TRIGGER_WHATSAPP_KEYWORD,
                channel="whatsapp",
                target_type="client" if client else "whatsapp_contact",
                target_id=client.id if client else 0,
                recipient=digits,
                attempt_number=1,
                status=st,
                provider_message_id=prov_id,
                rendered_preview=reply_txt,
                whatsapp_launch_url=launch_url,
                error_message=err_txt,
            )
            if st == AutomationExecutionLog.STATUS_SENT:
                replies_sent += 1
            break  # Only fire first matching keyword rule per inbound message

    return {"processed": len(incoming_items), "replies": replies_sent}
