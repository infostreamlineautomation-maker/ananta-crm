import csv
import io
import logging
import mimetypes
import re
import smtplib
import threading
import time
from email import encoders
from email.mime.base import MIMEBase
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr, formatdate, make_msgid

from django.conf import settings
from django.core.validators import validate_email
from django.core.exceptions import ValidationError
from django.db import connections
from django.db.models import F
from django.utils import timezone
from django.utils.html import escape

from apps.organizations.models import CommunicationLog

from .deliverability import classify_smtp_error, is_domain_or_role_blocked
from .models import (
    CampaignRecipient,
    CampaignTrackedLink,
    MarketingCampaign,
    MarketingDomainBlock,
    MarketingLead,
    MarketingSuppression,
)

logger = logging.getLogger(__name__)

_ACTIVE_CAMPAIGN_LOCK = threading.Lock()
_RUNNING_CAMPAIGN_IDS: set[int] = set()


def html_to_plain_text(html: str) -> str:
    """Convert HTML template into clean plain-text email fallback (ported from crm_email_sender/send_email.py)."""
    text = re.sub(r"<style[^>]*>.*?</style>", "", html, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<script[^>]*>.*?</script>", "", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(
        r'<a\s+[^>]*href=["\']([^"\']+)["\'][^>]*>(.*?)</a>',
        r"\2 (\1)",
        text,
        flags=re.DOTALL | re.IGNORECASE,
    )
    text = re.sub(r"</?(tr|p|div|h[1-6]|table|td|br|li)[^>]*>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = (
        text.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&bull;", "-")
        .replace("&#10003;", "[v]")
    )
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def render_personalized_html(html: str, name: str = "", company_name: str = "", org_name: str = "") -> str:
    """Safely substitute optional merge tags if present in template HTML without touching static templates."""
    if "{{" not in html:
        return html
    replacements = {
        "{{name}}": escape(name or "Partner"),
        "{{client_name}}": escape(name or "Partner"),
        "{{company}}": escape(company_name or ""),
        "{{company_name}}": escape(company_name or ""),
        "{{org_name}}": escape(org_name or ""),
    }
    out = html
    for key, val in replacements.items():
        if key in out:
            out = out.replace(key, val)
    return out


def normalize_valid_email(raw: str) -> str | None:
    cleaned = (raw or "").strip().strip("\"'<> ").lower()
    if not cleaned or "@" not in cleaned or "." not in cleaned:
        return None
    try:
        validate_email(cleaned)
        return cleaned
    except ValidationError:
        return None


def parse_recipients_from_text(raw_text: str) -> tuple[list[dict], list[str]]:
    """Parse manual email lines or comma/semicolon-separated emails into validated deduplicated records."""
    valid: list[dict] = []
    invalid: list[str] = []
    seen: set[str] = set()
    for token in re.split(r"[\r\n,;]+", raw_text or ""):
        item = token.strip()
        if not item or item.startswith("#"):
            continue
        email = normalize_valid_email(item)
        if email:
            if email not in seen:
                seen.add(email)
                valid.append({"email": email, "name": "", "company_name": ""})
        else:
            invalid.append(item)
    return valid, invalid


