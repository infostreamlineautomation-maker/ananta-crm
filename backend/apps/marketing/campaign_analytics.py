from datetime import timedelta

from django.db.models import Count, Q
from django.utils import timezone

from .deliverability import extract_email_domain
from .models import (
    CampaignRecipient,
    CampaignTrackedLink,
    EmailTrackingEvent,
    MarketingCampaign,
)
from .serializers import (
    CampaignRecipientSerializer,
    CampaignTrackedLinkSerializer,
    EmailTrackingEventSerializer,
    MarketingCampaignSerializer,
)

PROVIDER_LABELS = {
    "gmail.com": "Gmail",
    "googlemail.com": "Gmail",
    "outlook.com": "Outlook / Hotmail",
    "hotmail.com": "Outlook / Hotmail",
    "live.com": "Outlook / Hotmail",
    "yahoo.com": "Yahoo",
    "yahoo.co.in": "Yahoo",
    "yahoo.in": "Yahoo",
}


def build_individual_campaign_analytics(camp: MarketingCampaign) -> dict:
    """Rich single-campaign analytics: funnel, timeline velocity, domain spam-risk, link map & preview."""
    links = CampaignTrackedLink.objects.filter(campaign=camp).order_by("-total_clicks", "id")

    top_engaged = (
        camp.recipients.filter(Q(opened_count__gt=0) | Q(clicked_count__gt=0) | Q(unsubscribed_at__isnull=False))
        .select_related("client")
        .order_by("-clicked_count", "-opened_count", "-last_clicked_at", "-last_opened_at")[:60]
    )

    recent_events = (
        EmailTrackingEvent.objects.filter(campaign=camp)
        .select_related("recipient", "tracked_link")
        .order_by("-created_at")[:50]
    )

    device_breakdown = list(
        EmailTrackingEvent.objects.filter(campaign=camp, is_bot_suspected=False)
        .values("device_type")
        .annotate(count=Count("id"))
    )

    # Funnel & Segment Counts
    rec_rows = list(
        camp.recipients.values(
            "email",
            "source",
            "status",
            "delivery_outcome",
            "opened_count",
            "clicked_count",
            "unsubscribed_at",
        )
    )

    unopened_count = 0
    opened_no_click_count = 0
    clicked_count = 0
    accepted_count = 0
    for r in rec_rows:
        if r["status"] == CampaignRecipient.STATUS_SENT:
            accepted_count += 1
        if r["clicked_count"] > 0:
            clicked_count += 1
        elif r["opened_count"] > 0:
            opened_no_click_count += 1
        elif r["status"] == CampaignRecipient.STATUS_SENT:
            unopened_count += 1

    funnel = [
        {"key": "targeted", "label": "Targeted Recipients", "count": camp.total_recipients},
        {"key": "accepted", "label": "Accepted by SMTP", "count": camp.sent_count},
        {"key": "opened", "label": "Opened (Warm)", "count": camp.unique_opens_count},
        {"key": "clicked", "label": "Clicked (Hot)", "count": camp.unique_clicks_count},
        {"key": "unopened", "label": "Unopened", "count": unopened_count},
        {"key": "opened_no_click", "label": "Opened, No Click", "count": opened_no_click_count},
    ]

    # Engagement Velocity Timeline (hourly over first 24h after start, or daily across multi-day window)
    anchor = camp.started_at or camp.created_at
    now_ts = timezone.now()
    span_hours = max(1.0, (now_ts - anchor).total_seconds() / 3600.0)
    use_daily = span_hours > 48.0

    bucket_map: dict[str, dict] = {}
    if use_daily:
        days = min(30, int(span_hours // 24) + 1)
        for i in range(days):
            d = (anchor + timedelta(days=i)).date()
            k = d.isoformat()
            bucket_map[k] = {"label": d.strftime("%d %b"), "opens": 0, "clicks": 0}
        for ev in EmailTrackingEvent.objects.filter(
            campaign=camp,
            is_bot_suspected=False,
            event_type__in=[EmailTrackingEvent.OPEN, EmailTrackingEvent.CLICK],
        ).only("event_type", "created_at"):
            k = timezone.localtime(ev.created_at).date().isoformat()
            if k in bucket_map:
                if ev.event_type == EmailTrackingEvent.OPEN:
                    bucket_map[k]["opens"] += 1
                else:
                    bucket_map[k]["clicks"] += 1
    else:
        total_hrs = min(24, max(6, int(span_hours) + 1))
        for h in range(total_hrs):
            bucket_map[str(h)] = {"label": f"+{h}h", "opens": 0, "clicks": 0}
        for ev in EmailTrackingEvent.objects.filter(
            campaign=camp,
            is_bot_suspected=False,
            event_type__in=[EmailTrackingEvent.OPEN, EmailTrackingEvent.CLICK],
        ).only("event_type", "created_at"):
            diff_h = int(max(0, (ev.created_at - anchor).total_seconds() // 3600))
            if str(diff_h) in bucket_map:
                if ev.event_type == EmailTrackingEvent.OPEN:
                    bucket_map[str(diff_h)]["opens"] += 1
                else:
                    bucket_map[str(diff_h)]["clicks"] += 1

    timeline_buckets = list(bucket_map.values())

    # Receiving Domain Deliverability & Likely Spam Risk Diagnostic
    age_hours = (now_ts - anchor).total_seconds() / 3600.0
    dom_stats: dict[str, dict] = {}
    for r in rec_rows:
        raw_dom = extract_email_domain(r["email"])
        provider = PROVIDER_LABELS.get(raw_dom, f"Corporate (@{raw_dom})" if raw_dom else "Other")
        bucket = dom_stats.setdefault(
            provider,
            {
                "provider": provider,
                "sent": 0,
                "opened": 0,
                "clicked": 0,
                "not_allowed": 0,
                "spam_rejected": 0,
                "bounced": 0,
                "auto_replied": 0,
            },
        )
        if r["status"] == CampaignRecipient.STATUS_SENT:
            bucket["sent"] += 1
        if r["opened_count"] > 0:
            bucket["opened"] += 1
        if r["clicked_count"] > 0:
            bucket["clicked"] += 1
        out = r["delivery_outcome"]
        if out in (CampaignRecipient.OUTCOME_NOT_ALLOWED, CampaignRecipient.OUTCOME_DOMAIN_BLOCKED):
            bucket["not_allowed"] += 1
        elif out == CampaignRecipient.OUTCOME_SPAM_REJECTED:
            bucket["spam_rejected"] += 1
        elif out in (CampaignRecipient.OUTCOME_BOUNCED_HARD, CampaignRecipient.OUTCOME_BOUNCED_SOFT):
            bucket["bounced"] += 1
        elif out == CampaignRecipient.OUTCOME_AUTO_REPLIED:
            bucket["auto_replied"] += 1

    domain_breakdown = []
    for entry in dom_stats.values():
        sent_n = entry["sent"]
        op_rate = round((entry["opened"] / sent_n) * 100.0, 1) if sent_n else 0.0
        cl_rate = round((entry["clicked"] / sent_n) * 100.0, 1) if sent_n else 0.0
        spam_risk = bool(sent_n >= 5 and entry["opened"] == 0 and age_hours >= 12)
        domain_breakdown.append({
            **entry,
            "open_rate": op_rate,
            "click_rate": cl_rate,
            "spam_risk_flag": spam_risk,
        })
    domain_breakdown.sort(key=lambda x: -(x["sent"] + x["not_allowed"] + x["bounced"]))

    source_labels = dict(CampaignRecipient.SOURCE_CHOICES)
    src_stats: dict[str, dict] = {}
    for r in rec_rows:
        sk = r.get("source") or CampaignRecipient.SOURCE_LEAD_BOOK
        sb = src_stats.setdefault(
            sk,
            {
                "source": sk,
                "label": source_labels.get(sk, sk.replace("_", " ").title()),
                "targeted": 0,
                "accepted": 0,
                "opened": 0,
                "clicked": 0,
                "failed": 0,
            },
        )
        sb["targeted"] += 1
        if r["status"] == CampaignRecipient.STATUS_SENT:
            sb["accepted"] += 1
        elif r["status"] == CampaignRecipient.STATUS_FAILED:
            sb["failed"] += 1
        if r["opened_count"] > 0:
            sb["opened"] += 1
        if r["clicked_count"] > 0:
            sb["clicked"] += 1
    source_breakdown = sorted(src_stats.values(), key=lambda x: -x["targeted"])

    html_preview = camp.html_snapshot or (camp.template.html_content if camp.template else "")

    return {
        "campaign": MarketingCampaignSerializer(camp).data,
        "funnel": funnel,
        "segment_counts": {
            "all": len(rec_rows),
            "clicked": clicked_count,
            "opened_no_click": opened_no_click_count,
            "unopened": unopened_count,
            "not_allowed": camp.policy_blocked_count,
            "spam_rejected": camp.spam_rejected_count,
            "bounced": camp.bounced_count,
            "auto_replied": camp.auto_replied_count,
            "unsubscribed": camp.unsubscribed_count,
            "failed": camp.failed_count,
        },
        "timeline_buckets": timeline_buckets,
        "domain_breakdown": domain_breakdown[:12],
        "source_breakdown": source_breakdown,
        "tracked_links": CampaignTrackedLinkSerializer(links, many=True).data,
        "top_engaged_recipients": CampaignRecipientSerializer(top_engaged, many=True).data,
        "recent_events": EmailTrackingEventSerializer(recent_events, many=True).data,
        "device_breakdown": device_breakdown,
        "html_snapshot": html_preview,
    }
