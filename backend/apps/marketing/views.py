import csv
import io
import json
import logging

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Q
from django.http import HttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import get_effective_permissions_dict, has_permission
from apps.clients.models import Client, ClientGroup
from apps.core.modules import ADD, DELETE, EDIT, EXPORT, MARKETING, SUBMIT, VIEW
from apps.core.viewsets import ModuleViewSet
from apps.organizations.models import Organization

from .automations import (
    STARTER_RULE_PRESETS,
    dispatch_whatsapp_message,
    find_matching_targets,
    handle_inbound_whatsapp_webhook,
    run_due_automations,
)
from .campaign_analytics import build_individual_campaign_analytics
from .dashboard_service import build_marketing_dashboard
from .deliverability import (
    check_domain_dns_auth,
    dispatch_due_scheduled_campaigns,
    extract_email_domain,
    is_domain_or_role_blocked,
    sync_org_imap_campaign_signals,
    test_org_imap,
)
from .models import (
    AutomationExecutionLog,
    AutomationRule,
    CampaignRecipient,
    CampaignTrackedLink,
    EmailTemplate,
    EmailTrackingEvent,
    MarketingCampaign,
    MarketingDomainBlock,
    MarketingLead,
    MarketingLeadGroup,
    MarketingLeadImportBatch,
    MarketingSuppression,
    remove_template_from_disk,
)
from .serializers import (
    AutomationExecutionLogSerializer,
    AutomationRuleSerializer,
    CampaignRecipientSerializer,
    CampaignTrackedLinkSerializer,
    EmailTemplateDetailSerializer,
    EmailTemplateListSerializer,
    EmailTemplateWriteSerializer,
    EmailTrackingEventSerializer,
    MarketingCampaignSerializer,
    MarketingDomainBlockSerializer,
    MarketingLeadGroupSerializer,
    MarketingLeadSerializer,
    MarketingSuppressionSerializer,
)
from .services import (
    auto_detect_column_mapping,
    build_leads_export_xlsx,
    build_sample_leads_xlsx,
    dispatch_campaign_async,
    extract_tabular_rows,
    get_org_smtp_summary,
    normalize_valid_email,
    parse_leads_with_mapping,
    parse_recipients_from_text,
    parse_recipients_from_upload,
    resolve_tracking_base_url,
    send_single_lead_email,
    send_single_test_email,
    test_smtp_dry_run,
)

logger = logging.getLogger(__name__)


def _deny_portal_client(user):
    if getattr(user, "is_portal_client", False):
        raise PermissionDenied("Marketing module is restricted to internal staff.")


def _parse_id_list(data, key: str) -> list[int]:
    import json
    if hasattr(data, "getlist"):
        items = data.getlist(key)
        if len(items) > 1:
            return [int(x) for x in items if str(x).strip().isdigit()]
    raw = data.get(key)
    if isinstance(raw, list):
        return [int(x) for x in raw if str(x).isdigit()]
    if isinstance(raw, int):
        return [raw]
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [int(x) for x in parsed if str(x).isdigit()]
            if isinstance(parsed, int):
                return [parsed]
        except Exception:
            pass
        return [int(x.strip()) for x in raw.split(",") if x.strip().isdigit()]
    return []


def _parse_email_list(data, key: str) -> set[str]:
    import json
    tokens: list[str] = []
    if hasattr(data, "getlist"):
        items = data.getlist(key)
        if len(items) > 1:
            tokens = [str(x) for x in items]
    if not tokens:
        raw = data.get(key)
        if isinstance(raw, list):
            tokens = [str(x) for x in raw]
        elif isinstance(raw, str) and raw.strip():
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    tokens = [str(x) for x in parsed]
                else:
                    tokens = raw.split(",")
            except Exception:
                tokens = raw.split(",")
    out: set[str] = set()
    for t in tokens:
        em = normalize_valid_email(t)
        if em:
            out.add(em)
    return out


def _wrap_custom_email_html(raw_html: str, org_name: str = "") -> str:
    """Wrap fragment HTML from the visual custom email editor in a clean responsive shell."""
    txt = (raw_html or "").strip()
    if not txt:
        return ""
    lower = txt.lower()
    if "<html" in lower or "<body" in lower:
        return txt
    footer_note = f"<p style=\"margin:24px 0 0;font-size:12px;color:#64748b;\">{org_name}</p>" if org_name else ""
    return (
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head>"
        "<body style=\"margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;\">"
        "<div style=\"max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;"
        "padding:28px 28px;font-size:14px;line-height:1.65;color:#1e293b;\">"
        f"{txt}{footer_note}"
        "</div></body></html>"
    )


class MarketingWorkspaceView(APIView):
    """Single lightweight bootstrap payload for `/marketing`: active org, SMTP status, templates, CRM recipients & perms."""

    def get(self, request):
        _deny_portal_client(request.user)
        if not has_permission(request.user, MARKETING, VIEW):
            raise PermissionDenied("You do not have permission to view Marketing.")

        org = getattr(request, "organization", None)
        if not org:
            return Response({"detail": "No active organization."}, status=400)

        templates_qs = EmailTemplate.objects.filter(organization=org, is_active=True).select_related("created_by")
        templates = list(templates_qs)

        clients = list(
            Client.objects.filter(organization=org, is_deleted=False)
            .exclude(email="")
            .select_related("company")
            .order_by("client_name")
        )
        client_rows = [
            {
                "id": c.id,
                "client_name": c.client_name,
                "email": c.email.strip(),
                "client_type": c.client_type,
                "company_name": c.company.company_name if c.company_id else "",
            }
            for c in clients
        ]

        groups = list(
            ClientGroup.objects.filter(organization=org, is_deleted=False)
            .prefetch_related("clients")
            .order_by("name")
        )
        group_rows = [
            {
                "id": g.id,
                "name": g.name,
                "color": g.color,
                "client_ids": [c.id for c in g.clients.all() if not c.is_deleted and (c.email or "").strip()],
            }
            for g in groups
        ]

        perms = get_effective_permissions_dict(request.user).get(MARKETING, {})
        lead_qs = MarketingLead.objects.filter(organization=org)
        lead_lists = list(
            lead_qs.values("list_name").annotate(count=Count("id")).order_by("list_name")
        )

        lead_groups = [
            {
                "id": g.id,
                "name": g.name,
                "color": g.color,
                "leads_count": g.leads_count,
            }
            for g in MarketingLeadGroup.objects.filter(organization=org)
            .annotate(leads_count=Count("leads", distinct=True))
            .order_by("name")
        ]

        return Response(
            {
                "organization": {
                    "id": org.id,
                    "name": org.name,
                    "slug": org.slug,
                    "primary_color": org.primary_color,
                    "contact_email": org.contact_email,
                },
                "smtp": get_org_smtp_summary(org),
                "has_templates": len(templates) > 0,
                "templates": EmailTemplateDetailSerializer(templates, many=True).data,
                "clients": client_rows,
                "client_groups": group_rows,
                "lead_groups": lead_groups,
                "leads_count": lead_qs.count(),
                "lead_lists": lead_lists,
                "suppressed_count": MarketingSuppression.objects.filter(organization=org).count(),
                "blocked_domains_count": MarketingDomainBlock.objects.filter(organization=org).count(),
                "permissions": perms,
            }
        )


