import email
import imaplib
import json
import logging
import re
import smtplib
import urllib.parse
import urllib.request
from email.header import decode_header
from email.utils import parseaddr

from django.db.models import F
from django.utils import timezone

from apps.organizations.models import Organization

from .models import (
    CampaignRecipient,
    MarketingCampaign,
    MarketingDomainBlock,
    MarketingLead,
    MarketingSuppression,
)

logger = logging.getLogger(__name__)

ROLE_EMAIL_PREFIXES = (
    "noreply@",
    "no-reply@",
    "donotreply@",
    "do-not-reply@",
    "mailer-daemon@",
    "postmaster@",
    "bounce@",
)


def extract_email_domain(raw_email: str) -> str:
    em = (raw_email or "").strip().lower()
    if "@" not in em:
        return ""
    return em.rsplit("@", 1)[-1].strip()


def is_domain_or_role_blocked(email_addr: str, blocked_domains: set[str]) -> tuple[bool, str]:
    em = (email_addr or "").strip().lower()
    if not em:
        return True, "empty_email"
    for prefix in ROLE_EMAIL_PREFIXES:
        if em.startswith(prefix):
            return True, f"Role/system address ({prefix.rstrip('@')})"
    dom = extract_email_domain(em)
    if dom and dom in blocked_domains:
        return True, f"Domain @{dom} is on Marketing Restricted/Blocked Domains list"
    return False, ""


def classify_smtp_error(exc: Exception) -> tuple[str, str]:
    """Map smtplib exceptions & messages to structured CampaignRecipient.delivery_outcome + smtp_code."""
    smtp_code = ""
    if isinstance(exc, smtplib.SMTPResponseException):
        smtp_code = str(getattr(exc, "smtp_code", "") or "")
    elif isinstance(exc, smtplib.SMTPRecipientsRefused) and getattr(exc, "recipients", None):
        first_err = next(iter(exc.recipients.values()), None)
        if isinstance(first_err, tuple) and first_err:
            smtp_code = str(first_err[0] or "")

    raw = str(exc or "")
    lower = raw.lower()
    if not smtp_code:
        m = re.search(r"\b([45]\d{2})\b", raw)
        if m:
            smtp_code = m.group(1)

    if any(k in lower for k in ("spam", "spamhaus", "blacklisted", "blocklist", "rbl", "dmarc", "5.7.26", "5.7.25")):
        return CampaignRecipient.OUTCOME_SPAM_REJECTED, smtp_code or "550"

    if any(
        k in lower
        for k in (
            "policy",
            "not permitted",
            "not allowed",
            "prohibited",
            "administrative prohibition",
            "sendasdenied",
            "denied",
            "5.7.1",
            "5.7.13",
            "5.4.1",
            "restricted",
            "relay access denied",
        )
    ) or smtp_code in ("554", "571"):
        return CampaignRecipient.OUTCOME_NOT_ALLOWED, smtp_code or "550"

    if any(
        k in lower
        for k in (
            "user unknown",
            "no such user",
            "does not exist",
            "unknown user",
            "invalid recipient",
            "mailbox unavailable",
            "mailbox not found",
            "recipient address rejected",
            "5.1.1",
            "5.1.10",
            "5.1.2",
        )
    ) or smtp_code in ("550", "551", "553"):
        return CampaignRecipient.OUTCOME_BOUNCED_HARD, smtp_code or "550"

    if smtp_code.startswith("4") or smtp_code == "552" or any(
        k in lower for k in ("try again", "mailbox full", "over quota", "rate limit", "throttl", "temporarily")
    ):
        return CampaignRecipient.OUTCOME_BOUNCED_SOFT, smtp_code or "451"

    return CampaignRecipient.OUTCOME_FAILED, smtp_code


def _doh_txt_records(name: str) -> list[str]:
    try:
        url = f"https://cloudflare-dns.com/dns-query?name={urllib.parse.quote(name)}&type=TXT"
        req = urllib.request.Request(url, headers={"Accept": "application/dns-json", "User-Agent": "AnantaCRM/1.0"})
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
        answers = data.get("Answer") or []
        return [str(a.get("data") or "").strip('"') for a in answers if a.get("data")]
    except Exception:
        return []


