import hashlib
import logging
import re

from django.conf import settings
from django.db.models import F
from django.http import HttpResponse, HttpResponseBadRequest, HttpResponseNotFound, HttpResponseRedirect
from django.utils import timezone
from django.utils.html import escape
from django.views.decorators.csrf import csrf_exempt

from .models import (
    AutomationRule,
    CampaignRecipient,
    CampaignTrackedLink,
    EmailTrackingEvent,
    MarketingCampaign,
    MarketingLead,
    MarketingSuppression,
)

logger = logging.getLogger(__name__)

TRANSPARENT_GIF_BYTES = (
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00"
    b"!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"
)


def _classify_device(user_agent: str) -> str:
    ua = (user_agent or "").lower()
    if any(p in ua for p in ("googleimageproxy", "ggpht", "outlook-ios", "yahoo", "barracuda", "proofpoint")):
        return EmailTrackingEvent.DEVICE_PROXY
    if any(m in ua for m in ("iphone", "ipad", "android", "mobile")):
        return EmailTrackingEvent.DEVICE_MOBILE
    if ua:
        return EmailTrackingEvent.DEVICE_DESKTOP
    return EmailTrackingEvent.DEVICE_UNKNOWN


def _hash_ip(request) -> str:
    fwd = request.META.get("HTTP_X_FORWARDED_FOR")
    ip = fwd.split(",")[0].strip() if fwd else (request.META.get("REMOTE_ADDR") or "")
    if not ip:
        return ""
    return hashlib.sha256(f"{settings.SECRET_KEY[:16]}:{ip}".encode("utf-8")).hexdigest()[:32]


def _is_scanner_event(rec: CampaignRecipient | None, user_agent: str, now_ts) -> bool:
    ua = (user_agent or "").lower()
    scanner_tokens = (
        "safelinks",
        "defender",
        "proofpoint",
        "barracuda",
        "mimecast",
        "fireeye",
        "headlesschrome",
        "python-requests",
        "curl/",
        "bot/",
        "spider",
    )
    if any(tok in ua for tok in scanner_tokens):
        return True
    if rec and rec.sent_at:
        delta = (now_ts - rec.sent_at).total_seconds()
        if 0 <= delta < 3.0:
            return True
    return False


def _maybe_trigger_high_intent(rec: CampaignRecipient, event_type: str):
    """Fire Marketing High-Intent automation asynchronously when a recipient clicks or opens >= 3 times."""
    try:
        from .automations import enqueue_crm_event_rules

        campaign = rec.campaign
        should_fire = False
        if event_type == EmailTrackingEvent.CLICK and rec.clicked_count == 1:
            should_fire = True
        elif event_type == EmailTrackingEvent.OPEN and rec.opened_count == 3:
            should_fire = True
        if should_fire:
            enqueue_crm_event_rules(
                AutomationRule.TRIGGER_MARKETING_HIGH_INTENT,
                campaign.organization_id,
                "campaign_recipient",
                rec.id,
            )
    except Exception:
        logger.debug("High-intent trigger skipped cleanly", exc_info=True)