def parse_recipients_from_upload(file_bytes: bytes, filename: str = "") -> tuple[list[dict], list[str]]:
    """Parse `.csv` or `.txt` files (matching `leads.csv` single-column OR headered CSV with email/name/company)."""
    text = file_bytes.decode("utf-8-sig", errors="replace")
    lines = [ln for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if not lines:
        return [], []

    valid: list[dict] = []
    invalid: list[str] = []
    seen: set[str] = set()

    first_row = next(csv.reader([lines[0]]), [])
    lowered = [c.strip().lower() for c in first_row]
    email_col = next((i for i, c in enumerate(lowered) if c in ("email", "email_address", "e-mail", "mail")), None)
    name_col = next((i for i, c in enumerate(lowered) if c in ("name", "client_name", "full_name", "contact_name")), None)
    company_col = next((i for i, c in enumerate(lowered) if c in ("company", "company_name", "organization")), None)

    reader = csv.reader(lines)
    if email_col is not None:
        next(reader, None)  # skip header row
        for row in reader:
            raw_email = row[email_col] if email_col < len(row) else ""
            email = normalize_valid_email(raw_email)
            if email:
                if email not in seen:
                    seen.add(email)
                    valid.append({
                        "email": email,
                        "name": row[name_col].strip() if name_col is not None and name_col < len(row) else "",
                        "company_name": row[company_col].strip() if company_col is not None and company_col < len(row) else "",
                    })
            elif raw_email.strip():
                invalid.append(raw_email.strip())
    else:
        for row in reader:
            row_emails = []
            for cell in row:
                email = normalize_valid_email(cell)
                if email:
                    row_emails.append(email)
                elif "@" in cell:
                    invalid.append(cell.strip())
            for em in row_emails:
                if em not in seen:
                    seen.add(em)
                    valid.append({"email": em, "name": "", "company_name": ""})

    return valid, invalid


def get_org_smtp_summary(org) -> dict:
    if not org:
        return {"configured": False}
    from_email = (org.smtp_from_email or org.smtp_user or org.contact_email or "").strip()
    from_name = (org.smtp_from_name or org.name or "").strip()
    reply_to = (org.smtp_from_email or org.contact_email or org.smtp_user or "").strip()
    return {
        "configured": bool((org.smtp_host or "").strip()),
        "smtp_host": org.smtp_host or "",
        "smtp_port": org.smtp_port or 587,
        "smtp_user": org.smtp_user or "",
        "smtp_use_tls": bool(org.smtp_use_tls),
        "smtp_use_ssl": bool(org.smtp_use_ssl),
        "from_email": from_email,
        "from_name": from_name,
        "reply_to": reply_to,
    }


def _open_smtp_connection(org, timeout: int = 20):
    if not org or not org.smtp_host:
        raise ValueError("SMTP server is not configured for this organization. Configure SMTP in Settings first.")
    host = org.smtp_host.strip()
    port = int(org.smtp_port or 587)
    user = (org.smtp_user or "").strip()
    password = (org.smtp_password or "").strip()

    if org.smtp_use_ssl or port == 465:
        server = smtplib.SMTP_SSL(host, port, timeout=timeout)
    else:
        server = smtplib.SMTP(host, port, timeout=timeout)
        if org.smtp_use_tls:
            server.starttls()

    if user and password:
        server.login(user, password)
    return server


def test_smtp_dry_run(org) -> dict:
    """Verify SMTP connectivity and authentication without sending email (--dry-run)."""
    summary = get_org_smtp_summary(org)
    if not summary["configured"]:
        raise ValueError("SMTP server is not configured for this organization. Go to Settings > Email to set up SMTP.")

    server = None
    try:
        server = _open_smtp_connection(org, timeout=15)
        return {
            "ok": True,
            "message": f"SMTP login successful as {summary['smtp_user'] or summary['smtp_host']}.",
            "from_display": f"{summary['from_name']} <{summary['from_email']}>" if summary["from_name"] else summary["from_email"],
            "smtp": summary,
        }
    finally:
        if server:
            try:
                server.quit()
            except Exception:
                pass


def build_rfc_message(
    *,
    sender_name: str,
    sender_email: str,
    recipient_email: str,
    subject: str,
    html_content: str,
    plain_content: str,
    reply_to: str = "",
    cc_emails: list[str] | None = None,
    attachment_name: str = "",
    attachment_bytes: bytes | None = None,
    unsubscribe_url: str = "",
) -> MIMEMultipart:
    sender_domain = sender_email.split("@")[-1] if "@" in sender_email else "anantagraphics.com"
    msg = MIMEMultipart("mixed")
    msg["From"] = formataddr((sender_name, sender_email)) if sender_name else sender_email
    msg["To"] = recipient_email
    if cc_emails:
        msg["Cc"] = ", ".join(cc_emails)
    if reply_to:
        msg["Reply-To"] = formataddr((sender_name, reply_to)) if sender_name else reply_to
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=sender_domain)
    msg["MIME-Version"] = "1.0"
    if unsubscribe_url:
        msg["List-Unsubscribe"] = f"<{unsubscribe_url}>"
        msg["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"

    alt_part = MIMEMultipart("alternative")
    alt_part.attach(MIMEText(plain_content, "plain", "utf-8"))
    alt_part.attach(MIMEText(html_content, "html", "utf-8"))
    msg.attach(alt_part)

    if attachment_bytes and attachment_name:
        ctype, encoding = mimetypes.guess_type(attachment_name)
        if ctype is None or encoding is not None:
            ctype = "application/octet-stream"
        maintype, subtype = ctype.split("/", 1)
        part = MIMEBase(maintype, subtype)
        part.set_payload(attachment_bytes)
        encoders.encode_base64(part)
        part.add_header("Content-Disposition", "attachment", filename=attachment_name)
        msg.attach(part)

    return msg


def _send_via_open_smtp(server, org, msg: MIMEMultipart, envelope_recipients: list[str], sender_email: str):
    smtp_user = (org.smtp_user or "").strip()
    try:
        server.sendmail(sender_email, envelope_recipients, msg.as_string())
    except smtplib.SMTPResponseException as send_err:
        err_msg = str(send_err)
        if (
            (send_err.smtp_code in (550, 554, 535) or "SendAsDenied" in err_msg or "5.2.252" in err_msg)
            and smtp_user
            and sender_email.strip().lower() != smtp_user.lower()
        ):
            server.sendmail(smtp_user, envelope_recipients, msg.as_string())
        else:
            raise


def send_single_test_email(
    *,
    org,
    template=None,
    html_content: str = "",
    recipient_email: str,
    subject: str,
    user=None,
    attachment_name: str = "",
    attachment_bytes: bytes | None = None,
) -> dict:
    """Send a single test email without CC (--test --no-cc)."""
    summary = get_org_smtp_summary(org)
    sender_email = summary["from_email"] or summary["smtp_user"]
    sender_name = summary["from_name"] or org.name
    reply_to = summary["reply_to"] or sender_email

    raw_html = (html_content or (template.html_content if template else "") or "").strip()
    rendered_html = render_personalized_html(raw_html, org_name=org.name)
    plain = html_to_plain_text(rendered_html)
    msg = build_rfc_message(
        sender_name=sender_name,
        sender_email=sender_email,
        recipient_email=recipient_email,
        subject=subject or (template.default_subject if template else "") or f"{org.name} Campaign Preview",
        html_content=rendered_html,
        plain_content=plain,
        reply_to=reply_to,
        cc_emails=None,
        attachment_name=attachment_name,
        attachment_bytes=attachment_bytes,
    )

    server = None
    try:
        server = _open_smtp_connection(org, timeout=20)
        _send_via_open_smtp(server, org, msg, [recipient_email], sender_email)
        CommunicationLog.objects.create(
            organization=org,
            channel="email",
            recipient=recipient_email,
            subject=msg["Subject"],
            message=plain[:2000],
            status="sent",
            sent_by=user,
        )
        return {"ok": True, "detail": f"Test email sent to {recipient_email}."}
    except Exception as exc:
        CommunicationLog.objects.create(
            organization=org,
            channel="email",
            recipient=recipient_email,
            subject=msg["Subject"],
            message=plain[:2000],
            status="failed",
            error_message=str(exc),
            sent_by=user,
        )
        raise
    finally:
        if server:
            try:
                server.quit()
            except Exception:
                pass


def _run_campaign_worker(campaign_id: int) -> None:
    """Execute campaign sends in a single reusable SMTP session off the Gunicorn HTTP request thread."""
    connections.close_all()
    server = None
    try:
        campaign = (
            MarketingCampaign.objects.select_related("organization", "template", "created_by")
            .filter(id=campaign_id)
            .first()
        )
        if not campaign or campaign.status != MarketingCampaign.STATUS_SENDING:
            return
        org = campaign.organization
        template = campaign.template
        base_html = (campaign.html_snapshot or (template.html_content if template else "") or "").strip()
        if not base_html:
            MarketingCampaign.objects.filter(id=campaign_id).update(
                status=MarketingCampaign.STATUS_FAILED,
                last_error="Associated HTML template was removed before dispatch.",
                completed_at=timezone.now(),
            )
            return

        summary = get_org_smtp_summary(org)
        if not summary["configured"]:
            MarketingCampaign.objects.filter(id=campaign_id).update(
                status=MarketingCampaign.STATUS_FAILED,
                last_error="SMTP server is not configured for this organization.",
                completed_at=timezone.now(),
            )
            return

        sender_email = summary["from_email"] or summary["smtp_user"]
        sender_name = summary["from_name"] or org.name
        reply_to = (campaign.reply_to or summary["reply_to"] or sender_email).strip()

        cc_list = []
        if not campaign.disable_cc and campaign.cc_emails:
            cc_list = [e.strip() for e in campaign.cc_emails.split(",") if e.strip()]
        bcc_list = [e.strip() for e in (campaign.bcc_emails or "").split(",") if e.strip()]

        attachment_bytes = None
        attachment_name = campaign.attachment_name or ""
        if campaign.attachment_file:
            try:
                with campaign.attachment_file.open("rb") as f:
                    attachment_bytes = f.read()
                if not attachment_name:
                    attachment_name = campaign.attachment_file.name.rsplit("/", 1)[-1]
            except Exception as attach_err:
                logger.warning("Could not read campaign %s attachment: %s", campaign_id, attach_err)

        delay_sec = max(0.0, float(campaign.delay_seconds or 0.0))
        has_placeholders = "{{" in base_html
        base_url = resolve_tracking_base_url(campaign=campaign)
        suppressed_emails = set(
            MarketingSuppression.objects.filter(organization=org).values_list("email", flat=True)
        )
        blocked_domains = set(
            MarketingDomainBlock.objects.filter(organization=org).values_list("domain", flat=True)
        )
        tracked_link_map = (
            prepare_tracked_campaign_links(campaign, base_html)
            if (campaign.track_clicks and base_url)
            else {}
        )
        static_plain = html_to_plain_text(base_html) if not has_placeholders else ""

        try:
            server = _open_smtp_connection(org, timeout=25)
        except Exception as conn_err:
            MarketingCampaign.objects.filter(id=campaign_id).update(
                status=MarketingCampaign.STATUS_FAILED,
                last_error=f"SMTP connection failed: {conn_err}",
                completed_at=timezone.now(),
            )
            return

        pending_ids = list(
            CampaignRecipient.objects.filter(
                campaign_id=campaign_id, status=CampaignRecipient.STATUS_PENDING
            )
            .order_by("id")
            .values_list("id", flat=True)
        )
        total = len(pending_ids)

        for idx, rec_id in enumerate(pending_ids):
            live_status = (
                MarketingCampaign.objects.filter(id=campaign_id)
                .values_list("status", flat=True)
                .first()
            )
            if live_status != MarketingCampaign.STATUS_SENDING:
                break

            rec = CampaignRecipient.objects.filter(id=rec_id, status=CampaignRecipient.STATUS_PENDING).first()
            if not rec:
                continue

            rec_email_clean = (rec.email or "").strip().lower()
            if rec_email_clean in suppressed_emails:
                CampaignRecipient.objects.filter(id=rec.id).update(
                    status=CampaignRecipient.STATUS_SKIPPED,
                    delivery_outcome=CampaignRecipient.OUTCOME_SUPPRESSED,
                    error_message="Recipient is on Opt-Out / Suppression list.",
                )
                MarketingCampaign.objects.filter(id=campaign_id).update(skipped_count=F("skipped_count") + 1)
                continue

            dom_blocked, block_reason = is_domain_or_role_blocked(rec_email_clean, blocked_domains)
            if dom_blocked:
                CampaignRecipient.objects.filter(id=rec.id).update(
                    status=CampaignRecipient.STATUS_SKIPPED,
                    delivery_outcome=CampaignRecipient.OUTCOME_DOMAIN_BLOCKED,
                    error_message=block_reason[:500],
                )
                MarketingCampaign.objects.filter(id=campaign_id).update(skipped_count=F("skipped_count") + 1)
                continue

            rendered_html = (
                render_personalized_html(
                    base_html,
                    name=rec.name,
                    company_name=rec.company_name,
                    org_name=org.name,
                )
                if has_placeholders
                else base_html
            )
            plain = html_to_plain_text(rendered_html) if has_placeholders else static_plain
            tracked_html = inject_recipient_tracking_html(
                rendered_html,
                campaign=campaign,
                recipient=rec,
                base_url=base_url,
                tracked_link_map=tracked_link_map,
            )

            unsub_url = (
                f"{base_url}/api/marketing/t/u/{rec.tracking_token}/"
                if (campaign.include_unsubscribe and base_url)
                else ""
            )
            msg = build_rfc_message(
                sender_name=sender_name,
                sender_email=sender_email,
                recipient_email=rec.email,
                subject=campaign.subject,
                html_content=tracked_html,
                plain_content=plain,
                reply_to=reply_to,
                cc_emails=cc_list,
                attachment_name=attachment_name,
                attachment_bytes=attachment_bytes,
                unsubscribe_url=unsub_url,
            )
            envelope = [rec.email] + cc_list + bcc_list

            try:
                try:
                    _send_via_open_smtp(server, org, msg, envelope, sender_email)
                except smtplib.SMTPServerDisconnected:
                    server = _open_smtp_connection(org, timeout=25)
                    _send_via_open_smtp(server, org, msg, envelope, sender_email)

                now_ts = timezone.now()
                msg_id_val = (msg["Message-ID"] or "")[:255]
                CampaignRecipient.objects.filter(id=rec.id).update(
                    status=CampaignRecipient.STATUS_SENT,
                    delivery_outcome=CampaignRecipient.OUTCOME_ACCEPTED,
                    smtp_code="250",
                    outbound_message_id=msg_id_val,
                    error_message="",
                    sent_at=now_ts,
                )
                MarketingCampaign.objects.filter(id=campaign_id).update(sent_count=F("sent_count") + 1)
                if rec.lead_id:
                    MarketingLead.objects.filter(id=rec.lead_id).update(
                        emails_sent_count=F("emails_sent_count") + 1,
                        last_sent_at=now_ts,
                        last_send_status=CampaignRecipient.STATUS_SENT,
                        last_send_error="",
                        last_campaign_id=campaign_id,
                    )
                if rec.client_id:
                    CommunicationLog.objects.create(
                        organization=org,
                        client_id=rec.client_id,
                        channel="email",
                        recipient=rec.email,
                        subject=campaign.subject,
                        message=f"[Campaign: {campaign.name}]\n{plain[:1800]}",
                        status="sent",
                        sent_by=campaign.created_by,
                    )
            except Exception as item_err:
                err_txt = str(item_err)[:1000]
                outcome, code = classify_smtp_error(item_err)
                CampaignRecipient.objects.filter(id=rec.id).update(
                    status=CampaignRecipient.STATUS_FAILED,
                    delivery_outcome=outcome,
                    smtp_code=code,
                    error_message=err_txt,
                )
                camp_upd = {
                    "failed_count": F("failed_count") + 1,
                    "last_error": err_txt,
                }
                if outcome == CampaignRecipient.OUTCOME_NOT_ALLOWED:
                    camp_upd["policy_blocked_count"] = F("policy_blocked_count") + 1
                elif outcome == CampaignRecipient.OUTCOME_SPAM_REJECTED:
                    camp_upd["spam_rejected_count"] = F("spam_rejected_count") + 1
                elif outcome in (CampaignRecipient.OUTCOME_BOUNCED_HARD, CampaignRecipient.OUTCOME_BOUNCED_SOFT):
                    camp_upd["bounced_count"] = F("bounced_count") + 1
                MarketingCampaign.objects.filter(id=campaign_id).update(**camp_upd)
                if outcome == CampaignRecipient.OUTCOME_BOUNCED_HARD and rec_email_clean:
                    MarketingSuppression.objects.get_or_create(
                        organization=org,
                        email=rec_email_clean,
                        defaults={"reason": MarketingSuppression.REASON_BOUNCED, "notes": err_txt[:240]},
                    )
                if rec.lead_id:
                    MarketingLead.objects.filter(id=rec.lead_id).update(
                        last_send_status=CampaignRecipient.STATUS_FAILED,
                        last_send_error=err_txt,
                        last_campaign_id=campaign_id,
                    )
                if rec.client_id:
                    CommunicationLog.objects.create(
                        organization=org,
                        client_id=rec.client_id,
                        channel="email",
                        recipient=rec.email,
                        subject=campaign.subject,
                        message=f"[Campaign: {campaign.name}]",
                        status="failed",
                        error_message=err_txt,
                        sent_by=campaign.created_by,
                    )

            if idx + 1 < total and delay_sec > 0:
                time.sleep(delay_sec)

        # Finalize state if still marked sending
        final_camp = MarketingCampaign.objects.filter(id=campaign_id).first()
        if final_camp and final_camp.status == MarketingCampaign.STATUS_SENDING:
            remaining_pending = CampaignRecipient.objects.filter(
                campaign_id=campaign_id, status=CampaignRecipient.STATUS_PENDING
            ).exists()
            if not remaining_pending:
                next_status = (
                    MarketingCampaign.STATUS_FAILED
                    if final_camp.sent_count == 0 and final_camp.failed_count > 0
                    else MarketingCampaign.STATUS_COMPLETED
                )
                MarketingCampaign.objects.filter(id=campaign_id).update(
                    status=next_status,
                    completed_at=timezone.now(),
                )
    finally:
        if server:
            try:
                server.quit()
            except Exception:
                pass
        with _ACTIVE_CAMPAIGN_LOCK:
            _RUNNING_CAMPAIGN_IDS.discard(campaign_id)
        connections.close_all()


def dispatch_campaign_async(campaign_id: int) -> bool:
    """Spawn a guarded background worker thread once per campaign; returns False if already running in-process."""
    with _ACTIVE_CAMPAIGN_LOCK:
        if campaign_id in _RUNNING_CAMPAIGN_IDS:
            return False
        _RUNNING_CAMPAIGN_IDS.add(campaign_id)
    thread = threading.Thread(
        target=_run_campaign_worker,
        args=(campaign_id,),
        daemon=True,
        name=f"mkt-campaign-{campaign_id}",
    )
    thread.start()
    return True


def _clean_cell_str(val) -> str:
    if val is None:
        return ""
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    return str(val).strip()


def extract_tabular_rows(
    file_bytes: bytes,
    filename: str = "",
    sheet_name: str = "",
) -> tuple[list[str], str, list[list[str]]]:
    """Read `.xlsx`/`.xlsm` (via openpyxl read_only) or `.csv`/`.txt` into string rows."""
    lower = (filename or "").lower()
    if lower.endswith((".xlsx", ".xlsm")):
        import openpyxl

        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), read_only=True, data_only=True)
        try:
            sheets = list(wb.sheetnames)
            chosen = sheet_name if sheet_name in sheets else (sheets[0] if sheets else "")
            if not chosen:
                return [], "", []
            ws = wb[chosen]
            rows = []
            for row in ws.iter_rows(values_only=True):
                cleaned = [_clean_cell_str(c) for c in row]
                if any(cleaned):
                    rows.append(cleaned)
            return sheets, chosen, rows
        finally:
            wb.close()

    # CSV / TXT fallback
    text = file_bytes.decode("utf-8-sig", errors="replace")
    rows = []
    for row in csv.reader(io.StringIO(text)):
        cleaned = [_clean_cell_str(c) for c in row]
        if any(cleaned) and not cleaned[0].startswith("#"):
            rows.append(cleaned)
    return ["Sheet1"], "Sheet1", rows