def _doh_has_record(name: str, rtype: str = "CNAME") -> bool:
    try:
        url = f"https://cloudflare-dns.com/dns-query?name={urllib.parse.quote(name)}&type={rtype}"
        req = urllib.request.Request(url, headers={"Accept": "application/dns-json", "User-Agent": "AnantaCRM/1.0"})
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
        return bool(data.get("Answer"))
    except Exception:
        return False


def check_domain_dns_auth(domain: str) -> dict:
    """Fast DNS SPF / DKIM / DMARC diagnostic via DNS-over-HTTPS (non-blocking, <=6s)."""
    dom = (domain or "").strip().lower().lstrip("@")
    if not dom or "." not in dom:
        return {"domain": dom, "spf_ok": False, "dkim_ok": False, "dmarc_ok": False, "warnings": ["Invalid sender domain."]}

    root_txts = _doh_txt_records(dom)
    spf_records = [t for t in root_txts if "v=spf1" in t.lower()]
    dmarc_txts = _doh_txt_records(f"_dmarc.{dom}")
    dmarc_records = [t for t in dmarc_txts if "v=dmarc1" in t.lower()]

    dkim_sel1 = _doh_has_record(f"selector1._domainkey.{dom}", "CNAME") or _doh_has_record(
        f"selector1._domainkey.{dom}", "TXT"
    )
    dkim_default = _doh_has_record(f"default._domainkey.{dom}", "TXT") or _doh_has_record(
        f"google._domainkey.{dom}", "TXT"
    )
    dkim_ok = bool(dkim_sel1 or dkim_default)

    warnings = []
    if not spf_records:
        warnings.append(f"No SPF record found on {dom}.")
    if not dkim_ok:
        warnings.append(f"No DKIM record found (checked selector1/default/google._domainkey.{dom}) — enable DKIM to reduce Spam placement.")
    if not dmarc_records:
        warnings.append(f"No DMARC TXT record found at _dmarc.{dom}.")

    return {
        "domain": dom,
        "spf_ok": bool(spf_records),
        "spf_record": spf_records[0] if spf_records else "",
        "dkim_ok": dkim_ok,
        "dmarc_ok": bool(dmarc_records),
        "dmarc_record": dmarc_records[0] if dmarc_records else "",
        "warnings": warnings,
    }


def dispatch_due_scheduled_campaigns() -> int:
    """Launch any MarketingCampaign whose `scheduled_for` timestamp has arrived."""
    from .services import dispatch_campaign_async

    now_ts = timezone.now()
    due_ids = list(
        MarketingCampaign.objects.filter(
            status=MarketingCampaign.STATUS_SCHEDULED,
            scheduled_for__lte=now_ts,
        ).values_list("id", flat=True)[:20]
    )
    launched = 0
    for cid in due_ids:
        updated = MarketingCampaign.objects.filter(
            id=cid, status=MarketingCampaign.STATUS_SCHEDULED
        ).update(status=MarketingCampaign.STATUS_SENDING, started_at=now_ts)
        if updated:
            dispatch_campaign_async(cid)
            launched += 1
    return launched


def _decode_mime_header(val: str | None) -> str:
    if not val:
        return ""
    parts = decode_header(val)
    out = []
    for text, enc in parts:
        if isinstance(text, bytes):
            out.append(text.decode(enc or "utf-8", errors="replace"))
        else:
            out.append(str(text))
    return "".join(out).strip()


def _open_imap(org: Organization, timeout: int = 12):
    host = (org.imap_host or "").strip()
    user = (org.imap_user or "").strip()
    pwd = (org.imap_password or "").strip()
    port = int(org.imap_port or 993)
    if not host or not user or not pwd:
        raise ValueError("IMAP host, username, and password are required.")
    if getattr(org, "imap_use_ssl", True):
        conn = imaplib.IMAP4_SSL(host, port, timeout=timeout)
    else:
        conn = imaplib.IMAP4(host, port, timeout=timeout)
    conn.login(user, pwd)
    return conn


