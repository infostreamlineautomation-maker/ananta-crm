import os

import django_filters
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.filters import SearchFilter
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response

from apps.accounts.permissions import has_permission
from apps.core.filters import CRMOrderingFilter, DynamicQueryFilterBackend
from apps.core.modules import ADD, ORDERS, QUOTATIONS
from apps.core.numbering import next_number
from apps.core.viewsets import SoftDeleteModuleViewSet
from apps.orders.models import Order, OrderItem
from apps.orders.serializers import OrderSerializer

from .importer import ExcelQuotationExtractor, PDFQuotationExtractor
from .models import Quotation, QuotationItem
from .serializers import QuotationSerializer, QuotationToOrderSerializer



class QuotationFilter(django_filters.FilterSet):
    min_amount = django_filters.NumberFilter(field_name="subtotal", lookup_expr="gte")
    max_amount = django_filters.NumberFilter(field_name="subtotal", lookup_expr="lte")
    date_from = django_filters.DateFilter(field_name="quotation_date", lookup_expr="gte")
    date_to = django_filters.DateFilter(field_name="quotation_date", lookup_expr="lte")
    country = django_filters.NumberFilter(field_name="client__country_id")
    client_group = django_filters.NumberFilter(field_name="client__groups__id", distinct=True)
    supplier = django_filters.NumberFilter(method="filter_supplier")
    quote_format = django_filters.ChoiceFilter(choices=Quotation.FORMAT_CHOICES)

    def filter_supplier(self, queryset, name, value):
        if not value:
            return queryset
        from django.db.models import Q
        return queryset.filter(Q(supplier_id=value) | Q(suppliers__id=value)).distinct()

    class Meta:
        model = Quotation
        fields = [
            "status",
            "quote_format",
            "client",
            "project",
            "supplier",
            "min_amount",
            "max_amount",
            "date_from",
            "date_to",
            "country",
            "client_group",
        ]