_FIELD_HEADER_ALIASES = {
    "email": {"email", "e-mail", "email address", "email_address", "mail", "contact email", "work email"},
    "name": {"name", "contact", "contact name", "contact_name", "person", "full name", "full_name", "lead name"},
    "company_name": {"company", "company name", "company_name", "organization", "firm", "brand", "business"},
    "phone": {"phone", "mobile", "whatsapp", "tel", "telephone", "contact no", "phone number", "mobile no"},
    "city": {"city", "town", "location"},
    "country": {"country", "nation"},
    "tags": {"tag", "tags", "category", "segment", "industry"},
    "notes": {"note", "notes", "remark", "remarks", "comment", "comments"},
}


def auto_detect_column_mapping(rows: list[list[str]]) -> tuple[bool, list[str], dict[str, int | None]]:
    """Detect if row 0 is a header row and auto-map standard lead column indices."""
    if not rows:
        return True, [], {k: None for k in _FIELD_HEADER_ALIASES}

    first = rows[0]
    first_has_email = any(normalize_valid_email(c) is not None for c in first)
    headers = [c or f"Column {i + 1}" for i, c in enumerate(first)]
    mapping: dict[str, int | None] = {k: None for k in _FIELD_HEADER_ALIASES}

    if not first_has_email:
        for i, h in enumerate(headers):
            norm = re.sub(r"\s+", " ", h.strip().lower())
            for field, aliases in _FIELD_HEADER_ALIASES.items():
                if mapping[field] is None and (norm in aliases or any(a == norm for a in aliases)):
                    mapping[field] = i
        # Partial match pass if email column wasn't found yet
        if mapping["email"] is None:
            for i, h in enumerate(headers):
                if "mail" in h.lower():
                    mapping["email"] = i
                    break
        if any(v is not None for v in mapping.values()):
            return True, headers, mapping

    # Headerless sheet or unlabelled first column with direct email in first data column
    col_count = max(len(r) for r in rows[:20])
    synthetic_headers = [f"Column {i + 1}" for i in range(col_count)]
    sample_rows = rows[:15]
    for i in range(col_count):
        if any(i < len(r) and normalize_valid_email(r[i]) is not None for r in sample_rows):
            mapping["email"] = i
            break
    return False, synthetic_headers, mapping


