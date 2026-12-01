from decimal import Decimal
from django.db import models as db_models
from django.utils import timezone
import django_filters
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.filters import SearchFilter
from rest_framework.response import Response

from apps.accounts.permissions import has_permission
from apps.core.filters import CRMOrderingFilter, DynamicQueryFilterBackend
from apps.core.modules import ADD, EDIT, ORDERS
from apps.core.numbering import next_number
from apps.core.viewsets import ModuleViewSet

from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.viewsets import ModelViewSet
from rest_framework.permissions import IsAuthenticated
from .models import Order, OrderImage, OrderItem
from .serializers import OrderCopySerializer, OrderImageSerializer, OrderSerializer


class OrderImageViewSet(ModelViewSet):
    serializer_class = OrderImageSerializer
    parser_classes = [MultiPartParser, FormParser]
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = OrderImage.objects.filter(order__organization=self.request.organization)
        user = self.request.user
        if getattr(user, "is_portal_client", False):
            client = getattr(user, "linked_client", None)
            if not client:
                return qs.none()
            return qs.filter(order__client=client)
        return qs

    def perform_create(self, serializer):
        order = serializer.validated_data.get("order")
        user = self.request.user
        if getattr(user, "is_portal_client", False):
            if not (has_permission(user, ORDERS, ADD) or has_permission(user, ORDERS, EDIT)):
                raise PermissionDenied("You do not have permission to upload images.")
            if not order or order.client_id != getattr(user, "linked_client_id", None):
                raise PermissionDenied("You can only upload images to your own order requests.")
            if order.approval_status != Order.APPROVAL_PENDING:
                raise PermissionDenied("Images cannot be modified once an order is accepted or declined.")
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        if getattr(user, "is_portal_client", False):
            if not has_permission(user, ORDERS, EDIT):
                raise PermissionDenied("You do not have permission to delete images.")
            if instance.order.client_id != getattr(user, "linked_client_id", None) or instance.order.approval_status != Order.APPROVAL_PENDING:
                raise PermissionDenied("Images cannot be modified once an order is accepted or declined.")
        instance.delete()


def can_view_all_orders(user) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if user.is_superuser:
        return True
    if getattr(user, "is_portal_client", False):
        return False
    if getattr(user, "role_id", None) and user.role:
        from apps.accounts.permissions import has_permission
        from apps.core.modules import ORDERS, VIEW
        return has_permission(user, ORDERS, VIEW)
    return False