@csrf_exempt
def track_open_pixel(request, token):
    """Zero-lag 1x1 open tracking pixel (<5ms, bypasses OrganizationMiddleware & DRF)."""
    try:
        rec = CampaignRecipient.objects.select_related("campaign").filter(tracking_token=token).first()
        if rec and rec.campaign.track_opens:
            now_ts = timezone.now()
            ua = (request.META.get("HTTP_USER_AGENT") or "")[:255]
            device = _classify_device(ua)
            ip_hash = _hash_ip(request)

            is_first = (
                CampaignRecipient.objects.filter(id=rec.id, first_opened_at__isnull=True).update(
                    first_opened_at=now_ts
                )
                > 0
            )
            CampaignRecipient.objects.filter(id=rec.id).update(
                opened_count=F("opened_count") + 1,
                last_opened_at=now_ts,
            )
            camp_updates = {"total_opens_count": F("total_opens_count") + 1}
            if is_first:
                camp_updates["unique_opens_count"] = F("unique_opens_count") + 1
            MarketingCampaign.objects.filter(id=rec.campaign_id).update(**camp_updates)

            EmailTrackingEvent.objects.create(
                campaign_id=rec.campaign_id,
                recipient_id=rec.id,
                event_type=EmailTrackingEvent.OPEN,
                device_type=device,
                ip_hash=ip_hash,
                user_agent=ua,
            )

            rec.refresh_from_db(fields=["opened_count", "clicked_count"])
            if rec.lead_id:
                MarketingLead.objects.filter(id=rec.lead_id).update(
                    total_opens=F("total_opens") + 1,
                    last_opened_at=now_ts,
                )
                lead = MarketingLead.objects.filter(id=rec.lead_id).first()
                if lead:
                    new_score = (
                        MarketingLead.SCORE_HOT
                        if (lead.total_clicks > 0 or lead.total_opens >= 3)
                        else MarketingLead.SCORE_WARM
                    )
                    if lead.engagement_score != new_score:
                        MarketingLead.objects.filter(id=lead.id).update(engagement_score=new_score)

            _maybe_trigger_high_intent(rec, EmailTrackingEvent.OPEN)
    except Exception:
        logger.debug("Open pixel error suppressed cleanly", exc_info=True)

    resp = HttpResponse(TRANSPARENT_GIF_BYTES, content_type="image/gif")
    resp["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp["Pragma"] = "no-cache"
    return resp


@csrf_exempt
def track_click_redirect(request, link_token):
    """Zero-lag registered-link redirector (immune to open redirects)."""
    link = CampaignTrackedLink.objects.select_related("campaign").filter(token=link_token).first()
    if not link:
        return HttpResponseNotFound("Link not found.")

    target_url = (link.original_url or "").strip()
    if not (target_url.startswith("http://") or target_url.startswith("https://")):
        return HttpResponseBadRequest("Invalid redirect URL.")
    try:
        now_ts = timezone.now()
        ua = (request.META.get("HTTP_USER_AGENT") or "")[:255]
        device = _classify_device(ua)
        ip_hash = _hash_ip(request)
        rec_token = (request.GET.get("r") or "").strip()
        rec = None
        if rec_token:
            rec = (
                CampaignRecipient.objects.select_related("campaign")
                .filter(tracking_token=rec_token, campaign_id=link.campaign_id)
                .first()
            )

        CampaignTrackedLink.objects.filter(id=link.id).update(total_clicks=F("total_clicks") + 1)

        if rec:
            is_bot = _is_scanner_event(rec, ua, now_ts)
            if is_bot:
                MarketingCampaign.objects.filter(id=link.campaign_id).update(
                    bot_filtered_clicks_count=F("bot_filtered_clicks_count") + 1
                )
                EmailTrackingEvent.objects.create(
                    campaign_id=link.campaign_id,
                    recipient_id=rec.id,
                    tracked_link_id=link.id,
                    event_type=EmailTrackingEvent.CLICK,
                    device_type=device,
                    is_bot_suspected=True,
                    ip_hash=ip_hash,
                    user_agent=ua,
                )
            else:
                is_first_rec_click = (
                    CampaignRecipient.objects.filter(id=rec.id, first_clicked_at__isnull=True).update(
                        first_clicked_at=now_ts
                    )
                    > 0
                )
                already_clicked_this_link = EmailTrackingEvent.objects.filter(
                    recipient_id=rec.id, tracked_link_id=link.id, event_type=EmailTrackingEvent.CLICK, is_bot_suspected=False
                ).exists()
                if not already_clicked_this_link:
                    CampaignTrackedLink.objects.filter(id=link.id).update(unique_clicks=F("unique_clicks") + 1)

                CampaignRecipient.objects.filter(id=rec.id).update(
                    clicked_count=F("clicked_count") + 1,
                    last_clicked_at=now_ts,
                )
                camp_updates = {"total_clicks_count": F("total_clicks_count") + 1}
                if is_first_rec_click:
                    camp_updates["unique_clicks_count"] = F("unique_clicks_count") + 1
                MarketingCampaign.objects.filter(id=link.campaign_id).update(**camp_updates)

                EmailTrackingEvent.objects.create(
                    campaign_id=link.campaign_id,
                    recipient_id=rec.id,
                    tracked_link_id=link.id,
                    event_type=EmailTrackingEvent.CLICK,
                    device_type=device,
                    is_bot_suspected=False,
                    ip_hash=ip_hash,
                    user_agent=ua,
                )

                if rec.lead_id:
                    MarketingLead.objects.filter(id=rec.lead_id).update(
                        total_clicks=F("total_clicks") + 1,
                        last_clicked_at=now_ts,
                        engagement_score=MarketingLead.SCORE_HOT,
                    )

                rec.refresh_from_db(fields=["opened_count", "clicked_count"])
                _maybe_trigger_high_intent(rec, EmailTrackingEvent.CLICK)
    except Exception:
        logger.debug("Click tracking error suppressed cleanly", exc_info=True)

    return HttpResponseRedirect(target_url)


@csrf_exempt
def track_unsubscribe(request, token):
    """1-click unsubscribe handler: adds recipient email to MarketingSuppression automatically."""
    rec = (
        CampaignRecipient.objects.select_related("campaign", "campaign__organization")
        .filter(tracking_token=token)
        .first()
    )
    if not rec:
        return HttpResponse(
            "<html><body style='font-family:sans-serif;text-align:center;padding:60px;'>"
            "<h2>Unsubscribe Link Invalid</h2><p>This unsubscribe link is no longer valid.</p></body></html>",
            content_type="text/html; charset=utf-8",
            status=404,
        )

    org = rec.campaign.organization
    now_ts = timezone.now()
    first_unsub = (
        CampaignRecipient.objects.filter(id=rec.id, unsubscribed_at__isnull=True).update(
            unsubscribed_at=now_ts
        )
        > 0
    )
    MarketingSuppression.objects.update_or_create(
        organization=org,
        email=rec.email.lower(),
        defaults={
            "reason": MarketingSuppression.REASON_UNSUBSCRIBED,
            "notes": f"Unsubscribed from campaign: {rec.campaign.name}",
        },
    )
    if first_unsub:
        MarketingCampaign.objects.filter(id=rec.campaign_id).update(
            unsubscribed_count=F("unsubscribed_count") + 1
        )
        EmailTrackingEvent.objects.create(
            campaign_id=rec.campaign_id,
            recipient_id=rec.id,
            event_type=EmailTrackingEvent.UNSUBSCRIBE,
            device_type=_classify_device(request.META.get("HTTP_USER_AGENT") or ""),
            ip_hash=_hash_ip(request),
            user_agent=(request.META.get("HTTP_USER_AGENT") or "")[:255],
        )

    org_name = escape(org.name)
    email_safe = escape(rec.email)
    color = escape(org.primary_color or "#C31432")
    html = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Unsubscribed — {org_name}</title></head>
<body style="margin:0;background:#f8fafc;font-family:Arial,sans-serif;color:#1e293b;display:flex;align-items:center;justify-content:center;min-height:100vh;">
  <div style="max-width:460px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:32px;text-align:center;box-shadow:0 4px 12px rgba(0,0,0,0.05);">
    <div style="width:44px;height:44px;border-radius:12px;background:{color};color:#fff;font-weight:800;font-size:20px;line-height:44px;margin:0 auto 14px;">✓</div>
    <h2 style="margin:0 0 8px;font-size:20px;">You&apos;ve been unsubscribed</h2>
    <p style="margin:0 0 14px;font-size:14px;color:#475569;line-height:1.5;">
      <strong>{email_safe}</strong> has been removed from future marketing emails sent by <strong>{org_name}</strong>.
    </p>
    <p style="margin:0;font-size:12px;color:#94a3b8;">Transactional order &amp; invoice updates are unaffected.</p>
  </div>
</body></html>"""
    return HttpResponse(html, content_type="text/html; charset=utf-8")