def parse_leads_with_mapping(
    rows: list[list[str]],
    has_header: bool,
    mapping: dict[str, int | None],
) -> tuple[list[dict], list[str], int]:
    """Extract deduplicated lead dicts from parsed rows given column mapping."""
    data_rows = rows[1:] if has_header and len(rows) > 0 else rows
    email_idx = mapping.get("email")

    valid: list[dict] = []
    invalid: list[str] = []
    seen: set[str] = set()
    dup_count = 0

    def _cell(r: list[str], key: str) -> str:
        idx = mapping.get(key)
        if idx is None or idx < 0 or idx >= len(r):
            return ""
        return r[idx].strip()

    for r in data_rows:
        raw_email = r[email_idx].strip() if (email_idx is not None and 0 <= email_idx < len(r)) else ""
        if email_idx is None:
            # Scan all cells on the row if no explicit column picked
            found = next((normalize_valid_email(c) for c in r if normalize_valid_email(c)), None)
            email = found
        else:
            email = normalize_valid_email(raw_email)

        if not email:
            if raw_email:
                invalid.append(raw_email)
            continue

        if email in seen:
            dup_count += 1
            continue
        seen.add(email)
        valid.append({
            "email": email,
            "name": _cell(r, "name")[:160],
            "company_name": _cell(r, "company_name")[:200],
            "phone": _cell(r, "phone")[:60],
            "city": _cell(r, "city")[:120],
            "country": _cell(r, "country")[:120],
            "tags": _cell(r, "tags")[:255],
            "notes": _cell(r, "notes"),
        })

    return valid, invalid, dup_count


