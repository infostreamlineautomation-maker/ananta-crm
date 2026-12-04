from decimal import Decimal

from django.db import transaction
from rest_framework import serializers

from apps.catalog.models import Product
from apps.core.serializers import SameOrganizationFieldsMixin, collect_supplier_names, sync_suppliers_m2m
from apps.suppliers.models import Supplier

from .models import Order, OrderImage, OrderItem


class OrderImageSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderImage
        fields = ["id", "order", "image", "caption", "uploaded_at"]
        read_only_fields = ["uploaded_at"]


class OrderItemSerializer(SameOrganizationFieldsMixin, serializers.ModelSerializer):
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    product = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all(), required=False, allow_null=True)
    product_name = serializers.CharField(source="product.product_name", read_only=True)
    custom_product_name = serializers.CharField(max_length=200, required=False, allow_blank=True, write_only=True)
    same_organization_fields = ["product"]

    class Meta:
        model = OrderItem
        fields = [
            "id",
            "product",
            "product_name",
            "custom_product_name",
            "description",
            "qty",
            "rate",
            "amount",
            "image",
            "extra_data",
            "sort_order",
        ]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        product = attrs.get("product")
        custom_name = (attrs.get("custom_product_name") or "").strip()
        if custom_name:
            attrs["custom_product_name"] = custom_name
        if not product and not custom_name:
            raise serializers.ValidationError({"product": "Select a product or enter a custom product name."})
        return attrs