def test_org_imap(org: Organization) -> dict:
    conn = None
    try:
        conn = _open_imap(org, timeout=12)
        status_code, data = conn.select("INBOX", readonly=True)
        total = int(data[0]) if status_code == "OK" and data and data[0] else 0
        return {"ok": True, "message": f"IMAP connected successfully ({total} messages in INBOX)."}
    finally:
        if conn is not None:
            try:
                conn.logout()
            except Exception:
                pass


def sync_org_imap_campaign_signals(org: Organization, max_messages: int = 80) -> dict:
    """Zero-AI header/DSN collector for async NDR bounces ('not allowed'/550) & OOO auto-replies."""
    if not (org.imap_host and org.imap_user and org.imap_password):
        return {"skipped": True, "reason": "IMAP not configured"}

    conn = None
    bounces_updated = 0
    auto_replies_updated = 0
    max_uid = int(org.imap_last_uid or 0)
    now_ts = timezone.now()

    try:
        conn = _open_imap(org, timeout=15)
        st, _ = conn.select("INBOX", readonly=True)
        if st != "OK":
            return {"ok": False, "error": "Could not select INBOX"}

        criteria = f"UID {max_uid + 1}:*" if max_uid > 0 else "ALL"
        typ, data = conn.uid("SEARCH", None, criteria)
        if typ != "OK" or not data or not data[0]:
            return {"ok": True, "scanned": 0, "bounces": 0, "auto_replies": 0}

        uids = [int(x) for x in data[0].split() if x.isdigit()]
        if max_uid == 0 and len(uids) > max_messages:
            uids = uids[-max_messages:]
        else:
            uids = uids[:max_messages]

        for uid in uids:
            if uid > max_uid:
                max_uid = uid
            f_typ, msg_data = conn.uid("FETCH", str(uid), "(RFC822)")
            if f_typ != "OK" or not msg_data or not isinstance(msg_data[0], tuple):
                continue

            msg = email.message_from_bytes(msg_data[0][1])
            from_addr = parseaddr(msg.get("From") or "")[1].strip().lower()
            subj = _decode_mime_header(msg.get("Subject"))
            in_reply_to = (msg.get("In-Reply-To") or "").strip()
            refs = (msg.get("References") or "").strip()
            auto_sub = (msg.get("Auto-Submitted") or "").strip().lower()
            x_auto = (msg.get("X-Auto-Response-Suppress") or "").strip().lower()
            failed_hdr = (msg.get("X-Failed-Recipients") or "").strip().lower()

            is_dsn = (
                "mailer-daemon" in from_addr
                or "postmaster" in from_addr
                or msg.get_content_type() == "multipart/report"
                or bool(failed_hdr)
                or any(k in subj.lower() for k in ("undeliverable", "delivery status notification", "returned mail", "mail delivery failed"))
            )
            is_auto_reply = (
                not is_dsn
                and (
                    auto_sub in ("auto-replied", "auto-generated")
                    or bool(x_auto)
                    or subj.lower().startswith(("automatic reply:", "out of office", "auto:", "re: automatic"))
                )
            )
            if not is_dsn and not is_auto_reply:
                continue

            # Extract text body / DSN diagnostics
            body_text = ""
            dsn_recipient = failed_hdr
            diag_text = ""
            if msg.is_multipart():
                for part in msg.walk():
                    ctype = part.get_content_type()
                    raw_payload = part.get_payload(decode=True)
                    txt = raw_payload.decode("utf-8", errors="replace") if raw_payload else str(part.get_payload() or "")
                    if ctype == "message/delivery-status":
                        m_rec = re.search(r"Final-Recipient:\s*[^;]+;\s*([^\s\r\n]+)", txt, re.I)
                        if m_rec and not dsn_recipient:
                            dsn_recipient = m_rec.group(1).strip().lower()
                        m_diag = re.search(r"Diagnostic-Code:\s*(.+)", txt, re.I)
                        if m_diag:
                            diag_text = m_diag.group(1).strip()
                    elif ctype == "text/plain" and not body_text:
                        body_text = txt
            else:
                raw_payload = msg.get_payload(decode=True)
                body_text = raw_payload.decode("utf-8", errors="replace") if raw_payload else ""

            msg_ids = [tok.strip() for tok in f"{in_reply_to} {refs}".split() if "@" in tok]
            rec = None
            if msg_ids:
                rec = (
                    CampaignRecipient.objects.select_related("campaign", "lead")
                    .filter(campaign__organization=org, outbound_message_id__in=msg_ids)
                    .order_by("-id")
                    .first()
                )
            lookup_email = dsn_recipient or (from_addr if is_auto_reply else "")
            if not rec and lookup_email:
                rec = (
                    CampaignRecipient.objects.select_related("campaign", "lead")
                    .filter(campaign__organization=org, email__iexact=lookup_email)
                    .order_by("-sent_at", "-id")
                    .first()
                )
            if not rec:
                continue

            if is_dsn:
                combined_diag = f"{diag_text} {body_text[:400]}".strip()
                outcome, code = classify_smtp_error(RuntimeError(combined_diag))
                if outcome == CampaignRecipient.OUTCOME_FAILED:
                    outcome = CampaignRecipient.OUTCOME_BOUNCED_HARD
                CampaignRecipient.objects.filter(id=rec.id).update(
                    status=CampaignRecipient.STATUS_FAILED,
                    delivery_outcome=outcome,
                    smtp_code=code,
                    error_message=(diag_text or subj or "Delayed NDR Bounce")[:1000],
                )
                upd = {"failed_count": F("failed_count") + 1}
                if outcome == CampaignRecipient.OUTCOME_NOT_ALLOWED:
                    upd["policy_blocked_count"] = F("policy_blocked_count") + 1
                elif outcome == CampaignRecipient.OUTCOME_SPAM_REJECTED:
                    upd["spam_rejected_count"] = F("spam_rejected_count") + 1
                elif outcome in (CampaignRecipient.OUTCOME_BOUNCED_HARD, CampaignRecipient.OUTCOME_BOUNCED_SOFT):
                    upd["bounced_count"] = F("bounced_count") + 1
                MarketingCampaign.objects.filter(id=rec.campaign_id).update(**upd)
                if outcome == CampaignRecipient.OUTCOME_BOUNCED_HARD:
                    MarketingSuppression.objects.get_or_create(
                        organization=org,
                        email=rec.email.lower(),
                        defaults={"reason": MarketingSuppression.REASON_BOUNCED, "notes": (diag_text or subj)[:240]},
                    )
                if rec.lead_id:
                    MarketingLead.objects.filter(id=rec.lead_id).update(
                        last_send_status=CampaignRecipient.STATUS_FAILED,
                        last_send_error=(diag_text or subj)[:400],
                    )
                bounces_updated += 1

            elif is_auto_reply and rec.delivery_outcome != CampaignRecipient.OUTCOME_AUTO_REPLIED:
                clean_snip = re.sub(r"\s+", " ", body_text).strip()[:380]
                CampaignRecipient.objects.filter(id=rec.id).update(
                    delivery_outcome=CampaignRecipient.OUTCOME_AUTO_REPLIED,
                    auto_reply_subject=subj[:250],
                    auto_reply_snippet=clean_snip,
                    auto_reply_at=now_ts,
                )
                MarketingCampaign.objects.filter(id=rec.campaign_id).update(
                    auto_replied_count=F("auto_replied_count") + 1
                )
                auto_replies_updated += 1

        if max_uid > int(org.imap_last_uid or 0):
            Organization.objects.filter(id=org.id).update(imap_last_uid=max_uid)

        return {"ok": True, "scanned": len(uids), "bounces": bounces_updated, "auto_replies": auto_replies_updated}
    except Exception as exc:
        logger.warning("IMAP campaign signal sync error for %s: %s", org.slug, exc)
        return {"ok": False, "error": str(exc)}
    finally:
        if conn is not None:
            try:
                conn.logout()
            except Exception:
                pass