def build_sample_leads_xlsx() -> bytes:
    """Create a clean downloadable sample Excel workbook for lead imports."""
    import openpyxl
    from openpyxl.styles import Font, PatternFill

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Leads"
    headers = ["Email", "Name", "Company", "Phone", "City", "Country", "Tags", "Notes"]
    ws.append(headers)
    header_fill = PatternFill("solid", fgColor="C31432")
    header_font = Font(bold=True, color="FFFFFF")
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font

    ws.append(["buyer@example.com", "Aarav Patel", "Sunrise Foods Pvt Ltd", "+91 98765 43210", "Surat", "India", "Packaging, VIP", "Met at Food Expo"])
    ws.append(["procurement@bakeryco.com", "Sarah Jenkins", "Bakery Co LLC", "+1 555 234 9988", "New York", "USA", "Bakery", "Interested in food-grade boxes"])
    for col, width in zip("ABCDEFGH", [28, 22, 26, 18, 16, 14, 20, 30]):
        ws.column_dimensions[col].width = width

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_leads_export_xlsx(leads) -> bytes:
    """Export MarketingLead queryset to formatted `.xlsx` bytes."""
    import openpyxl
    from openpyxl.styles import Font

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Marketing Leads"
    ws.append([
        "Email", "Name", "Company", "Phone", "City", "Country",
        "List Name", "Tags", "Emails Sent", "Last Status", "Last Sent At", "Notes",
    ])
    for cell in ws[1]:
        cell.font = Font(bold=True)

    for lead in leads:
        ws.append([
            lead.email,
            lead.name,
            lead.company_name,
            lead.phone,
            lead.city,
            lead.country,
            lead.list_name,
            lead.tags,
            lead.emails_sent_count,
            lead.last_send_status or "never_sent",
            lead.last_sent_at.strftime("%Y-%m-%d %H:%M") if lead.last_sent_at else "",
            lead.notes,
        ])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def send_single_lead_email(
    *,
    org,
    template,
    lead: MarketingLead,
    subject: str,
    user=None,
    disable_cc: bool = True,
    cc_emails: str = "",
    attachment_name: str = "",
    attachment_bytes: bytes | None = None,
    tracking_base_url: str = "",
) -> tuple[MarketingCampaign, bool, str]:
    """Immediately dispatch a 1-to-1 email to a MarketingLead and record campaign + lead tracking."""
    summary = get_org_smtp_summary(org)
    if not summary["configured"]:
        raise ValueError("SMTP server is not configured for this organization. Configure SMTP in Settings first.")

    sender_email = summary["from_email"] or summary["smtp_user"]
    sender_name = summary["from_name"] or org.name
    reply_to = (summary["reply_to"] or sender_email).strip()
    cc_list = [] if disable_cc else [e.strip() for e in (cc_emails or "").split(",") if e.strip()]

    rendered_html = render_personalized_html(
        template.html_content,
        name=lead.name,
        company_name=lead.company_name,
        org_name=org.name,
    )
    plain = html_to_plain_text(rendered_html)
    final_subject = (subject or template.default_subject or f"{org.name} Update").strip()

    now_ts = timezone.now()
    resolved_base = resolve_tracking_base_url(explicit_url=tracking_base_url)
    campaign = MarketingCampaign.objects.create(
        organization=org,
        campaign_type=MarketingCampaign.TYPE_DIRECT,
        template=template,
        template_name_snapshot=template.name,
        html_snapshot=template.html_content,
        name=f"Direct: {lead.name or lead.email}",
        subject=final_subject,
        reply_to=reply_to,
        cc_emails=cc_emails,
        disable_cc=disable_cc,
        delay_seconds=0,
        status=MarketingCampaign.STATUS_SENDING,
        total_recipients=1,
        attachment_name=attachment_name,
        tracking_base_url=resolved_base,
        started_at=now_ts,
        created_by=user,
        updated_by=user,
    )
    rec = CampaignRecipient.objects.create(
        campaign=campaign,
        email=lead.email,
        name=lead.name,
        company_name=lead.company_name,
        lead=lead,
        status=CampaignRecipient.STATUS_PENDING,
    )

    link_map = (
        prepare_tracked_campaign_links(campaign, rendered_html)
        if (campaign.track_clicks and resolved_base)
        else {}
    )
    tracked_html = inject_recipient_tracking_html(
        rendered_html,
        campaign=campaign,
        recipient=rec,
        base_url=resolved_base,
        tracked_link_map=link_map,
    )

    unsub_url = (
        f"{resolved_base}/api/marketing/t/u/{rec.tracking_token}/"
        if (campaign.include_unsubscribe and resolved_base)
        else ""
    )
    msg = build_rfc_message(
        sender_name=sender_name,
        sender_email=sender_email,
        recipient_email=lead.email,
        subject=final_subject,
        html_content=tracked_html,
        plain_content=plain,
        reply_to=reply_to,
        cc_emails=cc_list,
        attachment_name=attachment_name,
        attachment_bytes=attachment_bytes,
        unsubscribe_url=unsub_url,
    )
    envelope = [lead.email] + cc_list

    server = None
    try:
        server = _open_smtp_connection(org, timeout=20)
        _send_via_open_smtp(server, org, msg, envelope, sender_email)
        done_ts = timezone.now()
        rec.status = CampaignRecipient.STATUS_SENT
        rec.delivery_outcome = CampaignRecipient.OUTCOME_ACCEPTED
        rec.smtp_code = "250"
        rec.outbound_message_id = (msg["Message-ID"] or "")[:255]
        rec.sent_at = done_ts
        rec.save(update_fields=["status", "delivery_outcome", "smtp_code", "outbound_message_id", "sent_at"])

        campaign.status = MarketingCampaign.STATUS_COMPLETED
        campaign.sent_count = 1
        campaign.completed_at = done_ts
        campaign.save(update_fields=["status", "sent_count", "completed_at"])

        MarketingLead.objects.filter(id=lead.id).update(
            emails_sent_count=F("emails_sent_count") + 1,
            last_sent_at=done_ts,
            last_send_status=CampaignRecipient.STATUS_SENT,
            last_send_error="",
            last_campaign_id=campaign.id,
        )
        return campaign, True, f"Email sent to {lead.email}."
    except Exception as exc:
        err_txt = str(exc)[:1000]
        outcome, code = classify_smtp_error(exc)
        rec.status = CampaignRecipient.STATUS_FAILED
        rec.delivery_outcome = outcome
        rec.smtp_code = code
        rec.error_message = err_txt
        rec.save(update_fields=["status", "delivery_outcome", "smtp_code", "error_message"])

        campaign.status = MarketingCampaign.STATUS_FAILED
        campaign.failed_count = 1
        campaign.last_error = err_txt
        campaign.completed_at = timezone.now()
        if outcome == CampaignRecipient.OUTCOME_NOT_ALLOWED:
            campaign.policy_blocked_count = 1
        elif outcome == CampaignRecipient.OUTCOME_SPAM_REJECTED:
            campaign.spam_rejected_count = 1
        elif outcome in (CampaignRecipient.OUTCOME_BOUNCED_HARD, CampaignRecipient.OUTCOME_BOUNCED_SOFT):
            campaign.bounced_count = 1
        campaign.save(
            update_fields=[
                "status",
                "failed_count",
                "last_error",
                "completed_at",
                "policy_blocked_count",
                "spam_rejected_count",
                "bounced_count",
            ]
        )

        MarketingLead.objects.filter(id=lead.id).update(
            last_send_status=CampaignRecipient.STATUS_FAILED,
            last_send_error=err_txt,
            last_campaign_id=campaign.id,
        )
        return campaign, False, err_txt
    finally:
        if server:
            try:
                server.quit()
            except Exception:
                pass