class OrderFilter(django_filters.FilterSet):
    order_no = django_filters.CharFilter(field_name="order_no", lookup_expr="icontains")
    project_title = django_filters.CharFilter(field_name="project_title", lookup_expr="icontains")
    client_name = django_filters.CharFilter(field_name="client__client_name", lookup_expr="icontains")
    company_name = django_filters.CharFilter(field_name="client__company__company_name", lookup_expr="icontains")
    supplier = django_filters.NumberFilter(method="filter_supplier")
    supplier_name = django_filters.CharFilter(method="filter_supplier_name")
    delivery_time = django_filters.CharFilter(field_name="delivery_time", lookup_expr="icontains")
    description = django_filters.CharFilter(field_name="description", lookup_expr="icontains")
    currency_code = django_filters.CharFilter(field_name="currency_code", lookup_expr="iexact")

    min_subtotal = django_filters.NumberFilter(field_name="subtotal", lookup_expr="gte")
    max_subtotal = django_filters.NumberFilter(field_name="subtotal", lookup_expr="lte")
    subtotal_min = django_filters.NumberFilter(field_name="subtotal", lookup_expr="gte")
    subtotal_max = django_filters.NumberFilter(field_name="subtotal", lookup_expr="lte")

    min_tax_percent = django_filters.NumberFilter(field_name="tax_percent", lookup_expr="gte")
    max_tax_percent = django_filters.NumberFilter(field_name="tax_percent", lookup_expr="lte")
    tax_percent_min = django_filters.NumberFilter(field_name="tax_percent", lookup_expr="gte")
    tax_percent_max = django_filters.NumberFilter(field_name="tax_percent", lookup_expr="lte")

    min_tax_amount = django_filters.NumberFilter(field_name="tax_amount", lookup_expr="gte")
    max_tax_amount = django_filters.NumberFilter(field_name="tax_amount", lookup_expr="lte")
    tax_amount_min = django_filters.NumberFilter(field_name="tax_amount", lookup_expr="gte")
    tax_amount_max = django_filters.NumberFilter(field_name="tax_amount", lookup_expr="lte")

    min_amount = django_filters.NumberFilter(field_name="grand_total", lookup_expr="gte")
    max_amount = django_filters.NumberFilter(field_name="grand_total", lookup_expr="lte")
    amount_min = django_filters.NumberFilter(field_name="grand_total", lookup_expr="gte")
    amount_max = django_filters.NumberFilter(field_name="grand_total", lookup_expr="lte")
    grand_total_min = django_filters.NumberFilter(field_name="grand_total", lookup_expr="gte")
    grand_total_max = django_filters.NumberFilter(field_name="grand_total", lookup_expr="lte")

    min_paid_amount = django_filters.NumberFilter(field_name="paid_amount", lookup_expr="gte")
    max_paid_amount = django_filters.NumberFilter(field_name="paid_amount", lookup_expr="lte")
    paid_amount_min = django_filters.NumberFilter(field_name="paid_amount", lookup_expr="gte")
    paid_amount_max = django_filters.NumberFilter(field_name="paid_amount", lookup_expr="lte")

    min_due_amount = django_filters.NumberFilter(field_name="annotated_due_amount", lookup_expr="gte")
    max_due_amount = django_filters.NumberFilter(field_name="annotated_due_amount", lookup_expr="lte")
    due_amount_min = django_filters.NumberFilter(field_name="annotated_due_amount", lookup_expr="gte")
    due_amount_max = django_filters.NumberFilter(field_name="annotated_due_amount", lookup_expr="lte")

    date_from = django_filters.DateFilter(field_name="date", lookup_expr="gte")
    date_to = django_filters.DateFilter(field_name="date", lookup_expr="lte")
    created_at_from = django_filters.DateFilter(field_name="created_at__date", lookup_expr="gte")
    created_at_to = django_filters.DateFilter(field_name="created_at__date", lookup_expr="lte")
    updated_at_from = django_filters.DateFilter(field_name="updated_at__date", lookup_expr="gte")
    updated_at_to = django_filters.DateFilter(field_name="updated_at__date", lookup_expr="lte")

    country = django_filters.NumberFilter(field_name="client__country_id")
    client_group = django_filters.NumberFilter(field_name="client__groups__id", distinct=True)
    product = django_filters.CharFilter(field_name="items__product__product_name", lookup_expr="icontains", distinct=True)
    product_name = django_filters.CharFilter(field_name="items__product__product_name", lookup_expr="icontains", distinct=True)

    def filter_supplier(self, queryset, name, value):
        if not value:
            return queryset
        return queryset.filter(db_models.Q(supplier_id=value) | db_models.Q(suppliers__id=value)).distinct()

    def filter_supplier_name(self, queryset, name, value):
        val = (value or "").strip()
        if not val:
            return queryset
        return queryset.filter(
            db_models.Q(supplier__supplier_name__icontains=val)
            | db_models.Q(suppliers__supplier_name__icontains=val)
        ).distinct()

    class Meta:
        model = Order
        fields = [
            "order_no",
            "project_title",
            "client_name",
            "company_name",
            "supplier_name",
            "delivery_time",
            "description",
            "currency_code",
            "delivery_status",
            "payment_status",
            "approval_status",
            "submitted_by_client",
            "client",
            "client__company",
            "supplier",
            "project",
            "product",
            "product_name",
            "min_subtotal",
            "max_subtotal",
            "subtotal_min",
            "subtotal_max",
            "min_tax_percent",
            "max_tax_percent",
            "tax_percent_min",
            "tax_percent_max",
            "min_tax_amount",
            "max_tax_amount",
            "tax_amount_min",
            "tax_amount_max",
            "min_amount",
            "max_amount",
            "amount_min",
            "amount_max",
            "grand_total_min",
            "grand_total_max",
            "min_paid_amount",
            "max_paid_amount",
            "paid_amount_min",
            "paid_amount_max",
            "min_due_amount",
            "max_due_amount",
            "due_amount_min",
            "due_amount_max",
            "date_from",
            "date_to",
            "created_at_from",
            "created_at_to",
            "updated_at_from",
            "updated_at_to",
            "country",
            "client_group",
        ]