class EmailTemplateViewSet(ModuleViewSet):
    module_name = MARKETING
    queryset = EmailTemplate.objects.select_related("organization", "created_by").all()
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    search_fields = ["name", "default_subject", "file_name"]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        _deny_portal_client(request.user)

    def get_queryset(self):
        return super().get_queryset()

    def get_serializer_class(self):
        if self.action in ("create", "update", "partial_update"):
            return EmailTemplateWriteSerializer
        if self.action == "retrieve":
            return EmailTemplateDetailSerializer
        return EmailTemplateListSerializer

    def perform_destroy(self, instance):
        rel = instance.disk_relative_path
        was_default = instance.is_default
        org = instance.organization
        super().perform_destroy(instance)
        remove_template_from_disk(rel)
        if was_default:
            nxt = EmailTemplate.objects.filter(organization=org, is_active=True).first()
            if nxt:
                nxt.is_default = True
                nxt.save(update_fields=["is_default"])

    @action(detail=True, methods=["post"], url_path="set-default")
    def set_default(self, request, pk=None):
        if not has_permission(request.user, MARKETING, EDIT):
            raise PermissionDenied("Edit permission required to change default template.")
        tpl = self.get_object()
        EmailTemplate.objects.filter(organization=tpl.organization, is_default=True).update(is_default=False)
        tpl.is_default = True
        tpl.save(update_fields=["is_default"])
        return Response(EmailTemplateDetailSerializer(tpl).data)

    @action(detail=True, methods=["get"])
    def download(self, request, pk=None):
        if not (has_permission(request.user, MARKETING, VIEW) or has_permission(request.user, MARKETING, EXPORT)):
            raise PermissionDenied("Permission denied.")
        tpl = self.get_object()
        resp = HttpResponse(tpl.html_content, content_type="text/html; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="{tpl.file_name or (tpl.slug + ".html")}"'
        return resp


class MarketingCampaignViewSet(ModuleViewSet):
    module_name = MARKETING
    queryset = (
        MarketingCampaign.objects.select_related("organization", "template", "parent_campaign", "created_by")
        .annotate(_followups_count=Count("followups", distinct=True))
        .all()
    )
    serializer_class = MarketingCampaignSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    search_fields = ["name", "subject"]
    filterset_fields = ["status", "template", "campaign_type"]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        _deny_portal_client(request.user)

    def get_queryset(self):
        qs = super().get_queryset()
        exclude_direct = str(getattr(self.request, "query_params", {}).get("exclude_direct", "")).lower()
        if exclude_direct in ("1", "true", "yes"):
            qs = qs.exclude(campaign_type=MarketingCampaign.TYPE_DIRECT)
        return qs.order_by("-created_at", "-id")

    def _require_submit(self, user):
        if not (user.is_superuser or has_permission(user, MARKETING, SUBMIT)):
            raise PermissionDenied("Submit permission on Marketing is required to dispatch emails.")

    @action(detail=False, methods=["post"], url_path="verify-smtp")
    def verify_smtp(self, request):
        self._require_submit(request.user)
        org = request.organization
        try:
            result = test_smtp_dry_run(org)
            return Response(result)
        except Exception as exc:
            return Response({"ok": False, "detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=["post"], url_path="send-test")
    def send_test(self, request):
        self._require_submit(request.user)
        org = request.organization
        template_id = request.data.get("template")
        custom_html = _wrap_custom_email_html(request.data.get("custom_html") or "", org.name)
        tpl = None
        if not custom_html:
            if template_id:
                tpl = EmailTemplate.objects.filter(id=template_id, organization=org).first()
            else:
                tpl = EmailTemplate.objects.filter(organization=org, is_active=True).order_by("-is_default", "-id").first()
            if not tpl:
                return Response(
                    {"detail": f"No email template found for {org.name}. Upload an HTML template or write a custom email."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        to_email = normalize_valid_email(request.data.get("recipient_email") or org.smtp_user or request.user.email)
        if not to_email:
            return Response({"detail": "Please provide a valid recipient email address for the test."}, status=400)

        subject = (request.data.get("subject") or (tpl.default_subject if tpl else "") or f"{org.name} Preview").strip()
        attach_file = request.FILES.get("attachment")
        attach_bytes = attach_file.read() if attach_file else None
        attach_name = attach_file.name if attach_file else ""

        try:
            res = send_single_test_email(
                org=org,
                template=tpl,
                html_content=custom_html,
                recipient_email=to_email,
                subject=subject,
                user=request.user,
                attachment_name=attach_name,
                attachment_bytes=attach_bytes,
            )
            return Response(res)
        except Exception as exc:
            return Response({"detail": f"Test dispatch failed: {exc}"}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=["post"], url_path="parse-csv")
    def parse_csv(self, request):
        org = request.organization
        upload = request.FILES.get("file")
        if not upload:
            return Response({"detail": "Please choose a .csv or .txt file."}, status=400)
        if upload.size > 5 * 1024 * 1024:
            return Response({"detail": "Leads file must be under 5 MB."}, status=400)

        valid, invalid = parse_recipients_from_upload(upload.read(), upload.name)
        suppressed_set = set(
            MarketingSuppression.objects.filter(organization=org).values_list("email", flat=True)
        )
        usable = [r for r in valid if r["email"] not in suppressed_set]
        suppressed_skipped = len(valid) - len(usable)
        return Response(
            {
                "valid_count": len(usable),
                "raw_valid_count": len(valid),
                "suppressed_skipped": suppressed_skipped,
                "invalid_count": len(invalid),
                "invalid_samples": invalid[:10],
                "recipients": usable,
            }
        )

    def create(self, request, *args, **kwargs):
        org = request.organization
        launch_now = str(request.data.get("launch_now", "true")).lower() in ("true", "1", "yes")
        if launch_now:
            self._require_submit(request.user)

        template_id = request.data.get("template")
        custom_html = _wrap_custom_email_html(request.data.get("custom_html") or "", org.name)
        custom_template_name = (request.data.get("custom_template_name") or "").strip()[:200]
        tpl = None
        if custom_html:
            final_html_snapshot = custom_html
            tpl_name_snapshot = custom_template_name or "Custom Email"
        else:
            if template_id:
                tpl = EmailTemplate.objects.filter(id=template_id, organization=org).first()
            else:
                tpl = EmailTemplate.objects.filter(organization=org, is_active=True).order_by("-is_default", "-id").first()
            if not tpl:
                return Response(
                    {"detail": f"No email template found for {org.name}. Select a template or write a custom email."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            final_html_snapshot = tpl.html_content
            tpl_name_snapshot = tpl.name

        if launch_now and not (org.smtp_host or "").strip():
            return Response(
                {"detail": "SMTP is not configured for this organization. Configure SMTP in Settings first."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        name = (request.data.get("name") or f"Campaign {timezone.now().strftime('%d %b %Y %H:%M')}").strip()
        subject = (request.data.get("subject") or (tpl.default_subject if tpl else "") or f"{org.name} Update").strip()
        reply_to = (request.data.get("reply_to") or "").strip()
        cc_emails = (request.data.get("cc_emails") or "").strip()
        bcc_emails = (request.data.get("bcc_emails") or "").strip()
        disable_cc = str(request.data.get("disable_cc", "false")).lower() in ("true", "1", "yes")
        try:
            delay_seconds = max(0.0, min(60.0, float(request.data.get("delay_seconds", 2.0))))
        except (TypeError, ValueError):
            delay_seconds = 2.0

        # Gather recipients from Excel Leads Book, Lead Groups, CRM clients, groups, manual input, and optional CSV/TXT
        recipient_map: dict[str, dict] = {}
        client_ids = _parse_id_list(request.data, "client_ids")
        group_ids = _parse_id_list(request.data, "group_ids")
        lead_ids = _parse_id_list(request.data, "lead_ids")
        lead_group_ids = _parse_id_list(request.data, "lead_group_ids")
        lead_scope = (request.data.get("lead_scope") or "").strip().lower()

        if lead_scope in ("all", "filtered"):
            l_qs = MarketingLead.objects.filter(organization=org)
            if lead_scope == "filtered":
                list_filter = (request.data.get("lead_list_name") or "").strip()
                status_filter = (request.data.get("lead_send_status") or "").strip()
                search_filter = (request.data.get("lead_search") or "").strip()
                if list_filter:
                    l_qs = l_qs.filter(list_name=list_filter)
                if status_filter == "never_sent":
                    l_qs = l_qs.filter(emails_sent_count=0)
                elif status_filter in ("sent", "failed"):
                    l_qs = l_qs.filter(last_send_status=status_filter)
                if search_filter:
                    l_qs = l_qs.filter(
                        Q(email__icontains=search_filter)
                        | Q(name__icontains=search_filter)
                        | Q(company_name__icontains=search_filter)
                        | Q(list_name__icontains=search_filter)
                        | Q(tags__icontains=search_filter)
                    )
            for l_obj in l_qs.iterator(chunk_size=500):
                em = normalize_valid_email(l_obj.email)
                if em and em not in recipient_map:
                    recipient_map[em] = {
                        "email": em,
                        "name": l_obj.name,
                        "company_name": l_obj.company_name,
                        "client_id": None,
                        "lead_id": l_obj.id,
                        "source": CampaignRecipient.SOURCE_LEAD_BOOK,
                    }

        if lead_group_ids:
            for lg in MarketingLeadGroup.objects.filter(organization=org, id__in=lead_group_ids).prefetch_related("leads"):
                for l_obj in lg.leads.all():
                    em = normalize_valid_email(l_obj.email)
                    if em and em not in recipient_map:
                        recipient_map[em] = {
                            "email": em,
                            "name": l_obj.name,
                            "company_name": l_obj.company_name,
                            "client_id": None,
                            "lead_id": l_obj.id,
                            "source": CampaignRecipient.SOURCE_LEAD_GROUP,
                        }

        if lead_ids:
            for l_obj in MarketingLead.objects.filter(organization=org, id__in=lead_ids):
                em = normalize_valid_email(l_obj.email)
                if em and em not in recipient_map:
                    recipient_map[em] = {
                        "email": em,
                        "name": l_obj.name,
                        "company_name": l_obj.company_name,
                        "client_id": None,
                        "lead_id": l_obj.id,
                        "source": CampaignRecipient.SOURCE_LEAD_BOOK,
                    }

        if group_ids:
            for g in ClientGroup.objects.filter(organization=org, is_deleted=False, id__in=group_ids).prefetch_related("clients__company"):
                for c in g.clients.all():
                    if c.is_deleted:
                        continue
                    em = normalize_valid_email(c.email)
                    if em and em not in recipient_map:
                        recipient_map[em] = {
                            "email": em,
                            "name": c.client_name,
                            "company_name": c.company.company_name if c.company_id else "",
                            "client_id": c.id,
                            "source": CampaignRecipient.SOURCE_CRM_CLIENT,
                        }

        if client_ids:
            for c in Client.objects.filter(organization=org, is_deleted=False, id__in=client_ids).select_related("company"):
                em = normalize_valid_email(c.email)
                if em and em not in recipient_map:
                    recipient_map[em] = {
                        "email": em,
                        "name": c.client_name,
                        "company_name": c.company.company_name if c.company_id else "",
                        "client_id": c.id,
                        "source": CampaignRecipient.SOURCE_CRM_CLIENT,
                    }

        manual_raw = request.data.get("manual_emails") or ""
        if manual_raw:
            manual_valid, _ = parse_recipients_from_text(str(manual_raw))
            for item in manual_valid:
                if item["email"] not in recipient_map:
                    recipient_map[item["email"]] = {
                        **item,
                        "client_id": None,
                        "source": CampaignRecipient.SOURCE_MANUAL,
                    }

        csv_upload = request.FILES.get("leads_file")
        if csv_upload:
            csv_valid, _ = parse_recipients_from_upload(csv_upload.read(), csv_upload.name)
            for item in csv_valid:
                if item["email"] not in recipient_map:
                    recipient_map[item["email"]] = {
                        **item,
                        "client_id": None,
                        "source": CampaignRecipient.SOURCE_CSV,
                    }

        if not recipient_map:
            return Response({"detail": "Please add at least one valid recipient email."}, status=400)

        # Exclude suppressed addresses, restricted domains, & manually excluded campaign contacts
        suppressed = set(MarketingSuppression.objects.filter(organization=org).values_list("email", flat=True))
        blocked_domains = set(MarketingDomainBlock.objects.filter(organization=org).values_list("domain", flat=True))
        excluded = _parse_email_list(request.data, "excluded_emails")
        suppressed_removed = 0
        domain_blocked_removed = 0
        excluded_removed = 0
        final_recipients = []
        for em, payload in recipient_map.items():
            if em in suppressed:
                suppressed_removed += 1
            elif is_domain_or_role_blocked(em, blocked_domains)[0]:
                domain_blocked_removed += 1
            elif em in excluded:
                excluded_removed += 1
            else:
                final_recipients.append(payload)

        if not final_recipients:
            return Response(
                {"detail": "All selected recipients are excluded, restricted by domain policy, or on Opt-Out list."},
                status=400,
            )

        attach_file = request.FILES.get("attachment")
        attach_name = attach_file.name if attach_file else ""
        track_opens = str(request.data.get("track_opens", "true")).lower() in ("true", "1", "yes")
        track_clicks = str(request.data.get("track_clicks", "true")).lower() in ("true", "1", "yes")
        include_unsubscribe = str(request.data.get("include_unsubscribe", "true")).lower() in ("true", "1", "yes")
        tracking_base = resolve_tracking_base_url(request=request)

        scheduled_for = None
        sched_raw = (request.data.get("scheduled_for") or "").strip()
        if sched_raw and not launch_now:
            parsed_sched = parse_datetime(sched_raw)
            if parsed_sched:
                if timezone.is_naive(parsed_sched):
                    parsed_sched = timezone.make_aware(parsed_sched, timezone.get_current_timezone())
                scheduled_for = parsed_sched

        init_status = (
            MarketingCampaign.STATUS_SENDING
            if launch_now
            else (MarketingCampaign.STATUS_SCHEDULED if scheduled_for else MarketingCampaign.STATUS_DRAFT)
        )
        req_type = (request.data.get("campaign_type") or MarketingCampaign.TYPE_BULK).strip()
        if req_type not in dict(MarketingCampaign.TYPE_CHOICES):
            req_type = MarketingCampaign.TYPE_BULK

        save_manual_to_leads = str(request.data.get("save_manual_to_leads", "true")).lower() in ("true", "1", "yes")
        manual_candidates = [r for r in final_recipients if not r.get("lead_id") and not r.get("client_id")]
        if manual_candidates:
            existing_leads = {
                em: lid
                for em, lid in MarketingLead.objects.filter(
                    organization=org, email__in=[r["email"] for r in manual_candidates]
                ).values_list("email", "id")
            }
            for r in manual_candidates:
                em_clean = r["email"].strip().lower()
                if em_clean in existing_leads:
                    r["lead_id"] = existing_leads[em_clean]
                elif save_manual_to_leads and r.get("source") == CampaignRecipient.SOURCE_MANUAL:
                    lead_obj, _ = MarketingLead.objects.get_or_create(
                        organization=org,
                        email=em_clean,
                        defaults={
                            "name": (r.get("name") or "")[:160],
                            "company_name": (r.get("company_name") or "")[:200],
                            "list_name": "Manual Quick Sends",
                            "created_by": request.user,
                            "updated_by": request.user,
                        },
                    )
                    r["lead_id"] = lead_obj.id

        with transaction.atomic():
            campaign = MarketingCampaign.objects.create(
                organization=org,
                campaign_type=req_type,
                template=tpl,
                template_name_snapshot=tpl_name_snapshot,
                html_snapshot=final_html_snapshot,
                name=name,
                subject=subject,
                reply_to=reply_to,
                cc_emails=cc_emails,
                bcc_emails=bcc_emails,
                disable_cc=disable_cc,
                delay_seconds=delay_seconds,
                track_opens=track_opens,
                track_clicks=track_clicks,
                include_unsubscribe=include_unsubscribe,
                tracking_base_url=tracking_base,
                status=init_status,
                scheduled_for=scheduled_for,
                total_recipients=len(final_recipients),
                attachment_file=attach_file,
                attachment_name=attach_name,
                started_at=timezone.now() if launch_now else None,
                created_by=request.user,
                updated_by=request.user,
            )
            CampaignRecipient.objects.bulk_create(
                [
                    CampaignRecipient(
                        campaign=campaign,
                        email=r["email"].strip().lower(),
                        name=r.get("name", ""),
                        company_name=r.get("company_name", ""),
                        source=r.get("source", CampaignRecipient.SOURCE_LEAD_BOOK),
                        client_id=r.get("client_id"),
                        lead_id=r.get("lead_id"),
                    )
                    for r in final_recipients
                ],
                batch_size=500,
            )

        self._log("create", campaign)
        if launch_now:
            dispatch_campaign_async(campaign.id)

        data = MarketingCampaignSerializer(campaign).data
        data["suppressed_skipped"] = suppressed_removed
        data["domain_blocked_skipped"] = domain_blocked_removed
        data["excluded_skipped"] = excluded_removed
        return Response(data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def launch(self, request, pk=None):
        self._require_submit(request.user)
        camp = self.get_object()
        if not (camp.organization.smtp_host or "").strip():
            return Response({"detail": "Configure SMTP in Settings before sending."}, status=400)
        if camp.status in (MarketingCampaign.STATUS_COMPLETED, MarketingCampaign.STATUS_CANCELLED):
            return Response({"detail": f"Cannot launch a {camp.status} campaign."}, status=400)
        if not camp.recipients.filter(status=CampaignRecipient.STATUS_PENDING).exists():
            return Response({"detail": "No pending recipients left to send."}, status=400)

        camp.status = MarketingCampaign.STATUS_SENDING
        if not camp.started_at:
            camp.started_at = timezone.now()
        camp.save(update_fields=["status", "started_at"])
        dispatch_campaign_async(camp.id)
        return Response(MarketingCampaignSerializer(camp).data)

    @action(detail=True, methods=["post"])
    def pause(self, request, pk=None):
        self._require_submit(request.user)
        camp = self.get_object()
        if camp.status != MarketingCampaign.STATUS_SENDING:
            return Response({"detail": "Only an active sending campaign can be paused."}, status=400)
        camp.status = MarketingCampaign.STATUS_PAUSED
        camp.save(update_fields=["status"])
        return Response(MarketingCampaignSerializer(camp).data)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        self._require_submit(request.user)
        camp = self.get_object()
        if camp.status in (MarketingCampaign.STATUS_COMPLETED, MarketingCampaign.STATUS_CANCELLED):
            return Response({"detail": f"Campaign is already {camp.status}."}, status=400)
        camp.status = MarketingCampaign.STATUS_CANCELLED
        camp.completed_at = timezone.now()
        camp.save(update_fields=["status", "completed_at"])
        return Response(MarketingCampaignSerializer(camp).data)

    @action(detail=True, methods=["post"], url_path="retry-failed")
    def retry_failed(self, request, pk=None):
        self._require_submit(request.user)
        camp = self.get_object()
        failed_qs = camp.recipients.filter(status=CampaignRecipient.STATUS_FAILED)
        failed_num = failed_qs.count()
        if failed_num == 0:
            return Response({"detail": "No failed recipients to retry."}, status=400)
        with transaction.atomic():
            failed_qs.update(status=CampaignRecipient.STATUS_PENDING, error_message="")
            camp.failed_count = 0
            camp.last_error = ""
            camp.status = MarketingCampaign.STATUS_SENDING
            camp.completed_at = None
            camp.save(update_fields=["failed_count", "last_error", "status", "completed_at"])
        dispatch_campaign_async(camp.id)
        return Response(MarketingCampaignSerializer(camp).data)

    @staticmethod
    def _filter_recipients_by_segment(qs, segment: str, link_id: str | None = None):
        seg = (segment or "all").strip().lower()
        if link_id and str(link_id).isdigit():
            qs = qs.filter(
                tracking_events__tracked_link_id=int(link_id),
                tracking_events__is_bot_suspected=False,
            ).distinct()
        if seg == "clicked":
            return qs.filter(clicked_count__gt=0)
        if seg == "opened_no_click":
            return qs.filter(opened_count__gt=0, clicked_count=0)
        if seg == "unopened":
            return qs.filter(status=CampaignRecipient.STATUS_SENT, opened_count=0)
        if seg == "not_allowed":
            return qs.filter(
                delivery_outcome__in=[CampaignRecipient.OUTCOME_NOT_ALLOWED, CampaignRecipient.OUTCOME_DOMAIN_BLOCKED]
            )
        if seg == "spam_rejected":
            return qs.filter(delivery_outcome=CampaignRecipient.OUTCOME_SPAM_REJECTED)
        if seg == "bounced":
            return qs.filter(
                delivery_outcome__in=[CampaignRecipient.OUTCOME_BOUNCED_HARD, CampaignRecipient.OUTCOME_BOUNCED_SOFT]
            )
        if seg == "auto_replied":
            return qs.filter(delivery_outcome=CampaignRecipient.OUTCOME_AUTO_REPLIED)
        if seg == "unsubscribed":
            return qs.filter(unsubscribed_at__isnull=False)
        if seg == "failed":
            return qs.filter(status=CampaignRecipient.STATUS_FAILED)
        if seg == "pending":
            return qs.filter(status=CampaignRecipient.STATUS_PENDING)
        return qs

    @action(detail=True, methods=["get"])
    def recipients(self, request, pk=None):
        camp = self.get_object()
        qs = camp.recipients.select_related("client").all()
        st = request.query_params.get("status")
        if st:
            qs = qs.filter(status=st)
        seg = request.query_params.get("segment")
        link_id = request.query_params.get("link_id")
        if seg or link_id:
            qs = self._filter_recipients_by_segment(qs, seg or "all", link_id=link_id)
        src = (request.query_params.get("source") or "").strip().lower()
        if src:
            qs = qs.filter(source=src)
        q = (request.query_params.get("search") or "").strip()
        if q:
            qs = qs.filter(Q(email__icontains=q) | Q(name__icontains=q) | Q(company_name__icontains=q))
        page = self.paginate_queryset(qs)
        if page is not None:
            return self.get_paginated_response(CampaignRecipientSerializer(page, many=True).data)
        return Response(CampaignRecipientSerializer(qs[:200], many=True).data)

    @action(detail=True, methods=["get"], url_path="export-csv")
    def export_csv(self, request, pk=None):
        if not (has_permission(request.user, MARKETING, EXPORT) or has_permission(request.user, MARKETING, VIEW)):
            raise PermissionDenied("Permission denied.")
        camp = self.get_object()
        seg = (request.query_params.get("segment") or "all").strip().lower()
        qs = self._filter_recipients_by_segment(camp.recipients.all(), seg)
        src = (request.query_params.get("source") or "").strip().lower()
        if src:
            qs = qs.filter(source=src)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["Email", "Name", "Company", "Source", "Status", "Delivery Outcome", "SMTP Code", "Opens", "Clicks", "Error", "Sent At"])
        for r in qs.iterator():
            writer.writerow([
                r.email,
                r.name,
                r.company_name,
                r.source,
                r.status,
                r.delivery_outcome,
                r.smtp_code,
                r.opened_count,
                r.clicked_count,
                r.error_message,
                r.sent_at.isoformat() if r.sent_at else "",
            ])
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="campaign_{camp.id}_{seg}.csv"'
        return resp

    @action(detail=True, methods=["get"])
    def analytics(self, request, pk=None):
        camp = self.get_object()
        return Response(build_individual_campaign_analytics(camp))

    @action(detail=True, methods=["post"])
    def rerun(self, request, pk=None):
        """Re-run an entire campaign or launch a targeted follow-up wave on unopened/warm/clicked/failed contacts."""
        self._require_submit(request.user)
        orig = self.get_object()
        org = request.organization
        segment = (request.data.get("segment") or "all").strip().lower()
        if segment not in ("all", "unopened", "opened_no_click", "clicked", "failed"):
            return Response({"detail": "Invalid segment. Use all, unopened, opened_no_click, clicked, or failed."}, status=400)

        launch_now = str(request.data.get("launch_now", "true")).lower() in ("true", "1", "yes")
        template_id = request.data.get("template")
        tpl = (
            EmailTemplate.objects.filter(id=template_id, organization=org).first()
            if template_id
            else orig.template
        )
        html_content = (tpl.html_content if tpl else orig.html_snapshot) or ""
        if not html_content.strip():
            return Response({"detail": "No HTML template content available to re-run this campaign."}, status=400)

        src_qs = self._filter_recipients_by_segment(orig.recipients.all(), segment)
        suppressed = set(MarketingSuppression.objects.filter(organization=org).values_list("email", flat=True))
        blocked_domains = set(MarketingDomainBlock.objects.filter(organization=org).values_list("domain", flat=True))

        recipients_to_clone = []
        seen = set()
        for r in src_qs.iterator(chunk_size=500):
            em = (r.email or "").strip().lower()
            if not em or em in seen or em in suppressed or is_domain_or_role_blocked(em, blocked_domains)[0]:
                continue
            seen.add(em)
            recipients_to_clone.append(r)

        if not recipients_to_clone:
            return Response({"detail": f"No eligible recipients found for segment '{segment}'."}, status=400)

        seg_labels = {
            "all": "Re-Run",
            "unopened": "Follow-Up (Unopened)",
            "opened_no_click": "Follow-Up (Warm Opened)",
            "clicked": "Follow-Up (Hot Clickers)",
            "failed": "Retry Run",
        }
        new_name = (request.data.get("name") or f"{orig.name} — {seg_labels.get(segment, 'Re-Run')}").strip()[:200]
        new_subj = (request.data.get("subject") or orig.subject).strip()[:255]
        try:
            delay_seconds = max(0.0, min(60.0, float(request.data.get("delay_seconds", orig.delay_seconds or 2.0))))
        except (TypeError, ValueError):
            delay_seconds = float(orig.delay_seconds or 2.0)

        scheduled_for = None
        sched_raw = (request.data.get("scheduled_for") or "").strip()
        if sched_raw and not launch_now:
            parsed_sched = parse_datetime(sched_raw)
            if parsed_sched:
                if timezone.is_naive(parsed_sched):
                    parsed_sched = timezone.make_aware(parsed_sched, timezone.get_current_timezone())
                scheduled_for = parsed_sched

        init_status = (
            MarketingCampaign.STATUS_SENDING
            if launch_now
            else (MarketingCampaign.STATUS_SCHEDULED if scheduled_for else MarketingCampaign.STATUS_DRAFT)
        )

        with transaction.atomic():
            new_camp = MarketingCampaign.objects.create(
                organization=org,
                campaign_type=MarketingCampaign.TYPE_RERUN if segment == "all" else MarketingCampaign.TYPE_FOLLOWUP,
                parent_campaign=orig,
                rerun_segment=segment,
                template=tpl,
                template_name_snapshot=(tpl.name if tpl else orig.template_name_snapshot),
                html_snapshot=html_content,
                name=new_name,
                subject=new_subj,
                reply_to=orig.reply_to,
                cc_emails=orig.cc_emails,
                bcc_emails=orig.bcc_emails,
                disable_cc=orig.disable_cc,
                delay_seconds=delay_seconds,
                track_opens=orig.track_opens,
                track_clicks=orig.track_clicks,
                include_unsubscribe=orig.include_unsubscribe,
                tracking_base_url=resolve_tracking_base_url(request=request),
                status=init_status,
                scheduled_for=scheduled_for,
                total_recipients=len(recipients_to_clone),
                attachment_file=orig.attachment_file,
                attachment_name=orig.attachment_name,
                started_at=timezone.now() if launch_now else None,
                created_by=request.user,
                updated_by=request.user,
            )
            CampaignRecipient.objects.bulk_create(
                [
                    CampaignRecipient(
                        campaign=new_camp,
                        email=r.email.strip().lower(),
                        name=r.name,
                        company_name=r.company_name,
                        source=r.source,
                        client_id=r.client_id,
                        lead_id=r.lead_id,
                    )
                    for r in recipients_to_clone
                ],
                batch_size=500,
            )

        self._log("create", new_camp)
        if launch_now:
            dispatch_campaign_async(new_camp.id)

        return Response(MarketingCampaignSerializer(new_camp).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="clone-payload")
    def clone_payload(self, request, pk=None):
        """Return settings and active emails to load an existing campaign into Send Campaign composer."""
        camp = self.get_object()
        org = request.organization
        suppressed = set(MarketingSuppression.objects.filter(organization=org).values_list("email", flat=True))
        recs = [
            r
            for r in camp.recipients.all()[:500]
            if r.email.lower() not in suppressed
        ]
        manual_emails = ", ".join(
            r.email
            for r in recs
            if r.source == CampaignRecipient.SOURCE_MANUAL or (not r.client_id and not r.lead_id)
        )
        return Response({
            "campaign_id": camp.id,
            "name": f"{camp.name} (Copy)",
            "template": camp.template_id,
            "custom_html": camp.html_snapshot if not camp.template_id else "",
            "subject": camp.subject,
            "reply_to": camp.reply_to,
            "cc_emails": camp.cc_emails,
            "bcc_emails": camp.bcc_emails,
            "disable_cc": camp.disable_cc,
            "delay_seconds": str(camp.delay_seconds),
            "track_opens": camp.track_opens,
            "track_clicks": camp.track_clicks,
            "include_unsubscribe": camp.include_unsubscribe,
            "client_ids": [r.client_id for r in recs if r.client_id],
            "lead_ids": [r.lead_id for r in recs if r.lead_id and r.source != CampaignRecipient.SOURCE_MANUAL],
            "manual_emails": manual_emails,
            "total_eligible": len(recs),
        })

    @action(detail=True, methods=["post"], url_path="save-segment-group")
    def save_segment_group(self, request, pk=None):
        """Save recipients of any campaign analytics segment straight into a reusable MarketingLeadGroup."""
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, ADD)):
            raise PermissionDenied("Add permission on Marketing is required.")
        camp = self.get_object()
        org = request.organization
        segment = (request.data.get("segment") or "clicked").strip().lower()
        group_id = request.data.get("group_id")
        group_name = (request.data.get("group_name") or "").strip()

        if group_id:
            group = MarketingLeadGroup.objects.filter(id=group_id, organization=org).first()
            if not group:
                return Response({"detail": "Lead group not found."}, status=404)
        else:
            if not group_name:
                group_name = f"{camp.name[:80]} — {segment.replace('_', ' ').title()}"
            group, _ = MarketingLeadGroup.objects.get_or_create(
                organization=org,
                name=group_name[:150],
                defaults={"color": request.data.get("color") or "#881337", "created_by": request.user, "updated_by": request.user},
            )

        recs = list(self._filter_recipients_by_segment(camp.recipients.all(), segment))
        lead_ids_to_add = []
        for r in recs:
            if r.lead_id:
                lead_ids_to_add.append(r.lead_id)
            else:
                lead_obj, _ = MarketingLead.objects.get_or_create(
                    organization=org,
                    email=r.email.strip().lower(),
                    defaults={
                        "name": r.name[:160],
                        "company_name": r.company_name[:200],
                        "list_name": f"Campaign: {camp.name[:80]}",
                        "engagement_score": (
                            MarketingLead.SCORE_HOT
                            if r.clicked_count > 0 or r.opened_count >= 3
                            else (MarketingLead.SCORE_WARM if r.opened_count > 0 else MarketingLead.SCORE_COLD)
                        ),
                        "created_by": request.user,
                        "updated_by": request.user,
                    },
                )
                r.lead_id = lead_obj.id
                r.save(update_fields=["lead"])
                lead_ids_to_add.append(lead_obj.id)

        if lead_ids_to_add:
            group.leads.add(*lead_ids_to_add)

        return Response({
            "group_id": group.id,
            "group_name": group.name,
            "added_count": len(lead_ids_to_add),
        })

    @action(detail=False, methods=["post"], url_path="check-dns")
    def check_dns(self, request):
        org = request.organization
        sender = (org.smtp_from_email or org.smtp_user or org.contact_email or "").strip()
        dom = extract_email_domain(sender)
        if not dom:
            return Response({"detail": "Configure From Email in Settings first."}, status=400)
        return Response(check_domain_dns_auth(dom))

    @action(detail=False, methods=["post"], url_path="test-imap")
    def test_imap(self, request):
        self._require_submit(request.user)
        try:
            return Response(test_org_imap(request.organization))
        except Exception as exc:
            return Response({"ok": False, "detail": str(exc)}, status=400)

    @action(detail=False, methods=["post"], url_path="sync-signals")
    def sync_signals(self, request):
        self._require_submit(request.user)
        return Response(sync_org_imap_campaign_signals(request.organization))


class MarketingSuppressionViewSet(ModuleViewSet):
    module_name = MARKETING
    queryset = MarketingSuppression.objects.all()
    serializer_class = MarketingSuppressionSerializer
    search_fields = ["email", "notes"]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        _deny_portal_client(request.user)

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"]
        obj, created = MarketingSuppression.objects.update_or_create(
            organization=request.organization,
            email=email,
            defaults={
                "reason": serializer.validated_data.get("reason", MarketingSuppression.REASON_MANUAL),
                "notes": serializer.validated_data.get("notes", ""),
                "created_by": request.user,
            },
        )
        self._log("create" if created else "update", obj)
        return Response(
            MarketingSuppressionSerializer(obj).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class MarketingLeadViewSet(ModuleViewSet):
    module_name = MARKETING
    queryset = MarketingLead.objects.select_related("created_by", "last_campaign").prefetch_related("groups").all()
    serializer_class = MarketingLeadSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    search_fields = ["email", "name", "company_name", "phone", "city", "country", "list_name", "tags"]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        _deny_portal_client(request.user)

    def get_queryset(self):
        qs = super().get_queryset()
        params = getattr(self.request, "query_params", {})
        list_name = (params.get("list_name") or "").strip()
        if list_name:
            qs = qs.filter(list_name=list_name)
        lead_group = (params.get("lead_group") or "").strip()
        if lead_group and lead_group.isdigit():
            qs = qs.filter(groups__id=int(lead_group))
        send_status = (params.get("send_status") or "").strip()
        if send_status == "never_sent":
            qs = qs.filter(emails_sent_count=0)
        elif send_status in ("sent", "failed"):
            qs = qs.filter(last_send_status=send_status)
        engagement = (params.get("engagement") or "").strip()
        if engagement in ("hot", "warm", "cold"):
            qs = qs.filter(engagement_score=engagement)
        return qs

    @action(detail=True, methods=["get"])
    def activity(self, request, pk=None):
        """Return complete email dispatch & open/click timeline for a single lead."""
        lead = self.get_object()
        deliveries = (
            CampaignRecipient.objects.filter(Q(lead=lead) | Q(campaign__organization=request.organization, email__iexact=lead.email))
            .select_related("campaign")
            .order_by("-id")[:30]
        )
        events = (
            EmailTrackingEvent.objects.filter(recipient__in=deliveries)
            .select_related("campaign", "tracked_link", "recipient")
            .order_by("-created_at")[:50]
        )
        return Response({
            "lead": MarketingLeadSerializer(lead).data,
            "deliveries": [
                {
                    "id": d.id,
                    "campaign_id": d.campaign_id,
                    "campaign_name": d.campaign.name,
                    "campaign_type": d.campaign.campaign_type,
                    "subject": d.campaign.subject,
                    "status": d.status,
                    "delivery_outcome": d.delivery_outcome,
                    "smtp_code": d.smtp_code,
                    "error_message": d.error_message,
                    "opened_count": d.opened_count,
                    "clicked_count": d.clicked_count,
                    "sent_at": d.sent_at,
                    "first_opened_at": d.first_opened_at,
                    "last_clicked_at": d.last_clicked_at,
                    "auto_reply_subject": d.auto_reply_subject,
                }
                for d in deliveries
            ],
            "events": EmailTrackingEventSerializer(events, many=True).data,
        })

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = normalize_valid_email(serializer.validated_data["email"])
        if not email:
            return Response({"email": ["Enter a valid email address."]}, status=400)
        if MarketingLead.objects.filter(organization=request.organization, email=email).exists():
            return Response({"detail": f"{email} already exists in your Leads Book."}, status=400)
        obj = serializer.save(
            organization=request.organization,
            created_by=request.user,
            updated_by=request.user,
            email=email,
        )
        self._log("create", obj)
        return Response(MarketingLeadSerializer(obj).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"])
    def lists(self, request):
        org = request.organization
        qs = MarketingLead.objects.filter(organization=org)
        rows = list(qs.values("list_name").annotate(count=Count("id")).order_by("list_name"))
        return Response({"total": qs.count(), "lists": rows})

    @action(detail=False, methods=["get"], url_path="sample-excel")
    def sample_excel(self, request):
        content = build_sample_leads_xlsx()
        resp = HttpResponse(
            content,
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp["Content-Disposition"] = 'attachment; filename="marketing_leads_sample.xlsx"'
        return resp

    @action(detail=False, methods=["get"], url_path="export-excel")
    def export_excel(self, request):
        if not (has_permission(request.user, MARKETING, EXPORT) or has_permission(request.user, MARKETING, VIEW)):
            raise PermissionDenied("Permission denied.")
        qs = self.filter_queryset(self.get_queryset())
        content = build_leads_export_xlsx(qs[:5000])
        resp = HttpResponse(
            content,
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp["Content-Disposition"] = f'attachment; filename="{request.organization.slug}_leads.xlsx"'
        return resp

    @action(detail=False, methods=["post"], url_path="preview-excel")
    def preview_excel(self, request):
        upload = request.FILES.get("file")
        if not upload:
            return Response({"detail": "Please upload an .xlsx, .csv, or .txt file."}, status=400)
        if upload.size > 10 * 1024 * 1024:
            return Response({"detail": "Spreadsheet must be under 10 MB."}, status=400)

        sheet_name = (request.data.get("sheet_name") or "").strip()
        try:
            sheets, active_sheet, rows = extract_tabular_rows(upload.read(), upload.name, sheet_name=sheet_name)
        except Exception as exc:
            return Response({"detail": f"Could not read spreadsheet: {exc}"}, status=400)

        if not rows:
            return Response({"detail": "No rows found in the uploaded file."}, status=400)

        has_header, headers, mapping = auto_detect_column_mapping(rows)
        data_start = 1 if has_header else 0
        sample_rows = rows[data_start : data_start + 5]
        return Response(
            {
                "filename": upload.name,
                "sheets": sheets,
                "sheet_name": active_sheet,
                "has_header": has_header,
                "headers": headers,
                "mapping": mapping,
                "total_rows": max(0, len(rows) - data_start),
                "sample_rows": sample_rows,
            }
        )

    @action(detail=False, methods=["post"], url_path="import-excel")
    def import_excel(self, request):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, ADD)):
            raise PermissionDenied("Add permission on Marketing is required to import leads.")

        org = request.organization
        upload = request.FILES.get("file")
        if not upload:
            return Response({"detail": "Please upload an .xlsx, .csv, or .txt file."}, status=400)
        if upload.size > 10 * 1024 * 1024:
            return Response({"detail": "Spreadsheet must be under 10 MB."}, status=400)

        import json

        sheet_name = (request.data.get("sheet_name") or "").strip()
        list_name = (request.data.get("list_name") or "").strip() or (
            upload.name.rsplit(".", 1)[0][:120] if upload.name else "Imported Leads"
        )
        has_header_raw = request.data.get("has_header")
        update_existing = str(request.data.get("update_existing", "true")).lower() in ("true", "1", "yes")

        try:
            _, _, rows = extract_tabular_rows(upload.read(), upload.name, sheet_name=sheet_name)
        except Exception as exc:
            return Response({"detail": f"Could not read spreadsheet: {exc}"}, status=400)

        if not rows:
            return Response({"detail": "Spreadsheet contains no usable rows."}, status=400)

        auto_has_header, _, auto_mapping = auto_detect_column_mapping(rows)
        has_header = (
            auto_has_header
            if has_header_raw is None or str(has_header_raw).strip() == ""
            else str(has_header_raw).lower() in ("true", "1", "yes")
        )

        mapping = auto_mapping
        raw_mapping = request.data.get("mapping")
        if raw_mapping:
            try:
                parsed = json.loads(raw_mapping) if isinstance(raw_mapping, str) else raw_mapping
                if isinstance(parsed, dict):
                    mapping = {
                        k: (int(v) if v is not None and str(v).strip() != "" else None)
                        for k, v in parsed.items()
                    }
            except Exception:
                pass

        group_ids = _parse_id_list(request.data, "group_ids")
        target_groups = (
            list(MarketingLeadGroup.objects.filter(organization=org, id__in=group_ids))
            if group_ids
            else []
        )

        valid, invalid, dup_in_file = parse_leads_with_mapping(rows, has_header, mapping)
        if not valid:
            return Response(
                {
                    "detail": "No valid email addresses found using the selected column mapping.",
                    "invalid_count": len(invalid),
                    "invalid_samples": invalid[:10],
                },
                status=400,
            )

        suppressed_set = set(
            MarketingSuppression.objects.filter(organization=org).values_list("email", flat=True)
        )
        suppressed_skipped = 0
        usable = []
        for item in valid:
            if item["email"] in suppressed_set:
                suppressed_skipped += 1
            else:
                usable.append(item)

        emails_lower = [item["email"] for item in usable]
        existing_map = {
            obj.email: obj
            for obj in MarketingLead.objects.filter(organization=org, email__in=emails_lower)
        }

        to_create = []
        to_update = []
        updated_snapshots = []
        existing_matched_ids = []
        skipped_existing = 0

        for item in usable:
            ex = existing_map.get(item["email"])
            if ex is None:
                to_create.append(
                    MarketingLead(
                        organization=org,
                        email=item["email"],
                        name=item["name"],
                        company_name=item["company_name"],
                        phone=item["phone"],
                        city=item["city"],
                        country=item["country"],
                        list_name=list_name,
                        tags=item["tags"],
                        notes=item["notes"],
                        created_by=request.user,
                        updated_by=request.user,
                    )
                )
            else:
                existing_matched_ids.append(ex.id)
                if update_existing:
                    pre_snapshot = {
                        "id": ex.id,
                        "name": ex.name,
                        "company_name": ex.company_name,
                        "phone": ex.phone,
                        "city": ex.city,
                        "country": ex.country,
                        "list_name": ex.list_name,
                        "tags": ex.tags,
                        "notes": ex.notes,
                    }
                    changed = False
                    for field in ("name", "company_name", "phone", "city", "country", "tags", "notes"):
                        val = item.get(field) or ""
                        if val and getattr(ex, field) != val:
                            setattr(ex, field, val)
                            changed = True
                    if list_name and ex.list_name != list_name:
                        ex.list_name = list_name
                        changed = True
                    if changed:
                        updated_snapshots.append(pre_snapshot)
                        ex.updated_by = request.user
                        to_update.append(ex)
                    else:
                        skipped_existing += 1
                else:
                    skipped_existing += 1

        with transaction.atomic():
            created_lead_ids: list[int] = []
            if to_create:
                created_emails = [obj.email for obj in to_create]
                MarketingLead.objects.bulk_create(to_create, batch_size=500)
                created_lead_ids = list(
                    MarketingLead.objects.filter(organization=org, email__in=created_emails).values_list(
                        "id", flat=True
                    )
                )
            if to_update:
                MarketingLead.objects.bulk_update(
                    to_update,
                    ["name", "company_name", "phone", "city", "country", "list_name", "tags", "notes", "updated_by"],
                    batch_size=500,
                )

            added_group_links: list[dict] = []
            all_import_lead_ids = created_lead_ids + existing_matched_ids
            if target_groups and all_import_lead_ids:
                for grp in target_groups:
                    existing_member_ids = set(
                        grp.leads.filter(id__in=all_import_lead_ids).values_list("id", flat=True)
                    )
                    newly_linked = [lid for lid in all_import_lead_ids if lid not in existing_member_ids]
                    if newly_linked:
                        grp.leads.add(*newly_linked)
                        added_group_links.append({"group_id": grp.id, "lead_ids": newly_linked})

            import_batch = MarketingLeadImportBatch.objects.create(
                organization=org,
                file_name=(upload.name or "import.xlsx")[:255],
                list_name=list_name[:120],
                created_count=len(created_lead_ids),
                updated_count=len(to_update),
                created_lead_ids=created_lead_ids,
                updated_snapshots=updated_snapshots,
                added_group_links=added_group_links,
                created_by=request.user,
                updated_by=request.user,
            )

        return Response(
            {
                "import_batch_id": import_batch.id,
                "list_name": list_name,
                "created_count": len(created_lead_ids),
                "updated_count": len(to_update),
                "skipped_existing_count": skipped_existing,
                "suppressed_count": suppressed_skipped,
                "duplicate_in_file_count": dup_in_file,
                "invalid_count": len(invalid),
                "invalid_samples": invalid[:10],
                "groups_added_count": len(target_groups),
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["get"], url_path="recent-imports")
    def recent_imports(self, request):
        org = request.organization
        batches = MarketingLeadImportBatch.objects.filter(
            organization=org, reverted_at__isnull=True
        ).order_by("-created_at")[:8]
        return Response(
            [
                {
                    "id": b.id,
                    "file_name": b.file_name,
                    "list_name": b.list_name,
                    "created_count": b.created_count,
                    "updated_count": b.updated_count,
                    "created_at": b.created_at.isoformat() if b.created_at else None,
                    "groups_linked_count": len(b.added_group_links or []),
                }
                for b in batches
            ]
        )

    @action(detail=False, methods=["post"], url_path="revert-import")
    def revert_import(self, request):
        if not (
            request.user.is_superuser
            or has_permission(request.user, MARKETING, ADD)
            or has_permission(request.user, MARKETING, DELETE)
        ):
            raise PermissionDenied("Add or Delete permission on Marketing is required to revert an import.")

        org = request.organization
        batch_id = request.data.get("batch_id")
        if not batch_id:
            return Response({"detail": "batch_id is required."}, status=400)

        with transaction.atomic():
            batch = (
                MarketingLeadImportBatch.objects.select_for_update()
                .filter(id=batch_id, organization=org)
                .first()
            )
            if not batch:
                return Response({"detail": "Import batch not found for this organization."}, status=404)
            if batch.reverted_at is not None:
                return Response({"detail": "This Excel upload has already been reverted."}, status=400)

            unlinked_groups = 0
            for link_entry in batch.added_group_links or []:
                gid = link_entry.get("group_id")
                lids = link_entry.get("lead_ids") or []
                if gid and lids:
                    grp = MarketingLeadGroup.objects.filter(organization=org, id=gid).first()
                    if grp:
                        grp.leads.remove(*lids)
                        unlinked_groups += 1

            snapshots = batch.updated_snapshots or []
            restored_count = 0
            if snapshots:
                snap_map = {s["id"]: s for s in snapshots if s.get("id")}
                existing_to_restore = list(
                    MarketingLead.objects.filter(organization=org, id__in=list(snap_map.keys()))
                )
                for obj in existing_to_restore:
                    snap = snap_map.get(obj.id)
                    if not snap:
                        continue
                    for field in ("name", "company_name", "phone", "city", "country", "list_name", "tags", "notes"):
                        setattr(obj, field, snap.get(field, ""))
                    obj.updated_by = request.user
                if existing_to_restore:
                    MarketingLead.objects.bulk_update(
                        existing_to_restore,
                        ["name", "company_name", "phone", "city", "country", "list_name", "tags", "notes", "updated_by"],
                        batch_size=500,
                    )
                    restored_count = len(existing_to_restore)

            created_ids = batch.created_lead_ids or []
            deleted_count = 0
            if created_ids:
                _, del_breakdown = MarketingLead.objects.filter(organization=org, id__in=created_ids).delete()
                deleted_count = del_breakdown.get("marketing.MarketingLead", 0)

            batch.reverted_at = timezone.now()
            batch.reverted_by = request.user
            batch.save(update_fields=["reverted_at", "reverted_by"])

        return Response(
            {
                "ok": True,
                "batch_id": batch.id,
                "file_name": batch.file_name,
                "list_name": batch.list_name,
                "deleted_count": deleted_count,
                "restored_count": restored_count,
                "unlinked_groups_count": unlinked_groups,
            }
        )

    @action(detail=False, methods=["post"], url_path="bulk-delete")
    def bulk_delete(self, request):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, DELETE)):
            raise PermissionDenied("Delete permission on Marketing is required.")
        ids = _parse_id_list(request.data, "ids")
        if not ids:
            return Response({"detail": "No lead IDs provided."}, status=400)
        deleted_count, _ = MarketingLead.objects.filter(organization=request.organization, id__in=ids).delete()
        return Response({"deleted": deleted_count})

    @action(detail=True, methods=["post"])
    def suppress(self, request, pk=None):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, EDIT)):
            raise PermissionDenied("Edit permission required.")
        lead = self.get_object()
        reason = request.data.get("reason") or MarketingSuppression.REASON_UNSUBSCRIBED
        MarketingSuppression.objects.update_or_create(
            organization=request.organization,
            email=lead.email.lower(),
            defaults={
                "reason": reason,
                "notes": f"Added from Leads Book ({lead.name or lead.company_name})".strip(),
                "created_by": request.user,
            },
        )
        return Response({"ok": True, "email": lead.email})

    @action(detail=True, methods=["post"], url_path="send-individual")
    def send_individual(self, request, pk=None):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, SUBMIT)):
            raise PermissionDenied("Submit permission on Marketing is required to dispatch emails.")
        lead = self.get_object()
        org = request.organization

        if MarketingSuppression.objects.filter(organization=org, email=lead.email.lower()).exists():
            return Response(
                {"detail": f"{lead.email} is on the Opt-Out / Suppression list."},
                status=400,
            )

        template_id = request.data.get("template")
        if template_id:
            tpl = EmailTemplate.objects.filter(id=template_id, organization=org).first()
        else:
            tpl = EmailTemplate.objects.filter(organization=org, is_active=True).order_by("-is_default", "-id").first()
        if not tpl:
            return Response(
                {"detail": f"No email template found for {org.name}. Please add a template first."},
                status=400,
            )

        subject = (request.data.get("subject") or tpl.default_subject or f"{org.name} Update").strip()
        disable_cc = str(request.data.get("disable_cc", "true")).lower() in ("true", "1", "yes")
        cc_emails = (request.data.get("cc_emails") or "").strip()
        attach_file = request.FILES.get("attachment")
        attach_bytes = attach_file.read() if attach_file else None
        attach_name = attach_file.name if attach_file else ""

        try:
            camp, ok, msg_txt = send_single_lead_email(
                org=org,
                template=tpl,
                lead=lead,
                subject=subject,
                user=request.user,
                disable_cc=disable_cc,
                cc_emails=cc_emails,
                attachment_name=attach_name,
                attachment_bytes=attach_bytes,
                tracking_base_url=resolve_tracking_base_url(request=request),
            )
            if not ok:
                return Response({"detail": f"Failed to send email: {msg_txt}", "campaign_id": camp.id}, status=400)
            lead.refresh_from_db()
            return Response(
                {
                    "ok": True,
                    "detail": msg_txt,
                    "campaign_id": camp.id,
                    "lead": MarketingLeadSerializer(lead).data,
                }
            )
        except Exception as exc:
            return Response({"detail": str(exc)}, status=400)


class MarketingLeadGroupViewSet(ModuleViewSet):
    """Saved reusable groups of MarketingLead contacts."""

    module_name = MARKETING
    queryset = (
        MarketingLeadGroup.objects.annotate(leads_count=Count("leads", distinct=True))
        .order_by("name")
        .all()
    )
    serializer_class = MarketingLeadGroupSerializer
    search_fields = ["name", "description"]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        _deny_portal_client(request.user)

    def check_permissions(self, request):
        # Allow users with MARKETING EDIT (or ADD) to add/remove/sync members on groups
        if getattr(self, "action", None) in ("add_leads", "remove_leads", "set_leads", "member_ids", "assign_contacts"):
            if not request.user or not request.user.is_authenticated:
                self.permission_denied(request)
            if not (request.user.is_superuser or has_permission(request.user, MARKETING, VIEW)):
                self.permission_denied(request, message="Marketing view permission is required.")
            return
        super().check_permissions(request)

    @action(detail=True, methods=["get"], url_path="member-ids")
    def member_ids(self, request, pk=None):
        group = self.get_object()
        return Response({"lead_ids": list(group.leads.values_list("id", flat=True))})

    @action(detail=True, methods=["post"], url_path="set-leads")
    def set_leads(self, request, pk=None):
        if not (
            request.user.is_superuser
            or has_permission(request.user, MARKETING, EDIT)
            or has_permission(request.user, MARKETING, ADD)
        ):
            raise PermissionDenied("Edit or Add permission on Marketing is required.")
        group = self.get_object()
        org = request.organization
        lead_ids = _parse_id_list(request.data, "lead_ids")
        valid_ids = list(MarketingLead.objects.filter(organization=org, id__in=lead_ids).values_list("id", flat=True))
        group.leads.set(valid_ids)
        refetched = self.get_queryset().filter(id=group.id).first() or group
        return Response({"count": len(valid_ids), "group": MarketingLeadGroupSerializer(refetched).data})

    @action(detail=True, methods=["post"], url_path="add-leads")
    def add_leads(self, request, pk=None):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, EDIT) or has_permission(request.user, MARKETING, ADD)):
            raise PermissionDenied("Permission required.")
        group = self.get_object()
        org = request.organization
        lead_ids = _parse_id_list(request.data, "lead_ids")
        if lead_ids:
            qs = MarketingLead.objects.filter(organization=org, id__in=lead_ids)
        else:
            qs = MarketingLead.objects.filter(organization=org)
            list_name = (request.data.get("list_name") or "").strip()
            send_status = (request.data.get("send_status") or "").strip()
            engagement = (request.data.get("engagement") or "").strip()
            search_q = (request.data.get("search") or "").strip()
            if list_name:
                qs = qs.filter(list_name=list_name)
            if send_status == "never_sent":
                qs = qs.filter(emails_sent_count=0)
            elif send_status in ("sent", "failed"):
                qs = qs.filter(last_send_status=send_status)
            if engagement in ("hot", "warm", "cold"):
                qs = qs.filter(engagement_score=engagement)
            if search_q:
                qs = qs.filter(
                    Q(email__icontains=search_q)
                    | Q(name__icontains=search_q)
                    | Q(company_name__icontains=search_q)
                    | Q(list_name__icontains=search_q)
                    | Q(tags__icontains=search_q)
                )
        ids_to_add = list(qs.values_list("id", flat=True))
        if ids_to_add:
            group.leads.add(*ids_to_add)
        group.refresh_from_db()
        refetched = self.get_queryset().filter(id=group.id).first() or group
        return Response({"added": len(ids_to_add), "group": MarketingLeadGroupSerializer(refetched).data})

    @action(detail=True, methods=["post"], url_path="remove-leads")
    def remove_leads(self, request, pk=None):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, EDIT) or has_permission(request.user, MARKETING, DELETE)):
            raise PermissionDenied("Permission required.")
        group = self.get_object()
        lead_ids = _parse_id_list(request.data, "lead_ids")
        if lead_ids:
            group.leads.remove(*lead_ids)
        refetched = self.get_queryset().filter(id=group.id).first() or group
        return Response({"removed": len(lead_ids), "group": MarketingLeadGroupSerializer(refetched).data})

    @action(detail=False, methods=["post"], url_path="assign-contacts")
    def assign_contacts(self, request):
        if not (
            request.user.is_superuser
            or has_permission(request.user, MARKETING, EDIT)
            or has_permission(request.user, MARKETING, ADD)
        ):
            raise PermissionDenied("Edit or Add permission on Marketing is required.")

        org = request.organization
        group_ids = _parse_id_list(request.data, "group_ids")
        if not group_ids:
            return Response({"detail": "Please select at least one Saved Group."}, status=400)

        groups = list(MarketingLeadGroup.objects.filter(organization=org, id__in=group_ids))
        if not groups:
            return Response({"detail": "No matching Saved Groups found for this organization."}, status=404)

        resolved_ids: set[int] = set()
        raw_lead_ids = _parse_id_list(request.data, "lead_ids")
        if raw_lead_ids:
            resolved_ids.update(
                MarketingLead.objects.filter(organization=org, id__in=raw_lead_ids).values_list("id", flat=True)
            )

        contacts = request.data.get("contacts") or []
        candidate_lead_ids: list[int] = []
        if isinstance(contacts, list):
            for c in contacts:
                if not isinstance(c, dict):
                    continue
                lid = c.get("lead_id")
                if lid and str(lid).isdigit():
                    candidate_lead_ids.append(int(lid))
                    continue
                em = normalize_valid_email(c.get("email") or "")
                if not em:
                    continue
                lead_obj, _ = MarketingLead.objects.get_or_create(
                    organization=org,
                    email=em,
                    defaults={
                        "name": (c.get("name") or "")[:180],
                        "company_name": (c.get("company_name") or "")[:180],
                        "phone": (c.get("phone") or "")[:40],
                        "list_name": (c.get("list_name") or "Manual Entry")[:120],
                        "created_by": request.user,
                        "updated_by": request.user,
                    },
                )
                resolved_ids.add(lead_obj.id)

        if candidate_lead_ids:
            resolved_ids.update(
                MarketingLead.objects.filter(organization=org, id__in=candidate_lead_ids).values_list("id", flat=True)
            )

        if not resolved_ids:
            return Response({"detail": "No valid contacts to assign."}, status=400)

        id_list = list(resolved_ids)
        for grp in groups:
            grp.leads.add(*id_list)

        updated_groups = self.get_queryset().filter(organization=org, id__in=[g.id for g in groups])
        return Response(
            {
                "ok": True,
                "contacts_count": len(id_list),
                "groups_count": len(groups),
                "groups": MarketingLeadGroupSerializer(updated_groups, many=True).data,
            }
        )