_ANCHOR_HREF_RE = re.compile(
    r'(<a\b[^>]*?\bhref\s*=\s*)(["\'])(https?://[^"\']+)\2([^>]*>)(.*?)</a>',
    flags=re.IGNORECASE | re.DOTALL,
)


def resolve_tracking_base_url(request=None, campaign=None, explicit_url: str = "") -> str:
    """Resolve HTTPS tracking base URL safely from settings, campaign snapshot, or incoming request."""
    env_url = (getattr(settings, "PUBLIC_BACKEND_URL", "") or "").strip().rstrip("/")
    if env_url:
        return env_url
    if explicit_url:
        return explicit_url.strip().rstrip("/")
    if campaign and getattr(campaign, "tracking_base_url", ""):
        return campaign.tracking_base_url.strip().rstrip("/")
    if request is not None:
        return request.build_absolute_uri("/").rstrip("/")
    return ""


def prepare_tracked_campaign_links(campaign: MarketingCampaign, html: str) -> dict[str, CampaignTrackedLink]:
    """Pre-register all http(s) anchor links in a campaign HTML template cleanly before batch dispatch."""
    link_map: dict[str, CampaignTrackedLink] = {
        obj.original_url: obj for obj in CampaignTrackedLink.objects.filter(campaign=campaign)
    }
    for m in _ANCHOR_HREF_RE.finditer(html or ""):
        url = (m.group(3) or "").strip()
        if not url or "/api/marketing/t/" in url:
            continue
        if url not in link_map:
            raw_label = re.sub(r"<[^>]+>", "", m.group(5) or "")
            label = re.sub(r"\s+", " ", raw_label).strip()[:190] or url[:190]
            obj, _ = CampaignTrackedLink.objects.get_or_create(
                campaign=campaign,
                original_url=url[:1000],
                defaults={"label": label},
            )
            link_map[url] = obj
    return link_map