class OrderViewSet(ModuleViewSet):
    serializer_class = OrderSerializer
    module_name = ORDERS
    filter_backends = [DjangoFilterBackend, SearchFilter, CRMOrderingFilter, DynamicQueryFilterBackend]
    filterset_class = OrderFilter
    search_fields = ["order_no", "description", "client__client_name", "client__company__company_name", "items__product__product_name", "project_title", "supplier__supplier_name", "suppliers__supplier_name"]

    def check_permissions(self, request):
        if getattr(self, "action", None) in ("accept", "reject"):
            if not request.user or not request.user.is_authenticated:
                self.permission_denied(request)
            if getattr(request.user, "is_portal_client", False):
                self.permission_denied(request, message="Client portal users cannot approve or decline orders.")
            from apps.core.modules import SUBMIT
            if not (request.user.is_superuser or has_permission(request.user, ORDERS, EDIT) or has_permission(request.user, ORDERS, SUBMIT)):
                self.permission_denied(request, message="You do not have permission to review order requests.")
            return

        super().check_permissions(request)
        if getattr(request.user, "is_portal_client", False):
            if request.method == "DELETE":
                self.permission_denied(request, message="Client portal users cannot delete orders directly.")

    def get_queryset(self):
        due_expr = db_models.functions.Greatest(
            db_models.F("grand_total") - db_models.functions.Coalesce(db_models.F("paid_amount"), db_models.Value(0, output_field=db_models.DecimalField())),
            db_models.Value(0, output_field=db_models.DecimalField()),
            output_field=db_models.DecimalField(max_digits=12, decimal_places=2),
        )
        qs = Order.objects.filter(organization=self.request.organization).annotate(
            annotated_due_amount=due_expr,
        ).select_related(
            "client", "client__company", "supplier", "project", "created_by", "approved_by"
        ).prefetch_related("items__product", "images", "suppliers")
        has_project = self.request.query_params.get("has_project")
        if has_project == "true":
            qs = qs.filter(project__isnull=False)
        elif has_project == "false":
            qs = qs.filter(project__isnull=True)

        user = self.request.user
        if getattr(user, "is_portal_client", False):
            client = getattr(user, "linked_client", None)
            if not client:
                return qs.none()
            return qs.filter(client=client)

        if not can_view_all_orders(user):
            qs = qs.filter(
                db_models.Q(created_by=user)
                | db_models.Q(is_visible_to_staff=True, created_by__is_superuser=True)
                | db_models.Q(is_visible_to_staff=True, created_by__role__name="Admin")
            )

        # Keep main Projects (/orders) clean: only show approved orders by default.
        # Admin Order Requests page passes ?scope=requests (or explicit ?approval_status=...).
        if getattr(self, "action", None) == "list":
            scope = self.request.query_params.get("scope")
            approval_param = self.request.query_params.get("approval_status")
            if scope == "requests":
                qs = qs.filter(submitted_by_client=True)
            elif not approval_param:
                qs = qs.filter(approval_status=Order.APPROVAL_APPROVED)
        return qs

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())

        due_expr = db_models.functions.Greatest(
            db_models.F("grand_total") - db_models.functions.Coalesce(db_models.F("paid_amount"), db_models.Value(0, output_field=db_models.DecimalField())),
            db_models.Value(0, output_field=db_models.DecimalField()),
            output_field=db_models.DecimalField(max_digits=12, decimal_places=2),
        )

        subquery = queryset.values("id")
        aggregates = Order.objects.filter(id__in=subquery).annotate(
            annotated_due_amount=due_expr,
        ).aggregate(
            total_grand_total=db_models.functions.Coalesce(
                db_models.Sum("grand_total"),
                db_models.Value(Decimal("0.00")),
                output_field=db_models.DecimalField(max_digits=14, decimal_places=2),
            ),
            total_paid_amount=db_models.functions.Coalesce(
                db_models.Sum("paid_amount"),
                db_models.Value(Decimal("0.00")),
                output_field=db_models.DecimalField(max_digits=14, decimal_places=2),
            ),
            total_due_amount=db_models.functions.Coalesce(
                db_models.Sum("annotated_due_amount"),
                db_models.Value(Decimal("0.00")),
                output_field=db_models.DecimalField(max_digits=14, decimal_places=2),
            ),
        )

        currency_breakdown = Order.objects.filter(id__in=subquery).annotate(
            annotated_due_amount=due_expr,
        ).values("currency_code").annotate(
            grand_total=db_models.functions.Coalesce(
                db_models.Sum("grand_total"),
                db_models.Value(Decimal("0.00")),
                output_field=db_models.DecimalField(max_digits=14, decimal_places=2),
            ),
            paid_amount=db_models.functions.Coalesce(
                db_models.Sum("paid_amount"),
                db_models.Value(Decimal("0.00")),
                output_field=db_models.DecimalField(max_digits=14, decimal_places=2),
            ),
            due_amount=db_models.functions.Coalesce(
                db_models.Sum("annotated_due_amount"),
                db_models.Value(Decimal("0.00")),
                output_field=db_models.DecimalField(max_digits=14, decimal_places=2),
            ),
        )
        from apps.core.forex import get_exchange_rate

        org = getattr(self.request, "organization", None)
        base_curr = (getattr(org, "default_currency_code", "INR") or "INR").upper()

        converted_grand = Decimal("0.00")
        converted_paid = Decimal("0.00")
        converted_due = Decimal("0.00")

        currency_totals = {}
        for item in currency_breakdown:
            c_code = (item["currency_code"] or base_curr).upper()
            rate = Decimal(str(get_exchange_rate(c_code, base_curr, org)))
            gt = item["grand_total"]
            pa = item["paid_amount"]
            da = item["due_amount"]
            conv_gt = round(gt * rate, 2)
            conv_pa = round(pa * rate, 2)
            conv_da = round(da * rate, 2)
            currency_totals[c_code] = {
                "grand_total": str(gt),
                "paid_amount": str(pa),
                "due_amount": str(da),
                "exchange_rate": str(rate),
                "converted_grand_total": str(conv_gt),
                "converted_paid_amount": str(conv_pa),
                "converted_due_amount": str(conv_da),
            }
            converted_grand += conv_gt
            converted_paid += conv_pa
            converted_due += conv_da

        has_foreign = any(c != base_curr for c in currency_totals.keys())
        converted_totals = {
            "base_currency": base_curr,
            "grand_total": str(round(converted_grand, 2)),
            "paid_amount": str(round(converted_paid, 2)),
            "due_amount": str(round(converted_due, 2)),
            "has_foreign_currency": has_foreign,
        }

        request_counts = None
        if org and not getattr(self.request.user, "is_portal_client", False):
            agg = Order.objects.filter(organization=org, submitted_by_client=True).aggregate(
                rejected=db_models.Count("id", filter=db_models.Q(approval_status=Order.APPROVAL_REJECTED)),
                approved=db_models.Count("id", filter=db_models.Q(approval_status=Order.APPROVAL_APPROVED)),
            )
            pending_approval_count = Order.objects.filter(
                organization=org, approval_status=Order.APPROVAL_PENDING
            ).count()
            request_counts = {
                "pending": pending_approval_count,
                "rejected": agg["rejected"] or 0,
                "approved": agg["approved"] or 0,
            }
        else:
            pending_approval_count = 0

        page = self.paginate_queryset(queryset)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            response = self.get_paginated_response(serializer.data)
            response.data["total_grand_total"] = str(round(converted_grand, 2))
            response.data["total_paid_amount"] = str(round(converted_paid, 2))
            response.data["total_due_amount"] = str(round(converted_due, 2))
            response.data["currency_totals"] = currency_totals
            response.data["converted_totals"] = converted_totals
            response.data["pending_approval_count"] = pending_approval_count
            if request_counts is not None:
                response.data["request_counts"] = request_counts
            return response

        serializer = self.get_serializer(queryset, many=True)
        payload = {
            "results": serializer.data,
            "total_grand_total": str(round(converted_grand, 2)),
            "total_paid_amount": str(round(converted_paid, 2)),
            "total_due_amount": str(round(converted_due, 2)),
            "currency_totals": currency_totals,
            "converted_totals": converted_totals,
            "pending_approval_count": pending_approval_count,
        }
        if request_counts is not None:
            payload["request_counts"] = request_counts
        return Response(payload)

    def perform_create(self, serializer):
        extra = {}
        is_portal = getattr(self.request.user, "is_portal_client", False)
        if hasattr(Order, "created_by"):
            extra["created_by"] = self.request.user
        if is_portal:
            linked_client = getattr(self.request.user, "linked_client", None)
            if not linked_client:
                raise PermissionDenied("Your portal account must be linked to a client profile before placing orders.")
            extra["client"] = linked_client
            extra["organization"] = linked_client.organization
            extra["approval_status"] = Order.APPROVAL_PENDING
            extra["submitted_by_client"] = True
        elif hasattr(Order, "organization_id") and getattr(self.request, "organization", None):
            extra["organization"] = self.request.organization

        order = serializer.save(**extra)
        from apps.core.models import ActivityLog

        try:
            ActivityLog.objects.create(
                user=self.request.user,
                module="orders",
                object_id=str(order.id),
                action="client_requested" if is_portal else "created",
                details=(
                    f"Client portal order request {order.order_no} submitted by {self.request.user.username} — awaiting Admin approval"
                    if is_portal
                    else f"Order {order.order_no} created for {order.client.client_name if order.client else 'Client'} (Total: {order.currency_code} {order.grand_total:,.2f})"
                ),
            )
        except Exception:
            pass

        org = order.organization or getattr(self.request, "organization", None)
        if org and (is_portal or org.notify_on_new_order):
            try:
                from apps.organizations.mailer import send_admin_alert
                action_url = f"{self.request.scheme}://{self.request.get_host()}/orders/{order.id}"
                creator_name = self.request.user.get_full_name() or self.request.user.username
                client_name = order.client.client_name if order.client else "Walk-in / None"
                if is_portal:
                    send_admin_alert(
                        org=org,
                        subject=f"New Client Order Request: {order.order_no} ({client_name})",
                        heading=f"Client Order Request Awaiting Approval: {order.order_no}",
                        details_table={
                            "Order Number": order.order_no,
                            "Client": client_name,
                            "Project / Title": order.project_title or "—",
                            "Date": str(order.date),
                            "Requested Qty": str(order.items.first().qty if order.items.exists() else "—"),
                            "Submitted By": creator_name,
                        },
                        action_url=action_url,
                        action_label="Review & Accept Order",
                        user=self.request.user,
                        client=order.client,
                        order=order,
                    )
                else:
                    send_admin_alert(
                        org=org,
                        subject=f"New Order Booked: {order.order_no} ({client_name})",
                        heading=f"New Order Created: {order.order_no}",
                        details_table={
                            "Order Number": order.order_no,
                            "Client": client_name,
                            "Date": str(order.date),
                            "Grand Total": f"{order.grand_total} {order.currency_code or org.default_currency_code}",
                            "Delivery Status": order.delivery_status.replace("_", " ").title(),
                            "Payment Status": order.payment_status.replace("_", " ").title(),
                            "Booked By": creator_name,
                        },
                        action_url=action_url,
                        action_label="View Order in CRM",
                        user=self.request.user,
                        client=order.client,
                        order=order,
                    )
            except Exception:
                pass

    def perform_update(self, serializer):
        prev_instance = self.get_object()
        if getattr(self.request.user, "is_portal_client", False):
            if (
                prev_instance.client_id != getattr(self.request.user, "linked_client_id", None)
                or not prev_instance.submitted_by_client
                or prev_instance.approval_status != Order.APPROVAL_PENDING
            ):
                raise PermissionDenied("Once an order request has been accepted or declined, it can no longer be edited from the portal.")

        prev_payment_status = prev_instance.payment_status
        prev_delivery_status = prev_instance.delivery_status
        prev_paid_amount = prev_instance.paid_amount
        prev_grand_total = prev_instance.grand_total

        order = serializer.save(updated_by=self.request.user)
        from apps.core.models import ActivityLog

        try:
            logged_any = False
            if prev_delivery_status != order.delivery_status:
                logged_any = True
                ActivityLog.objects.create(
                    user=self.request.user,
                    module="orders",
                    object_id=str(order.id),
                    action="delivery_changed",
                    details=f"Delivery status changed from \"{prev_delivery_status.replace('_', ' ').title()}\" to \"{order.delivery_status.replace('_', ' ').title()}\"",
                )

            if prev_payment_status != order.payment_status or prev_paid_amount != order.paid_amount:
                logged_any = True
                if order.payment_status == Order.PAYMENT_PAID:
                    details = f"Payment marked as Paid (Full amount {order.currency_code} {order.grand_total:,.2f})"
                elif order.payment_status == Order.PAYMENT_PARTIAL:
                    details = f"Payment updated to Partial (Paid: {order.currency_code} {order.paid_amount:,.2f}, Balance due: {order.currency_code} {order.due_amount:,.2f})"
                else:
                    details = "Payment status marked as Pending"
                ActivityLog.objects.create(
                    user=self.request.user,
                    module="orders",
                    object_id=str(order.id),
                    action="payment_updated",
                    details=details,
                )

            if prev_grand_total != order.grand_total:
                logged_any = True
                ActivityLog.objects.create(
                    user=self.request.user,
                    module="orders",
                    object_id=str(order.id),
                    action="amount_updated",
                    details=f"Grand total updated from {order.currency_code} {prev_grand_total:,.2f} to {order.currency_code} {order.grand_total:,.2f}",
                )

            if not logged_any:
                ActivityLog.objects.create(
                    user=self.request.user,
                    module="orders",
                    object_id=str(order.id),
                    action="updated",
                    details="Order details and line items updated",
                )
        except Exception:
            pass

        org = self.request.organization
        if not org:
            return

        try:
            from apps.organizations.mailer import send_admin_alert
            action_url = f"{self.request.scheme}://{self.request.get_host()}/orders/{order.id}"
            client_name = order.client.client_name if order.client else "Client"
            updater_name = self.request.user.get_full_name() or self.request.user.username

            # Payment Status Update Alert
            if org.notify_on_payment_received and prev_payment_status != order.payment_status and order.payment_status in ["paid", "partial"]:
                send_admin_alert(
                    org=org,
                    subject=f"Payment Received: Order {order.order_no} marked {order.payment_status.title()}",
                    heading=f"Payment Update: {order.order_no}",
                    details_table={
                        "Order Number": order.order_no,
                        "Client": client_name,
                        "Payment Status": order.payment_status.replace("_", " ").title(),
                        "Total Bill": f"{order.grand_total} {order.currency_code or org.default_currency_code}",
                        "Amount Received": f"{order.paid_amount} {order.currency_code or org.default_currency_code}",
                        "Outstanding Due": f"{order.due_amount} {order.currency_code or org.default_currency_code}",
                        "Updated By": updater_name,
                    },
                    action_url=action_url,
                    action_label="View Order in CRM",
                    user=self.request.user,
                    client=order.client,
                    order=order,
                )

            # Delivery Status Alert
            if org.notify_on_order_delivered and prev_delivery_status != order.delivery_status and order.delivery_status == "delivered":
                send_admin_alert(
                    org=org,
                    subject=f"Order Delivered: {order.order_no} ({client_name})",
                    heading=f"Order Delivery Completed: {order.order_no}",
                    details_table={
                        "Order Number": order.order_no,
                        "Client": client_name,
                        "Delivery Status": "Delivered",
                        "Updated By": updater_name,
                    },
                    action_url=action_url,
                    action_label="View Order in CRM",
                    user=self.request.user,
                    client=order.client,
                    order=order,
                )
        except Exception:
            pass

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        """Accept/approve a client-submitted order request, promote temporary REQ-...
        number to official project number, and optionally set pricing/supplier/status."""
        from apps.core.numbering import next_number
        from apps.suppliers.models import Supplier

        order = self.get_object()
        prev_order_no = order.order_no

        order.approval_status = Order.APPROVAL_APPROVED
        order.approved_by = request.user
        order.approved_at = timezone.now()
        order.rejection_reason = ""

        if order.order_no.startswith("REQ-"):
            order.order_no = next_number(
                order.organization, getattr(order.organization, "order_prefix", "AG/")
            )

        next_delivery = request.data.get("delivery_status")
        valid_delivery = {choice[0] for choice in Order.DELIVERY_STATUS_CHOICES}
        if next_delivery in valid_delivery:
            order.delivery_status = next_delivery
        elif request.data.get("start_production"):
            order.delivery_status = Order.IN_PROCESS

        if "tax_percent" in request.data and request.data.get("tax_percent") not in (None, ""):
            try:
                order.tax_percent = Decimal(str(request.data.get("tax_percent")))
            except Exception:
                return Response({"detail": "Invalid tax_percent value."}, status=400)

        suppliers_to_sync = None
        if "suppliers" in request.data and isinstance(request.data.get("suppliers"), list):
            sup_ids = [s for s in request.data.get("suppliers") if s not in (None, "")]
            sups = list(Supplier.objects.filter(id__in=sup_ids, organization=order.organization))
            if len(sups) != len(set(sup_ids)):
                return Response({"detail": "All selected suppliers must belong to this organization."}, status=400)
            id_map = {s.id: s for s in sups}
            ordered_sups = [id_map[int(sid)] for sid in sup_ids if int(sid) in id_map]
            order.supplier = ordered_sups[0] if ordered_sups else None
            suppliers_to_sync = ordered_sups
        elif "supplier" in request.data:
            sup_val = request.data.get("supplier")
            if sup_val in (None, ""):
                order.supplier = None
                suppliers_to_sync = []
            else:
                sup = Supplier.objects.filter(id=sup_val, organization=order.organization).first()
                if not sup:
                    return Response({"detail": "Invalid supplier for this organization."}, status=400)
                order.supplier = sup
                suppliers_to_sync = [sup]

        rate_val = request.data.get("rate")
        if rate_val not in (None, ""):
            try:
                new_rate = Decimal(str(rate_val))
            except Exception:
                return Response({"detail": "Invalid unit rate value."}, status=400)
            order.items.update(rate=new_rate)

        order.updated_by = request.user
        order.save(update_fields=[
            "order_no",
            "approval_status",
            "approved_by",
            "approved_at",
            "rejection_reason",
            "delivery_status",
            "tax_percent",
            "supplier",
            "updated_by",
            "updated_at",
        ])
        order.recalc_totals()
        if suppliers_to_sync is not None:
            order.suppliers.set(suppliers_to_sync)

        from apps.core.models import ActivityLog
        from apps.notifications.models import Notification

        try:
            approver_name = request.user.get_full_name() or request.user.username
            detail_msg = (
                f"Order request {prev_order_no} accepted as {order.order_no} by {approver_name}"
                if prev_order_no != order.order_no
                else f"Order request {order.order_no} accepted by {approver_name}"
            )
            ActivityLog.objects.create(
                user=request.user,
                module="orders",
                object_id=str(order.id),
                action="approved",
                details=detail_msg,
            )
            price_note = (
                f" Total Amount: {order.currency_code} {order.grand_total:,.2f}."
                if (order.grand_total or Decimal("0")) > 0
                else " Pricing will be updated shortly."
            )
            Notification.objects.create(
                organization=order.organization,
                audience=Notification.AUDIENCE_CLIENT,
                event_type=Notification.ORDER_APPROVED,
                title=f"Order {order.order_no} Accepted",
                message=f"Your order request ({prev_order_no}) is confirmed as {order.order_no} by {approver_name}.{price_note} Reply in Inbox if you want to convey anything.",
                client=order.client,
                order=order,
            )
            self._resolve_client_request_notifications(order, request.user)
        except Exception:
            pass

        return Response(self.get_serializer(order).data)

    def _resolve_client_request_notifications(self, order, actor):
        """Mark pending client_order_requested alerts for `order` as read & dismissed
        for staff once Admin has accepted or declined the request."""
        from apps.accounts.models import User
        from apps.notifications.models import Notification, NotificationRead

        pending_notifs = list(
            Notification.objects.filter(order=order, event_type=Notification.CLIENT_ORDER_REQUESTED)
        )
        if not pending_notifs:
            return
        now = timezone.now()
        staff_ids = set(
            User.objects.filter(
                db_models.Q(organization_memberships__organization=order.organization)
                | db_models.Q(is_superuser=True)
            )
            .exclude(user_type="portal_user")
            .values_list("id", flat=True)
        )
        if actor and actor.id:
            staff_ids.add(actor.id)
        for notif in pending_notifs:
            for uid in staff_ids:
                row, _ = NotificationRead.objects.get_or_create(user_id=uid, notification=notif)
                if not row.read_at:
                    row.read_at = now
                row.is_dismissed = True
                row.save(update_fields=["read_at", "is_dismissed"])

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        """Decline a client-submitted order request with a reason."""
        order = self.get_object()
        reason = (request.data.get("reason") or request.data.get("notes") or "").strip()
        if not reason:
            return Response({"detail": "Please provide a reason for declining this order request."}, status=400)

        order.approval_status = Order.APPROVAL_REJECTED
        order.rejection_reason = reason
        order.approved_by = request.user
        order.approved_at = timezone.now()
        order.updated_by = request.user
        order.save(update_fields=["approval_status", "rejection_reason", "approved_by", "approved_at", "updated_by", "updated_at"])

        from apps.core.models import ActivityLog
        from apps.notifications.models import Notification

        try:
            reviewer_name = request.user.get_full_name() or request.user.username
            ActivityLog.objects.create(
                user=request.user,
                module="orders",
                object_id=str(order.id),
                action="rejected",
                details=f"Order request {order.order_no} declined by {reviewer_name}: {reason}",
            )
            Notification.objects.create(
                organization=order.organization,
                audience=Notification.AUDIENCE_CLIENT,
                event_type=Notification.ORDER_REJECTED,
                title=f"Order {order.order_no} Declined",
                message=f"Reason: {reason[:400]}. Reply in Inbox if you would like to discuss or revise.",
                client=order.client,
                order=order,
            )
            self._resolve_client_request_notifications(order, request.user)
        except Exception:
            pass

        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=["get"])
    def timeline(self, request, pk=None):
        """Unified chronological history & activity timeline for the order."""
        order = self.get_object()
        from apps.core.models import ActivityLog
        from apps.organizations.models import CommunicationLog

        activities = ActivityLog.objects.filter(module="orders", object_id=str(order.id)).select_related("user")
        communications = CommunicationLog.objects.filter(order=order).select_related("sent_by")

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
                "title": f"{c.channel.title()} Notification Sent",
                "description": f"Sent to {c.recipient} — {c.subject}" + (f": {c.message[:120]}..." if c.message else ""),
                "user_name": user_name,
                "created_at": c.created_at.isoformat(),
                "source": "communication",
            })

        events.sort(key=lambda x: x["created_at"], reverse=True)
        return Response(events)

    @action(detail=True, methods=["post"])
    def copy(self, request, pk=None):
        """Clone an existing order into a fresh draft — the legacy "Copy
        Order" action, available to whoever can view the source order and add
        new orders."""
        source = self.get_object()
        input_serializer = OrderCopySerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)

        copied_title = f"{source.project_title} (Copy)".strip() if source.project_title else "(Copy)"

        new_order = Order.objects.create(
            organization=source.organization,
            order_no=next_number(source.organization, getattr(source.organization, "order_prefix", "AG/")),
            date=input_serializer.validated_data["date"],
            client=source.client,
            project_title=copied_title,
            project=source.project,
            supplier=source.supplier,
            delivery_time=source.delivery_time,
            description=source.description,
            columns_config=source.columns_config,
            tax_percent=source.tax_percent,
            currency_code=source.currency_code,
            exchange_rate=source.exchange_rate,
            base_currency_code=source.base_currency_code,
            is_visible_to_staff=True,
            copied_from=source,
            created_by=request.user,
        )
        for i, item in enumerate(source.items.all()):
            OrderItem.objects.create(
                order=new_order,
                product=item.product,
                description=item.description,
                qty=item.qty,
                rate=item.rate,
                image=item.image,
                extra_data=item.extra_data,
                sort_order=i,
            )
        for img in source.images.all():
            OrderImage.objects.create(
                order=new_order,
                image=img.image,
                caption=img.caption,
            )
        new_order.recalc_totals()
        copied_suppliers = list(source.suppliers.all())
        if not copied_suppliers and source.supplier:
            copied_suppliers = [source.supplier]
        new_order.suppliers.set(copied_suppliers)

        from apps.core.models import ActivityLog
        try:
            ActivityLog.objects.create(
                user=request.user,
                module="orders",
                object_id=str(new_order.id),
                action="created",
                details=f"Order {new_order.order_no} cloned from {source.order_no}",
            )
        except Exception:
            pass

        return Response(OrderSerializer(new_order).data, status=201)


    @action(detail=True, methods=["post"], url_path="send-notification")
    def send_notification(self, request, pk=None):
        order = self.get_object()
        data = request.data
        channel = data.get("channel", "email")
        recipient = data.get("recipient", "").strip()
        subject = data.get("subject", f"Order Update - {order.order_no}").strip()
        message_body = data.get("message", "").strip()

        if not recipient:
            return Response({"detail": "Recipient is required."}, status=400)

        org = request.organization
        from apps.organizations.mailer import build_branded_html_email, send_organization_email
        from apps.organizations.models import CommunicationLog

        if channel == "email":
            # Format body paragraphs into HTML
            formatted_html = "".join(f"<p>{p.strip()}</p>" for p in message_body.split("\n\n") if p.strip()) or f"<p>{message_body}</p>"
            
            # Action button back to order/invoice
            action_url = f"{request.scheme}://{request.get_host()}/orders/{order.id}/print"
            full_html = build_branded_html_email(
                org=org,
                title=subject,
                content_html=formatted_html,
                action_url=action_url,
                action_label="View Tax Invoice / Bill",
            )
            try:
                send_organization_email(
                    org=org,
                    recipient_list=[recipient],
                    subject=subject,
                    html_content=full_html,
                    text_content=message_body,
                    user=request.user,
                    client=order.client,
                    order=order,
                )
                return Response({"detail": f"Notification email sent to {recipient}."})
            except Exception as e:
                return Response({"detail": f"Failed to send email: {str(e)}"}, status=400)

        elif channel == "whatsapp":
            CommunicationLog.objects.create(
                organization=org,
                client=order.client,
                order=order,
                channel="whatsapp",
                recipient=recipient,
                subject=subject,
                message=message_body,
                status="logged",
                sent_by=request.user,
            )
            return Response({"detail": "WhatsApp communication logged."})

        return Response({"detail": "Invalid channel."}, status=400)