class MarketingDomainBlockViewSet(ModuleViewSet):
    """Organization-level restricted domain blocklist."""

    module_name = MARKETING
    queryset = MarketingDomainBlock.objects.all()
    serializer_class = MarketingDomainBlockSerializer
    search_fields = ["domain", "notes"]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        _deny_portal_client(request.user)

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        domain = serializer.validated_data["domain"]
        obj, created = MarketingDomainBlock.objects.update_or_create(
            organization=request.organization,
            domain=domain,
            defaults={
                "reason": serializer.validated_data.get("reason", MarketingDomainBlock.REASON_POLICY),
                "notes": serializer.validated_data.get("notes", ""),
                "created_by": request.user,
            },
        )
        self._log("create" if created else "update", obj)
        return Response(
            MarketingDomainBlockSerializer(obj).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class AutomationRuleViewSet(ModuleViewSet):
    """Manage CRM-wide & Marketing Auto-Replies, Reminders, and WhatsApp Queue."""

    module_name = MARKETING
    queryset = AutomationRule.objects.select_related("organization", "email_template").all()
    serializer_class = AutomationRuleSerializer

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        _deny_portal_client(request.user)

    @action(detail=False, methods=["get"], url_path="starter-presets")
    def starter_presets(self, request):
        existing_triggers = set(
            AutomationRule.objects.filter(organization=request.organization).values_list("trigger_type", flat=True)
        )
        return Response({
            "presets": [
                {**p, "already_added": p["trigger_type"] in existing_triggers}
                for p in STARTER_RULE_PRESETS
            ]
        })

    @action(detail=False, methods=["post"], url_path="activate-preset")
    def activate_preset(self, request):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, ADD)):
            raise PermissionDenied("Add permission on Marketing is required.")
        key = (request.data.get("key") or "").strip()
        preset = next((p for p in STARTER_RULE_PRESETS if p["key"] == key), None)
        if not preset:
            return Response({"detail": "Unknown preset key."}, status=400)

        rule = AutomationRule.objects.create(
            organization=request.organization,
            name=preset["name"],
            description=preset["description"],
            is_active=True,
            trigger_type=preset["trigger_type"],
            send_email=preset["send_email"],
            send_whatsapp=preset["send_whatsapp"],
            send_portal_inbox=preset["send_portal_inbox"],
            notify_admin=preset["notify_admin"],
            email_subject=preset["email_subject"],
            email_body=preset["email_body"],
            whatsapp_message=preset["whatsapp_message"],
            conditions=preset["conditions"],
            created_by=request.user,
            updated_by=request.user,
        )
        return Response(AutomationRuleSerializer(rule).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="preview-matches")
    def preview_matches(self, request, pk=None):
        rule = self.get_object()
        targets = find_matching_targets(rule)
        return Response({
            "count": len(targets),
            "matches": [
                {
                    "target_type": t["target_type"],
                    "target_id": t["target_id"],
                    "label": t["label"],
                    "email": t["email"],
                    "phone": t["phone"],
                }
                for t in targets[:100]
            ],
        })

    @action(detail=False, methods=["post"], url_path="run-now")
    def run_now(self, request):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, SUBMIT)):
            raise PermissionDenied("Submit permission on Marketing is required to trigger automations.")
        rule_id = request.data.get("rule_id")
        dry_run = str(request.data.get("dry_run", "false")).lower() in ("true", "1", "yes")
        summary = run_due_automations(
            org_id=request.organization.id,
            rule_id=int(rule_id) if str(rule_id or "").isdigit() else None,
            dry_run=dry_run,
        )
        return Response(summary)

    @action(detail=False, methods=["get"])
    def logs(self, request):
        qs = (
            AutomationExecutionLog.objects.filter(organization=request.organization)
            .select_related("rule")
            .order_by("-created_at", "-id")
        )
        st = (request.query_params.get("status") or "").strip()
        if st:
            qs = qs.filter(status=st)
        ch = (request.query_params.get("channel") or "").strip()
        if ch:
            qs = qs.filter(channel=ch)
        page = self.paginate_queryset(qs)
        if page is not None:
            return self.get_paginated_response(AutomationExecutionLogSerializer(page, many=True).data)
        return Response(AutomationExecutionLogSerializer(qs[:120], many=True).data)

    @action(detail=False, methods=["post"], url_path="mark-manual-sent")
    def mark_manual_sent(self, request):
        log_id = request.data.get("log_id")
        row = AutomationExecutionLog.objects.filter(id=log_id, organization=request.organization).first()
        if not row:
            return Response({"detail": "Log entry not found."}, status=404)
        row.status = AutomationExecutionLog.STATUS_SENT
        row.save(update_fields=["status"])
        return Response(AutomationExecutionLogSerializer(row).data)

    @action(detail=False, methods=["post"], url_path="test-whatsapp")
    def test_whatsapp(self, request):
        if not (request.user.is_superuser or has_permission(request.user, MARKETING, SUBMIT)):
            raise PermissionDenied("Submit permission required.")
        org = request.organization
        phone = (request.data.get("phone") or "").strip()
        message = (request.data.get("message") or f"Hello from {org.name} CRM Automated WhatsApp!").strip()
        st, prov_id, launch_url, err = dispatch_whatsapp_message(
            org=org, phone=phone, message_text=message, user=request.user
        )
        return Response({
            "status": st,
            "provider_message_id": prov_id,
            "whatsapp_launch_url": launch_url,
            "error": err,
        })


