from datetime import date, datetime, time, timedelta

from django.db.models import Count
from django.db.models.functions import TruncDate
from django.utils import timezone

from .models import (
    AutomationExecutionLog,
    AutomationRule,
    CampaignRecipient,
    EmailTemplate,
    EmailTrackingEvent,
    MarketingCampaign,
    MarketingLead,
    MarketingSuppression,
)
from .serializers import MarketingCampaignSerializer, MarketingLeadSerializer
from .services import get_org_smtp_summary

TRIGGER_LABELS = dict(AutomationRule.TRIGGER_CHOICES)


def parse_dashboard_range(date_from_str: str | None, date_to_str: str | None) -> tuple[date, date]:
    today = timezone.localdate()
    default_from = today.replace(day=1)

    def _parse(val: str | None, fallback: date) -> date:
        if not val:
            return fallback
        try:
            return datetime.strptime(val.strip()[:10], "%Y-%m-%d").date()
        except ValueError:
            return fallback

    d_from = _parse(date_from_str, default_from)
    d_to = _parse(date_to_str, today)
    if d_from > d_to:
        d_from, d_to = d_to, d_from
    return d_from, d_to


def build_marketing_dashboard(org, date_from_str: str | None = None, date_to_str: str | None = None) -> dict:
    """Single aggregated zero-lag payload for the Marketing section dashboard."""
    d_from, d_to = parse_dashboard_range(date_from_str, date_to_str)
    tz = timezone.get_current_timezone()
    start_dt = timezone.make_aware(datetime.combine(d_from, time.min), tz)
    end_dt = timezone.make_aware(datetime.combine(d_to, time.max), tz)

    # 1. System readiness
    smtp_summary = get_org_smtp_summary(org)
    templates_count = EmailTemplate.objects.filter(organization=org, is_active=True).count()
    rule_counts = (
        AutomationRule.objects.filter(organization=org)
        .values("is_active")
        .annotate(c=Count("id"))
    )
    active_rules = 0
    paused_rules = 0
    for row in rule_counts:
        if row["is_active"]:
            active_rules = row["c"]
        else:
            paused_rules = row["c"]

    pending_manual_wa = AutomationExecutionLog.objects.filter(
        organization=org,
        channel="whatsapp",
        status=AutomationExecutionLog.STATUS_QUEUED_MANUAL,
    ).count()

    # 2. Email dispatch KPIs + daily sent trend in range (single TruncDate query)
    sent_by_day = {
        r["day"]: r["c"]
        for r in CampaignRecipient.objects.filter(
            campaign__organization=org,
            status=CampaignRecipient.STATUS_SENT,
            sent_at__range=(start_dt, end_dt),
        )
        .annotate(day=TruncDate("sent_at"))
        .values("day")
        .annotate(c=Count("id"))
    }
    campaign_sent = sum(sent_by_day.values())

    rec_created_rows = {
        r["status"]: r["c"]
        for r in CampaignRecipient.objects.filter(
            campaign__organization=org,
            campaign__created_at__range=(start_dt, end_dt),
        )
        .values("status")
        .annotate(c=Count("id"))
    }
    campaign_failed = rec_created_rows.get(CampaignRecipient.STATUS_FAILED, 0)
    targeted_in_range = sum(rec_created_rows.values())

    auto_logs_range = AutomationExecutionLog.objects.filter(
        organization=org,
        created_at__range=(start_dt, end_dt),
    )
    auto_channel_rows = {
        (r["channel"], r["status"]): r["c"]
        for r in auto_logs_range.values("channel", "status").annotate(c=Count("id"))
    }
    auto_emails_sent = auto_channel_rows.get(("email", AutomationExecutionLog.STATUS_SENT), 0)
    auto_sent_total = sum(c for (_, st), c in auto_channel_rows.items() if st == AutomationExecutionLog.STATUS_SENT)
    auto_failed_total = sum(c for (_, st), c in auto_channel_rows.items() if st == AutomationExecutionLog.STATUS_FAILED)

    total_emails_sent = campaign_sent + auto_emails_sent
    delivery_denom = total_emails_sent + campaign_failed
    delivery_rate = round((total_emails_sent / delivery_denom) * 100.0, 1) if delivery_denom else 0.0

    # 3. Tracking events in range (totals + unique recipients in one query)
    evt_qs = EmailTrackingEvent.objects.filter(
        campaign__organization=org,
        created_at__range=(start_dt, end_dt),
    )
    evt_agg_rows = evt_qs.values("event_type").annotate(
        total=Count("id"),
        unique_rec=Count("recipient_id", distinct=True),
    )
    evt_totals = {r["event_type"]: r["total"] for r in evt_agg_rows}
    evt_uniques = {r["event_type"]: r["unique_rec"] for r in evt_agg_rows}
    total_opens = evt_totals.get(EmailTrackingEvent.OPEN, 0)
    total_clicks = evt_totals.get(EmailTrackingEvent.CLICK, 0)
    unsubscribes_in_range = evt_totals.get(EmailTrackingEvent.UNSUBSCRIBE, 0)

    unique_opens = evt_uniques.get(EmailTrackingEvent.OPEN, 0)
    unique_clicks = evt_uniques.get(EmailTrackingEvent.CLICK, 0)

    open_rate = round((unique_opens / campaign_sent) * 100.0, 1) if campaign_sent else 0.0
    click_rate = round((unique_clicks / campaign_sent) * 100.0, 1) if campaign_sent else 0.0
    ctor = round((unique_clicks / unique_opens) * 100.0, 1) if unique_opens else 0.0

    # 4. Lead book & suppression snapshots
    lead_rows = (
        MarketingLead.objects.filter(organization=org)
        .values("engagement_score")
        .annotate(c=Count("id"))
    )
    lead_scores = {r["engagement_score"]: r["c"] for r in lead_rows}
    hot_leads_count = lead_scores.get(MarketingLead.SCORE_HOT, 0)
    warm_leads_count = lead_scores.get(MarketingLead.SCORE_WARM, 0)
    cold_leads_count = lead_scores.get(MarketingLead.SCORE_COLD, 0)
    total_leads = hot_leads_count + warm_leads_count + cold_leads_count
    total_suppressed = MarketingSuppression.objects.filter(organization=org).count()

    # 5. Daily time-series trend
    evt_day_rows = (
        evt_qs.filter(event_type__in=[EmailTrackingEvent.OPEN, EmailTrackingEvent.CLICK])
        .annotate(day=TruncDate("created_at"))
        .values("day", "event_type")
        .annotate(c=Count("id"))
    )
    opens_by_day = {}
    clicks_by_day = {}
    for row in evt_day_rows:
        if row["event_type"] == EmailTrackingEvent.OPEN:
            opens_by_day[row["day"]] = row["c"]
        elif row["event_type"] == EmailTrackingEvent.CLICK:
            clicks_by_day[row["day"]] = row["c"]

    auto_by_day = {
        r["day"]: r["c"]
        for r in auto_logs_range.filter(status=AutomationExecutionLog.STATUS_SENT)
        .annotate(day=TruncDate("created_at"))
        .values("day")
        .annotate(c=Count("id"))
    }

    daily_trend = []
    span_days = min(366, (d_to - d_from).days + 1)
    iter_day = d_from
    for _ in range(span_days):
        daily_trend.append({
            "date": iter_day.isoformat(),
            "label": iter_day.strftime("%d %b"),
            "sent": sent_by_day.get(iter_day, 0),
            "opens": opens_by_day.get(iter_day, 0),
            "clicks": clicks_by_day.get(iter_day, 0),
            "auto_replies": auto_by_day.get(iter_day, 0),
        })
        iter_day += timedelta(days=1)

    # 6. Donut breakdowns (matches DonutChart StatusBreakdownItem shape)
    device_rows = {
        r["device_type"]: r["c"]
        for r in evt_qs.filter(event_type__in=[EmailTrackingEvent.OPEN, EmailTrackingEvent.CLICK])
        .values("device_type")
        .annotate(c=Count("id"))
    }

    wa_auto_count = auto_channel_rows.get(("whatsapp", AutomationExecutionLog.STATUS_SENT), 0)
    wa_queue_count = auto_channel_rows.get(("whatsapp", AutomationExecutionLog.STATUS_QUEUED_MANUAL), 0)
    inbox_auto_count = auto_channel_rows.get(("inbox", AutomationExecutionLog.STATUS_SENT), 0)

    breakdowns = {
        "lead_temperature": [
            {"status": "hot", "label": "Hot (Clicked / 3+ Opens)", "count": hot_leads_count, "amount": hot_leads_count, "color": "#E11D48"},
            {"status": "warm", "label": "Warm (Opened)", "count": warm_leads_count, "amount": warm_leads_count, "color": "#D97706"},
            {"status": "cold", "label": "Cold (Unopened)", "count": cold_leads_count, "amount": cold_leads_count, "color": "#64748B"},
            {"status": "suppressed", "label": "Opted-Out / Blocked", "count": total_suppressed, "amount": total_suppressed, "color": "#94A3B8"},
        ],
        "devices": [
            {"status": "desktop", "label": "Desktop", "count": device_rows.get(EmailTrackingEvent.DEVICE_DESKTOP, 0), "amount": device_rows.get(EmailTrackingEvent.DEVICE_DESKTOP, 0), "color": "#2563EB"},
            {"status": "mobile", "label": "Mobile", "count": device_rows.get(EmailTrackingEvent.DEVICE_MOBILE, 0), "amount": device_rows.get(EmailTrackingEvent.DEVICE_MOBILE, 0), "color": "#10B981"},
            {"status": "proxy", "label": "Mail Proxy (Gmail/Apple)", "count": device_rows.get(EmailTrackingEvent.DEVICE_PROXY, 0), "amount": device_rows.get(EmailTrackingEvent.DEVICE_PROXY, 0), "color": "#F59E0B"},
            {"status": "unknown", "label": "Unknown", "count": device_rows.get(EmailTrackingEvent.DEVICE_UNKNOWN, 0), "amount": device_rows.get(EmailTrackingEvent.DEVICE_UNKNOWN, 0), "color": "#94A3B8"},
        ],
        "automation_channels": [
            {"status": "email", "label": "Auto Emails", "count": auto_emails_sent, "amount": auto_emails_sent, "color": "#2563EB"},
            {"status": "whatsapp_auto", "label": "WhatsApp Auto-Sent", "count": wa_auto_count, "amount": wa_auto_count, "color": "#10B981"},
            {"status": "whatsapp_queue", "label": "WA 1-Click Queued", "count": wa_queue_count, "amount": wa_queue_count, "color": "#F59E0B"},
            {"status": "inbox", "label": "Portal Inbox", "count": inbox_auto_count, "amount": inbox_auto_count, "color": "#8B5CF6"},
        ],
    }

    # 7. Funnel & Top campaigns
    engagement_funnel = [
        {"key": "targeted", "label": "Campaign Recipients Targeted", "count": targeted_in_range},
        {"key": "delivered", "label": "Emails Delivered", "count": campaign_sent},
        {"key": "opened", "label": "Unique Opens", "count": unique_opens},
        {"key": "clicked", "label": "Unique Link Clicks", "count": unique_clicks},
        {"key": "hot_leads", "label": "Hot Leads in Book", "count": hot_leads_count},
    ]

    top_campaigns_qs = (
        MarketingCampaign.objects.filter(organization=org, created_at__range=(start_dt, end_dt))
        .select_related("template", "created_by")
        .order_by("-unique_clicks_count", "-unique_opens_count", "-sent_count", "-created_at")[:5]
    )
    top_campaigns = MarketingCampaignSerializer(top_campaigns_qs, many=True).data

    # 8. Hot & Warm leads ready for 1-click follow-up (excluding suppressed emails)
    suppressed_emails = list(
        MarketingSuppression.objects.filter(organization=org).values_list("email", flat=True)[:500]
    )
    hot_leads_qs = (
        MarketingLead.objects.filter(
            organization=org,
            engagement_score__in=[MarketingLead.SCORE_HOT, MarketingLead.SCORE_WARM],
        )
        .exclude(email__in=suppressed_emails)
        .select_related("created_by")
        .order_by("-total_clicks", "-total_opens", "-last_clicked_at", "-last_opened_at")[:10]
    )
    hot_leads = MarketingLeadSerializer(hot_leads_qs, many=True).data

    # 9. Automation trigger summary
    trigger_rows = (
        auto_logs_range.values("trigger_type", "status")
        .annotate(c=Count("id"))
    )
    trig_map: dict[str, dict] = {}
    for row in trigger_rows:
        tt = row["trigger_type"]
        entry = trig_map.setdefault(
            tt,
            {
                "trigger_type": tt,
                "label": TRIGGER_LABELS.get(tt, tt.replace("_", " ").title()),
                "sent": 0,
                "queued_manual": 0,
                "failed": 0,
            },
        )
        if row["status"] == AutomationExecutionLog.STATUS_SENT:
            entry["sent"] += row["c"]
        elif row["status"] == AutomationExecutionLog.STATUS_QUEUED_MANUAL:
            entry["queued_manual"] += row["c"]
        elif row["status"] == AutomationExecutionLog.STATUS_FAILED:
            entry["failed"] += row["c"]
    trigger_breakdown = sorted(
        trig_map.values(),
        key=lambda x: -(x["sent"] + x["queued_manual"] + x["failed"]),
    )

    # 10. Unified recent activity feed
    recent_events = []
    for ev in evt_qs.select_related("recipient", "campaign", "tracked_link").order_by("-created_at")[:8]:
        recent_events.append({
            "id": f"trk-{ev.id}",
            "kind": "tracking",
            "type": ev.event_type,
            "title": f"{ev.recipient.name or ev.recipient.email} ({ev.event_type})",
            "subtitle": ev.tracked_link.original_url if ev.tracked_link_id else ev.campaign.name,
            "device": ev.device_type,
            "created_at": ev.created_at.isoformat(),
        })
    for log in auto_logs_range.select_related("rule").order_by("-created_at")[:8]:
        recent_events.append({
            "id": f"auto-{log.id}",
            "kind": "automation",
            "type": log.channel,
            "title": f"{log.rule.name if log.rule_id else log.trigger_type} → {log.recipient}",
            "subtitle": f"{log.channel.upper()} · {log.status}",
            "device": log.status,
            "created_at": log.created_at.isoformat(),
        })
    recent_events.sort(key=lambda x: x["created_at"], reverse=True)

    return {
        "date_from": d_from.isoformat(),
        "date_to": d_to.isoformat(),
        "system_health": {
            "smtp_configured": bool(smtp_summary.get("configured")),
            "templates_count": templates_count,
            "whatsapp_provider": getattr(org, "whatsapp_provider", "manual_web"),
            "automation_enabled": bool(getattr(org, "automation_enabled", True)),
            "active_rules_count": active_rules,
            "paused_rules_count": paused_rules,
            "pending_manual_wa_count": pending_manual_wa,
        },
        "kpis": {
            "emails_sent": total_emails_sent,
            "campaign_emails_sent": campaign_sent,
            "auto_emails_sent": auto_emails_sent,
            "emails_failed": campaign_failed,
            "delivery_rate": delivery_rate,
            "unique_opens": unique_opens,
            "total_opens": total_opens,
            "open_rate": open_rate,
            "unique_clicks": unique_clicks,
            "total_clicks": total_clicks,
            "click_rate": click_rate,
            "ctor": ctor,
            "unsubscribes_in_range": unsubscribes_in_range,
            "total_suppressed": total_suppressed,
            "total_leads": total_leads,
            "hot_leads": hot_leads_count,
            "warm_leads": warm_leads_count,
            "cold_leads": cold_leads_count,
            "auto_replies_sent": auto_sent_total,
            "auto_replies_failed": auto_failed_total,
        },
        "daily_trend": daily_trend,
        "engagement_funnel": engagement_funnel,
        "breakdowns": breakdowns,
        "top_campaigns": top_campaigns,
        "hot_leads": hot_leads,
        "trigger_breakdown": trigger_breakdown,
        "recent_activity": recent_events[:12],
    }