class OrderSerializer(SameOrganizationFieldsMixin, serializers.ModelSerializer):
    """Items are nested and writable: POST/PUT accept an `items` array and this
    serializer replaces the item set and recalculates totals server-side —
    qty/rate/grand_total are never taken from the client as-is, closing the
    legacy app's "browser computes the total, server trusts it" flaw."""

    items = OrderItemSerializer(many=True)
    images = OrderImageSerializer(many=True, read_only=True)
    client_name = serializers.CharField(source="client.client_name", read_only=True)
    company_name = serializers.CharField(source="client.company.company_name", read_only=True, default=None)
    supplier_name = serializers.SerializerMethodField()
    suppliers = serializers.PrimaryKeyRelatedField(
        many=True, queryset=Supplier.objects.all(), required=False
    )
    supplier_names = serializers.SerializerMethodField()
    project_name = serializers.CharField(source="project.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.username", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.username", read_only=True, default=None)
    due_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    product_names = serializers.SerializerMethodField()
    total_qty = serializers.SerializerMethodField()
    rates_preview = serializers.SerializerMethodField()
    same_organization_fields = ["client", "project", "supplier"]

    class Meta:
        model = Order
        fields = [
            "id", "order_no", "date", "client", "client_name", "company_name", "project", "project_name",
            "project_title", "product_names", "total_qty", "rates_preview", "supplier", "supplier_name", "suppliers", "supplier_names", "delivery_time",
            "description", "columns_config", "tax_percent", "subtotal", "tax_amount", "grand_total",
            "currency_code", "exchange_rate", "base_currency_code",
            "delivery_status", "payment_status", "paid_amount", "due_amount", "is_visible_to_staff",
            "approval_status", "submitted_by_client", "rejection_reason", "approved_by", "approved_by_name", "approved_at",
            "copied_from", "created_by", "created_by_name", "items", "images", "created_at", "updated_at",
        ]
        read_only_fields = [
            "order_no", "subtotal", "tax_amount", "grand_total", "due_amount",
            "total_qty", "rates_preview",
            "approval_status", "submitted_by_client", "rejection_reason", "approved_by", "approved_by_name", "approved_at",
            "copied_from", "created_by", "created_at", "updated_at",
        ]

    def to_internal_value(self, data):
        request = self.context.get("request")
        if request and getattr(getattr(request, "user", None), "is_portal_client", False) and isinstance(data, dict):
            user = request.user
            data = data.copy()
            if getattr(user, "linked_client_id", None):
                data["client"] = user.linked_client_id
            data["supplier"] = None
            data["suppliers"] = []
            data["tax_percent"] = "0"
            data["delivery_status"] = Order.PENDING
            data["payment_status"] = Order.PAYMENT_PENDING
            data["paid_amount"] = "0"
            data["is_visible_to_staff"] = True
            if isinstance(data.get("items"), list):
                sanitized_items = []
                for it in data["items"]:
                    if isinstance(it, dict):
                        it_copy = it.copy()
                        it_copy["rate"] = "0"
                        sanitized_items.append(it_copy)
                    else:
                        sanitized_items.append(it)
                data["items"] = sanitized_items
        return super().to_internal_value(data)

    def to_representation(self, instance):
        ret = super().to_representation(instance)
        request = self.context.get("request")
        if request and getattr(getattr(request, "user", None), "is_portal_client", False):
            # Mask internal supplier identity and internal flags for portal clients
            ret.pop("supplier", None)
            ret.pop("supplier_name", None)
            ret.pop("suppliers", None)
            ret.pop("supplier_names", None)
            ret.pop("is_visible_to_staff", None)
            ret.pop("copied_from", None)
        return ret

    def get_supplier_names(self, obj):
        return collect_supplier_names(obj)

    def get_supplier_name(self, obj):
        names = collect_supplier_names(obj)
        return ", ".join(names) if names else None

    def get_product_names(self, obj):
        names = [item.product.product_name for item in obj.items.all() if item.product]
        return ", ".join(names) if names else (obj.project_title or "")

    def get_total_qty(self, obj):
        items = list(obj.items.all())
        if not items:
            return 0
        return sum((item.qty for item in items if item.qty is not None), Decimal("0"))

    def get_rates_preview(self, obj):
        items = list(obj.items.all())
        if not items:
            return ""
        if len(items) == 1:
            return f"{items[0].rate}"
        return ", ".join(f"{it.rate}" for it in items[:3])


    def validate_items(self, value):
        if not value:
            raise serializers.ValidationError("An order needs at least one line item.")
        return value

    def _default_currency(self, client, organization):
        if client:
            country = client.effective_country
            if country:
                return country.currency_code
        return organization.default_currency_code

    def _resolve_items_products(self, items_data, organization, user):
        resolved = []
        for item_data in items_data:
            data = dict(item_data)
            custom_name = (data.pop("custom_product_name", "") or "").strip()
            if not data.get("product") and custom_name:
                existing = Product.objects.filter(
                    organization=organization,
                    is_deleted=False,
                    product_name__iexact=custom_name,
                ).first()
                if existing:
                    data["product"] = existing
                else:
                    data["product"] = Product.objects.create(
                        organization=organization,
                        product_name=custom_name,
                        created_by=user,
                    )
            resolved.append(data)
        return resolved

    @transaction.atomic
    def create(self, validated_data):
        items_data = validated_data.pop("items")
        suppliers_data = validated_data.pop("suppliers", None)
        if suppliers_data is not None:
            validated_data["supplier"] = suppliers_data[0] if suppliers_data else None
        supplier_provided = "supplier" in validated_data or suppliers_data is not None
        organization = validated_data["organization"]
        items_data = self._resolve_items_products(
            items_data, organization, validated_data.get("created_by")
        )

        if not validated_data.get("currency_code"):
            validated_data["currency_code"] = self._default_currency(validated_data.get("client"), organization)

        from apps.core.forex import get_exchange_rate
        base_curr = organization.default_currency_code or "INR"
        validated_data["base_currency_code"] = base_curr
        if not validated_data.get("exchange_rate") or validated_data.get("exchange_rate") == 1:
            validated_data["exchange_rate"] = get_exchange_rate(validated_data["currency_code"], base_curr, organization)

        from apps.core.numbering import next_number, next_request_number

        order = Order(**validated_data)
        if order.approval_status == Order.APPROVAL_PENDING:
            order.order_no = next_request_number(order.organization)
        else:
            order.order_no = next_number(order.organization, getattr(order.organization, "order_prefix", "AG/"))
        order.save()
        sync_suppliers_m2m(order, suppliers_data, supplier_provided)
        for i, item_data in enumerate(items_data):
            OrderItem.objects.create(order=order, sort_order=i, **item_data)
        order.recalc_totals()

        try:
            from apps.notifications.models import Notification

            if order.approval_status == Order.APPROVAL_PENDING:
                Notification.objects.create(
                    organization=order.organization,
                    audience=Notification.AUDIENCE_STAFF,
                    event_type=Notification.CLIENT_ORDER_REQUESTED,
                    title=f"Client order request {order.order_no}",
                    message=f"{order.client.client_name if order.client else 'Client'} requested a new order — awaiting Admin approval",
                    client=order.client,
                    order=order,
                )
                try:
                    from apps.marketing.automations import enqueue_crm_event_rules
                    enqueue_crm_event_rules("client_order_received", order.organization_id, "order", order.id)
                except Exception:
                    pass
            else:
                Notification.objects.create(
                    organization=order.organization,
                    audience=Notification.AUDIENCE_STAFF,
                    event_type=Notification.ORDER_CREATED,
                    title=f"New order {order.order_no}",
                    message=f"{order.client.client_name if order.client else 'Client'} — {order.currency_code} {order.grand_total:,.2f}",
                    client=order.client,
                    order=order,
                )
                if order.client:
                    Notification.objects.create(
                        organization=order.organization,
                        audience=Notification.AUDIENCE_CLIENT,
                        event_type=Notification.ORDER_CREATED,
                        title=f"New Order Confirmed — {order.order_no}",
                        message=(
                            f"Order placed ({order.currency_code} {order.grand_total:,.2f}). Reply in Inbox if you have any notes."
                            if (order.grand_total or 0) > 0
                            else "Your order has been booked. Reply in Inbox if you have any instructions."
                        ),
                        client=order.client,
                        order=order,
                    )
        except Exception:
            pass
        return order

    @transaction.atomic
    def update(self, instance, validated_data):
        items_data = validated_data.pop("items", None)
        suppliers_data = validated_data.pop("suppliers", None)
        supplier_provided = "supplier" in validated_data
        if suppliers_data is not None:
            validated_data["supplier"] = suppliers_data[0] if suppliers_data else None
        organization = instance.organization
        if "currency_code" in validated_data and validated_data["currency_code"] != instance.currency_code:
            from apps.core.forex import get_exchange_rate
            base_curr = organization.default_currency_code or "INR"
            validated_data["exchange_rate"] = get_exchange_rate(validated_data["currency_code"], base_curr, organization)
            validated_data["base_currency_code"] = base_curr

        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        if instance.payment_status == Order.PAYMENT_PAID and (instance.paid_amount is None or instance.paid_amount == 0):
            instance.paid_amount = instance.grand_total or Decimal("0")
        instance.save()
        sync_suppliers_m2m(instance, suppliers_data, supplier_provided)
        if items_data is not None:
            resolved_items = self._resolve_items_products(
                items_data, organization, validated_data.get("updated_by") or instance.created_by
            )
            instance.items.all().delete()
            for i, item_data in enumerate(resolved_items):
                OrderItem.objects.create(order=instance, sort_order=i, **item_data)
            instance.recalc_totals()
        return instance


class OrderCopySerializer(serializers.Serializer):
    """Input for the "Copy Order" action — matches the legacy staff workflow:
    clone client/items from an existing order into a fresh one for review."""

    date = serializers.DateField()