@csrf_exempt
@api_view(["GET", "POST"])
@permission_classes([AllowAny])
def whatsapp_webhook_view(request, org_slug: str):
    """Meta WhatsApp Cloud API verification (GET) & inbound auto-responder webhook (POST)."""
    org = Organization.objects.filter(slug=org_slug).first()
    if not org:
        return HttpResponse("Organization not found.", status=404)

    if request.method == "GET":
        mode = request.GET.get("hub.mode")
        token = request.GET.get("hub.verify_token")
        challenge = request.GET.get("hub.challenge", "")
        expected = (org.whatsapp_webhook_verify_token or "").strip()
        if mode == "subscribe" and expected and token == expected:
            return HttpResponse(challenge, content_type="text/plain")
        return HttpResponse("Verification failed.", status=403)

    try:
        payload = request.data if isinstance(request.data, dict) else json.loads(request.body or "{}")
    except Exception:
        payload = {}
    result = handle_inbound_whatsapp_webhook(org, payload)
    return Response(result)


@csrf_exempt
@api_view(["POST", "GET"])
@permission_classes([AllowAny])
def cron_tick_view(request):
    """Optional token-authenticated endpoint for external cron schedulers (zero Gunicorn worker lag)."""
    expected = (getattr(settings, "MARKETING_CRON_SECRET", "") or "").strip()
    supplied = (request.GET.get("token") or request.headers.get("X-Cron-Token") or "").strip()
    if not expected or supplied != expected:
        return Response({"detail": "Invalid cron token."}, status=403)
    summary = run_due_automations()
    summary["scheduled_campaigns_dispatched"] = dispatch_due_scheduled_campaigns()
    return Response(summary)


class MarketingDashboardView(APIView):
    """Aggregated, single-request KPI & analytics payload for the Marketing section dashboard."""

    def get(self, request):
        _deny_portal_client(request.user)
        if not has_permission(request.user, MARKETING, VIEW):
            raise PermissionDenied("You do not have permission to view Marketing.")

        org = getattr(request, "organization", None)
        if not org:
            return Response({"detail": "No active organization."}, status=400)

        payload = build_marketing_dashboard(
            org,
            date_from_str=request.query_params.get("date_from"),
            date_to_str=request.query_params.get("date_to"),
        )
        return Response(payload)