class QuotationViewSet(SoftDeleteModuleViewSet):
    queryset = Quotation.objects.select_related("client", "project", "supplier").prefetch_related("items", "attachments", "suppliers")
    serializer_class = QuotationSerializer
    module_name = QUOTATIONS
    filter_backends = [DjangoFilterBackend, SearchFilter, CRMOrderingFilter, DynamicQueryFilterBackend]
    filterset_class = QuotationFilter
    search_fields = ["quotation_no", "subject", "to_name", "client__client_name", "client__company__company_name", "supplier__supplier_name", "suppliers__supplier_name"]

    def get_queryset(self):
        from django.db.models import DecimalField, F, Sum, Value
        from django.db.models.functions import Coalesce
        qs = super().get_queryset()
        return qs.annotate(
            annotated_subtotal=Coalesce(
                Sum(F("items__qty") * F("items__rate"), output_field=DecimalField(max_digits=14, decimal_places=2)),
                Value(0, output_field=DecimalField(max_digits=14, decimal_places=2)),
            )
        )

    def check_permissions(self, request):
        super().check_permissions(request)
        if getattr(request.user, "is_portal_client", False):
            if request.method in ["PUT", "PATCH", "DELETE"]:
                self.permission_denied(request, message="Client portal users cannot modify or delete quotations directly. Use Approve or Suggest Edits.")
            if request.method == "POST" and self.action not in ["accept", "request_revision", "reject"]:
                self.permission_denied(request, message="Client portal users cannot create quotations directly.")

    def perform_create(self, serializer):
        extra = {}
        if hasattr(Quotation, "created_by"):
            extra["created_by"] = self.request.user
        if hasattr(Quotation, "organization_id") and getattr(self.request, "organization", None):
            extra["organization"] = self.request.organization
        quotation = serializer.save(**extra)
        from apps.core.models import ActivityLog
        try:
            client_name = quotation.client.client_name if quotation.client else (quotation.to_name or "Client")
            ActivityLog.objects.create(
                user=self.request.user,
                module="quotations",
                object_id=str(quotation.id),
                action="created",
                details=f"Quotation {quotation.quotation_no} created for {client_name} (Subtotal: {quotation.currency_code} {quotation.subtotal:,.2f})",
            )
        except Exception:
            pass

    def perform_update(self, serializer):
        prev_instance = self.get_object()
        prev_status = prev_instance.status
        prev_subtotal = prev_instance.subtotal

        quote = serializer.save(updated_by=self.request.user)
        from apps.core.models import ActivityLog

        try:
            logged_any = False
            if prev_status != quote.status:
                logged_any = True
                ActivityLog.objects.create(
                    user=self.request.user,
                    module="quotations",
                    object_id=str(quote.id),
                    action="status_changed",
                    details=f"Quotation status changed from \"{prev_status.title()}\" to \"{quote.status.title()}\"",
                )

            if prev_subtotal != quote.subtotal:
                logged_any = True
                ActivityLog.objects.create(
                    user=self.request.user,
                    module="quotations",
                    object_id=str(quote.id),
                    action="amount_updated",
                    details=f"Quotation subtotal modified from {quote.currency_code} {prev_subtotal:,.2f} to {quote.currency_code} {quote.subtotal:,.2f}",
                )

            if not logged_any:
                ActivityLog.objects.create(
                    user=self.request.user,
                    module="quotations",
                    object_id=str(quote.id),
                    action="updated",
                    details="Quotation details and items updated",
                )
        except Exception:
            pass

        org = self.request.organization
        if not org:
            return

        try:
            if prev_status != Quotation.SENT and quote.status == Quotation.SENT and quote.client:
                from apps.notifications.models import Notification
                Notification.objects.create(
                    organization=org,
                    audience=Notification.AUDIENCE_CLIENT,
                    event_type=Notification.QUOTATION_SENT,
                    title=f"Quotation {quote.quotation_no} Ready for Review",
                    message=f"{quote.subject or 'New quotation'} — {quote.currency_code} {quote.subtotal:,.2f}. Review & approve in My Quotations or reply in Inbox.",
                    client=quote.client,
                    quotation=quote,
                )
        except Exception:
            pass

        try:
            if org.notify_on_quote_accepted and prev_status != "accepted" and quote.status == "accepted":
                from apps.organizations.mailer import send_admin_alert
                action_url = f"{self.request.scheme}://{self.request.get_host()}/quotations/{quote.id}"
                client_name = quote.client.client_name if quote.client else (quote.to_name or "Client")
                updater_name = self.request.user.get_full_name() or self.request.user.username
                send_admin_alert(
                    org=org,
                    subject=f"Deal Won! Quotation {quote.quotation_no} Accepted by {client_name}",
                    heading=f"Quotation Accepted (Won): {quote.quotation_no}",
                    details_table={
                        "Quotation Number": quote.quotation_no,
                        "Client": client_name,
                        "Subject": quote.subject or "—",
                        "Subtotal": f"{quote.subtotal} {quote.currency_code or org.default_currency_code}",
                        "Status": "Accepted (Won)",
                        "Marked By": updater_name,
                    },
                    action_url=action_url,
                    action_label="View Quotation & Create Order",
                    user=self.request.user,
                    client=quote.client,
                    quotation=quote,
                )
        except Exception:
            pass

    @action(detail=True, methods=["get"])
    def timeline(self, request, pk=None):
        """Unified chronological history & activity timeline for the quotation."""
        quotation = self.get_object()
        from apps.core.models import ActivityLog
        from apps.organizations.models import CommunicationLog

        activities = ActivityLog.objects.filter(module="quotations", object_id=str(quotation.id)).select_related("user")
        communications = CommunicationLog.objects.filter(quotation=quotation).select_related("sent_by")

        events = []
        for a in activities:
            user_name = (
                f"{a.user.first_name} {a.user.last_name}".strip()
                if a.user and (a.user.first_name or a.user.last_name)
                else (a.user.username if a.user else "System")
            )
            events.append({
                "id": f"act_{a.id}",
                "event_type": a.action,
                "title": a.action.replace("_", " ").title(),
                "description": a.details,
                "user_name": user_name,
                "created_at": a.created_at.isoformat(),
                "source": "activity",
            })

        for c in communications:
            user_name = (
                f"{c.sent_by.first_name} {c.sent_by.last_name}".strip()
                if c.sent_by and (c.sent_by.first_name or c.sent_by.last_name)
                else (c.sent_by.username if c.sent_by else "System")
            )
            events.append({
                "id": f"comm_{c.id}",
                "event_type": f"comm_{c.channel}",
                "title": f"{c.channel.title()} Proposal Sent",
                "description": f"Sent to {c.recipient} — {c.subject}" + (f": {c.message[:120]}..." if c.message else ""),
                "user_name": user_name,
                "created_at": c.created_at.isoformat(),
                "source": "communication",
            })

        events.sort(key=lambda x: x["created_at"], reverse=True)
        return Response(events)

    @action(detail=True, methods=["post"])
    def copy(self, request, pk=None):
        """Clone an existing quotation into a fresh draft."""
        source = self.get_object()
        copy_date = request.data.get("date") or request.data.get("quotation_date") or str(source.quotation_date)

        copied_subject = f"{source.subject} (Copy)".strip() if source.subject else "(Copy)"

        new_quotation = Quotation.objects.create(
            organization=source.organization,
            quotation_no=next_number(source.organization, getattr(source.organization, "quotation_prefix", "Q-"), doc_type="quotation"),
            quotation_date=copy_date,
            quote_format=source.quote_format,
            client=source.client,
            project=source.project,
            supplier=source.supplier,
            to_name=source.to_name,
            to_address=source.to_address,
            subject=copied_subject,
            intro_text=source.intro_text,
            notes=source.notes,
            footer_content=source.footer_content,
            whatsapp_message=source.whatsapp_message,
            admin_remarks=source.admin_remarks,
            col_qty_label=source.col_qty_label,
            col_rate_label=source.col_rate_label,
            col_labels=source.col_labels or {},
            columns_config=source.columns_config or [],
            currency_code=source.currency_code,
            exchange_rate=source.exchange_rate,
            base_currency_code=source.base_currency_code,
            status=Quotation.DRAFT,
            created_by=request.user,
        )

        new_quotation.suppliers.set(
            list(source.suppliers.all()) or ([source.supplier] if source.supplier else [])
        )

        for i, item in enumerate(source.items.all()):
            QuotationItem.objects.create(
                quotation=new_quotation,
                product=item.product,
                description=item.description,
                qty=item.qty,
                rate=item.rate,
                supplier_rate=item.supplier_rate,
                profit=item.profit,
                margin_percent=item.margin_percent,
                total_profit=item.total_profit,
                image=item.image,
                extra_data=item.extra_data or {},
                sort_order=i,
            )

        from apps.core.models import ActivityLog
        try:
            ActivityLog.objects.create(
                user=request.user,
                module="quotations",
                object_id=str(new_quotation.id),
                action="created",
                details=f"Quotation {new_quotation.quotation_no} cloned from {source.quotation_no}",
            )
        except Exception:
            pass

        return Response(QuotationSerializer(new_quotation).data, status=201)

    @action(detail=True, methods=["post"], parser_classes=[MultiPartParser, FormParser], url_path="upload-attachment")
    def upload_attachment(self, request, pk=None):
        quotation = self.get_object()
        file_obj = request.FILES.get("file")
        if not file_obj:
            return Response({"detail": "No file uploaded."}, status=status.HTTP_400_BAD_REQUEST)

        import os
        name = file_obj.name
        size = file_obj.size
        ext = os.path.splitext(name)[1].lower()
        if ext in [".pdf"]:
            ft = "pdf"
        elif ext in [".xlsx", ".xls", ".csv"]:
            ft = "excel"
        elif ext in [".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"]:
            ft = "image"
        else:
            ft = "document"

        from .models import QuotationAttachment
        from .serializers import QuotationAttachmentSerializer
        include_in_pdf = str(request.data.get("include_in_pdf", "")).lower() in ("true", "1", "yes")
        annexure_title = request.data.get("annexure_title", "")
        att = QuotationAttachment.objects.create(
            quotation=quotation,
            file=file_obj,
            file_name=name,
            file_size=size,
            file_type=ft,
            include_in_pdf=include_in_pdf,
            annexure_title=annexure_title,
        )
        return Response(QuotationAttachmentSerializer(att, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["delete"], url_path=r"attachments/(?P<attachment_id>\d+)")
    def delete_attachment(self, request, pk=None, attachment_id=None):
        quotation = self.get_object()
        att = quotation.attachments.filter(id=attachment_id).first()
        if not att:
            return Response({"detail": "Attachment not found."}, status=status.HTTP_404_NOT_FOUND)
        att.delete()
        return Response({"detail": "Attachment deleted."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="pdf-pages")
    def pdf_pages(self, request, pk=None):
        """Returns rendered page images for any attachment marked include_in_pdf=True.
        For PDFs, pypdfium2 renders each page as high-res base64 JPEG.
        For Images, returns direct URL.
        """
        quotation = self.get_object()
        import io, base64, logging
        import pypdfium2 as pdfium

        annexures = []
        for att in quotation.attachments.filter(include_in_pdf=True):
            if not att.file:
                continue
            pages = []
            is_pdf = att.file_type == "pdf" or att.file_name.lower().endswith(".pdf")
            if is_pdf:
                try:
                    file_bytes = None
                    try:
                        if hasattr(att.file, "path") and os.path.exists(att.file.path):
                            with open(att.file.path, "rb") as f:
                                file_bytes = f.read()
                    except Exception:
                        pass
                    if not file_bytes:
                        att.file.open("rb")
                        file_bytes = att.file.read()

                    pdf = pdfium.PdfDocument(io.BytesIO(file_bytes))
                    for page in pdf:
                        # Render at 2x scale for sharp print quality (~150-200 DPI)
                        pil_img = page.render(scale=2).to_pil()
                        buf = io.BytesIO()
                        pil_img.save(buf, format="JPEG", quality=85)
                        b64 = base64.b64encode(buf.getvalue()).decode("utf-8")
                        pages.append(f"data:image/jpeg;base64,{b64}")
                except Exception as e:
                    logging.getLogger(__name__).error("Failed to render PDF %s: %s", att.file_name, e)
            elif att.file_type == "image" or any(att.file_name.lower().endswith(ext) for ext in [".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"]):
                img_url = request.build_absolute_uri(att.file.url) if request else att.file.url
                pages.append(img_url)

            annexures.append({
                "id": att.id,
                "title": att.annexure_title or att.file_name,
                "file_name": att.file_name,
                "file_type": att.file_type,
                "pages": pages,
            })

        return Response({"annexures": annexures})

    @action(detail=True, methods=["post"], url_path="create-order")
    def create_order(self, request, pk=None):
        """"Create Order from this Quotation": copies client + line items into
        a brand new Order for review, with no stored link back to the
        quotation afterward — see the migration plan's decision to keep the
        two modules independent. Quotation line items aren't tied to a
        catalog Product (they're free-text + optional custom columns), but
        every Order line item is, so each item's description is resolved to
        a Product by name, creating one if it doesn't exist yet — the same
        "fast-track" inline-creation pattern the legacy app used everywhere."""
        if not has_permission(request.user, ORDERS, ADD):
            return Response({"detail": "You do not have permission to create orders."}, status=403)

        quotation = self.get_object()
        if not quotation.client_id:
            return Response({"detail": "This quotation has no client on file to bill the order to."}, status=400)

        input_serializer = QuotationToOrderSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)

        from apps.catalog.models import Product

        order = Order.objects.create(
            organization=quotation.organization,
            order_no=next_number(quotation.organization, getattr(quotation.organization, "order_prefix", "AG/")),
            date=input_serializer.validated_data["date"],
            client=quotation.client,
            project=quotation.project,
            supplier=quotation.supplier,
            currency_code=quotation.currency_code,
            exchange_rate=quotation.exchange_rate,
            base_currency_code=quotation.base_currency_code,
            description=f"From quotation {quotation.quotation_no}" + (f" — {quotation.subject}" if quotation.subject else ""),
            columns_config=quotation.columns_config or [],
            tax_percent=input_serializer.validated_data["tax_percent"],
            is_visible_to_staff=True,
            created_by=request.user,
        )

        for i, item in enumerate(quotation.items.all()):
            if item.product:
                product = item.product
            else:
                product_name = (item.description or f"Item {i + 1}")[:200]
                product, _ = Product.objects.get_or_create(product_name=product_name, organization=quotation.organization)
            OrderItem.objects.create(
                order=order,
                product=product,
                description=item.description,
                qty=item.qty,
                rate=item.rate,
                extra_data=item.extra_data or {},
                sort_order=i,
            )
        order.recalc_totals()
        order.suppliers.set(
            list(quotation.suppliers.all()) or ([quotation.supplier] if quotation.supplier else [])
        )

        # Mark quotation as Accepted (Won)
        prev_quote_status = quotation.status
        if quotation.status != Quotation.ACCEPTED:
            quotation.status = Quotation.ACCEPTED
            quotation.save(update_fields=["status"])

        from apps.core.models import ActivityLog
        try:
            ActivityLog.objects.create(
                user=request.user,
                module="quotations",
                object_id=str(quotation.id),
                action="converted_to_order",
                details=f"Converted to Order {order.order_no} (Grand Total: {order.currency_code} {order.grand_total:,.2f}) — Marked as Accepted (Won)",
            )
            ActivityLog.objects.create(
                user=request.user,
                module="orders",
                object_id=str(order.id),
                action="created",
                details=f"Order {order.order_no} created from Quotation {quotation.quotation_no} (Grand Total: {order.currency_code} {order.grand_total:,.2f})",
            )
        except Exception:
            pass

        # Send alert if notify_on_quote_accepted is enabled
        org = request.organization
        if org and org.notify_on_quote_accepted and prev_quote_status != "accepted":
            try:
                from apps.organizations.mailer import send_admin_alert
                action_url = f"{request.scheme}://{request.get_host()}/quotations/{quotation.id}"
                client_name = quotation.client.client_name if quotation.client else (quotation.to_name or "Client")
                updater_name = request.user.get_full_name() or request.user.username
                send_admin_alert(
                    org=org,
                    subject=f"Deal Won! Quotation {quotation.quotation_no} Converted to Order {order.order_no}",
                    heading=f"Quotation Converted to Order: {quotation.quotation_no}",
                    details_table={
                        "Quotation Number": quotation.quotation_no,
                        "Order Created": order.order_no,
                        "Client": client_name,
                        "Subtotal": f"{quotation.subtotal} {quotation.currency_code or org.default_currency_code}",
                        "Order Grand Total": f"{order.grand_total} {order.currency_code or org.default_currency_code}",
                        "Status": "Accepted (Won)",
                        "Converted By": updater_name,
                    },
                    action_url=action_url,
                    action_label="View Quotation in CRM",
                    user=request.user,
                    client=quotation.client,
                    quotation=quotation,
                    order=order,
                )
            except Exception:
                pass

        return Response(OrderSerializer(order).data, status=201)

    @action(detail=True, methods=["post"], url_path="send-notification")
    def send_notification(self, request, pk=None):
        quotation = self.get_object()
        data = request.data
        channel = data.get("channel", "email")
        recipient = data.get("recipient", "").strip()
        subject = data.get("subject", f"Quotation {quotation.quotation_no} - {quotation.subject or 'Estimate'}").strip()
        message_body = data.get("message", "").strip()

        if not recipient:
            return Response({"detail": "Recipient is required."}, status=400)

        org = request.organization
        from apps.organizations.mailer import build_branded_html_email, send_organization_email
        from apps.organizations.models import CommunicationLog

        if channel == "email":
            formatted_html = "".join(f"<p>{p.strip()}</p>" for p in message_body.split("\n\n") if p.strip()) or f"<p>{message_body}</p>"
            action_url = f"{request.scheme}://{request.get_host()}/quotations/{quotation.id}/print"
            full_html = build_branded_html_email(
                org=org,
                title=subject,
                content_html=formatted_html,
                action_url=action_url,
                action_label="View Quotation / Proposal",
            )
            try:
                send_organization_email(
                    org=org,
                    recipient_list=[recipient],
                    subject=subject,
                    html_content=full_html,
                    text_content=message_body,
                    user=request.user,
                    client=quotation.client,
                    quotation=quotation,
                )
                return Response({"detail": f"Quotation email sent to {recipient}."})
            except Exception as e:
                return Response({"detail": f"Failed to send email: {str(e)}"}, status=400)

        elif channel == "whatsapp":
            CommunicationLog.objects.create(
                organization=org,
                client=quotation.client,
                quotation=quotation,
                channel="whatsapp",
                recipient=recipient,
                subject=subject,
                message=message_body,
                status="logged",
                sent_by=request.user,
            )
            return Response({"detail": "WhatsApp communication logged."})

        return Response({"detail": "Invalid channel."}, status=400)

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        """Allows a client or staff to accept/approve a quotation."""
        quotation = self.get_object()
        quotation.status = Quotation.ACCEPTED
        quotation.accepted_at = timezone.now()
        client_notes = request.data.get("notes", "").strip()
        if client_notes:
            quotation.client_feedback = client_notes
        quotation.save(update_fields=["status", "accepted_at", "client_feedback", "updated_at"])
        self._log("submit", quotation)

        # Notify internal organization staff
        try:
            from apps.notifications.models import Notification
            client_name = quotation.client.client_name if quotation.client else (quotation.to_name or "Client")
            Notification.objects.create(
                organization=quotation.organization,
                audience=Notification.AUDIENCE_STAFF,
                event_type=Notification.QUOTATION_ACCEPTED,
                title=f"Quotation {quotation.quotation_no} APPROVED",
                message=f"{client_name} approved quotation {quotation.quotation_no} ({quotation.currency_code} {quotation.subtotal:,.2f}). Ready for order conversion.",
                client=quotation.client,
                quotation=quotation,
            )
        except Exception:
            pass

        try:
            from apps.marketing.automations import enqueue_crm_event_rules
            enqueue_crm_event_rules("quote_accepted", quotation.organization_id, "quotation", quotation.id)
        except Exception:
            pass

        serializer = self.get_serializer(quotation)
        return Response(serializer.data)

    @action(detail=True, methods=["post"], url_path="request-revision")
    def request_revision(self, request, pk=None):
        """Allows a client to submit revision feedback on a quotation."""
        quotation = self.get_object()
        revision_notes = request.data.get("notes", "").strip()
        quotation.status = Quotation.REVISION_REQUESTED
        if revision_notes:
            quotation.client_feedback = revision_notes
            stamp = f"\n[Client Revision Request by {request.user.get_full_name() or request.user.username}]: {revision_notes}"
            quotation.notes = (quotation.notes or "") + stamp
        quotation.save(update_fields=["status", "client_feedback", "notes", "updated_at"])
        self._log("update", quotation)

        # Notify internal organization staff
        try:
            from apps.notifications.models import Notification
            client_name = quotation.client.client_name if quotation.client else (quotation.to_name or "Client")
            Notification.objects.create(
                organization=quotation.organization,
                audience=Notification.AUDIENCE_STAFF,
                event_type=Notification.QUOTATION_REVISION,
                title=f"Revision Requested: {quotation.quotation_no}",
                message=f"{client_name} requested changes on {quotation.quotation_no}: {revision_notes or 'Review specs'}",
                client=quotation.client,
                quotation=quotation,
            )
        except Exception:
            pass

        serializer = self.get_serializer(quotation)
        return Response(serializer.data)

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        """Allows a client to decline a quotation."""
        quotation = self.get_object()
        reason = request.data.get("reason", "").strip()
        quotation.status = Quotation.REJECTED
        if reason:
            quotation.client_feedback = f"Declined by client: {reason}"
        quotation.save(update_fields=["status", "client_feedback", "updated_at"])
        self._log("update", quotation)
        try:
            from apps.notifications.models import Notification
            client_name = quotation.client.client_name if quotation.client else (quotation.to_name or "Client")
            Notification.objects.create(
                organization=quotation.organization,
                audience=Notification.AUDIENCE_STAFF,
                event_type=Notification.QUOTATION_REJECTED,
                title=f"Quotation {quotation.quotation_no} Declined",
                message=f"{client_name} declined {quotation.quotation_no}: {reason or 'No reason given'}",
                client=quotation.client,
                quotation=quotation,
            )
        except Exception:
            pass

        serializer = self.get_serializer(quotation)
        return Response(serializer.data)

    @action(detail=False, methods=["post"], url_path="parse-import", parser_classes=[MultiPartParser, FormParser])
    def parse_import(self, request):
        """
        Parses an uploaded Quotation PDF or Excel sheet and returns extracted structured
        data along with matched entities and missing fields that need user confirmation.
        """
        uploaded_file = request.FILES.get("file")
        if not uploaded_file:
            return Response({"detail": "No file uploaded. Please upload a PDF or Excel document."}, status=status.HTTP_400_BAD_REQUEST)

        # 20MB max file size check
        if uploaded_file.size > 20 * 1024 * 1024:
            return Response({"detail": "File size exceeds 20MB limit."}, status=status.HTTP_400_BAD_REQUEST)

        filename = uploaded_file.name.lower()
        file_bytes = uploaded_file.read()
        org = getattr(request, "organization", None)
        target_format = request.data.get("quote_format") or request.POST.get("quote_format")

        try:
            if filename.endswith(".pdf"):
                extractor = PDFQuotationExtractor(file_bytes, organization=org, target_format=target_format or "standard")
                result = extractor.extract()
            elif filename.endswith((".xlsx", ".xls", ".csv")):
                extractor = ExcelQuotationExtractor(file_bytes, organization=org, target_format=target_format or "costing")
                result = extractor.extract()
            else:
                return Response(
                    {"detail": "Unsupported file format. Please upload a PDF (.pdf) or Excel (.xlsx, .xls, .csv) file."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            return Response(result, status=status.HTTP_200_OK)
        except Exception as e:
            return Response(
                {"detail": f"Failed to extract quotation data: {str(e)}"},
                status=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