def inject_recipient_tracking_html(
    html: str,
    *,
    campaign: MarketingCampaign,
    recipient: CampaignRecipient,
    base_url: str,
    tracked_link_map: dict[str, CampaignTrackedLink] | None = None,
) -> str:
    """Rewrite tracked links + inject unsubscribe footer + append 1x1 open pixel cleanly."""
    if not base_url or not html:
        return html

    out = html
    rec_token = str(recipient.tracking_token)

    if campaign.track_clicks and tracked_link_map:
        def _replace_anchor(match):
            prefix, quote, orig_url, rest, inner = match.groups()
            link_obj = tracked_link_map.get(orig_url.strip())
            if not link_obj:
                return match.group(0)
            tracked_href = f"{base_url}/api/marketing/t/c/{link_obj.token}/?r={rec_token}"
            return f"{prefix}{quote}{tracked_href}{quote}{rest}{inner}</a>"

        out = _ANCHOR_HREF_RE.sub(_replace_anchor, out)

    additions = []
    if campaign.include_unsubscribe and "/api/marketing/t/u/" not in out:
        unsub_url = f"{base_url}/api/marketing/t/u/{rec_token}/"
        additions.append(
            f'<div style="text-align:center;padding:14px 12px;font-family:Arial,sans-serif;'
            f'font-size:11px;color:#64748b;">'
            f'Prefer not to receive promotional emails? '
            f'<a href="{unsub_url}" style="color:#475569;text-decoration:underline;">Unsubscribe here</a>.'
            f"</div>"
        )

    if campaign.track_opens:
        pixel_url = f"{base_url}/api/marketing/t/o/{rec_token}.gif"
        additions.append(
            f'<img src="{pixel_url}" width="1" height="1" alt="" '
            f'style="display:none;width:1px;height:1px;border:0;overflow:hidden;" />'
        )

    if additions:
        snippet = "\n".join(additions)
        if re.search(r"</body>", out, flags=re.IGNORECASE):
            out = re.sub(r"</body>", f"{snippet}\n</body>", out, count=1, flags=re.IGNORECASE)
        else:
            out = f"{out}\n{snippet}"
    return out
