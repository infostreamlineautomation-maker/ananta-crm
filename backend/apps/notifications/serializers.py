from rest_framework import serializers

from .models import InboxMessage, Notification


class NotificationSerializer(serializers.ModelSerializer):
    order_no = serializers.CharField(source="order.order_no", read_only=True, default=None)
    quotation_no = serializers.CharField(source="quotation.quotation_no", read_only=True, default=None)
    client_id_resolved = serializers.SerializerMethodField()
    client_name = serializers.SerializerMethodField()
    order_approval_status = serializers.CharField(source="order.approval_status", read_only=True, default=None)
    requires_action = serializers.SerializerMethodField()
    is_read = serializers.SerializerMethodField()
    is_dismissed = serializers.SerializerMethodField()

    class Meta:
        model = Notification
        fields = [
            "id",
            "audience",
            "event_type",
            "title",
            "message",
            "client",
            "client_id_resolved",
            "client_name",
            "order",
            "order_no",
            "quotation",
            "quotation_no",
            "order_approval_status",
            "requires_action",
            "created_at",
            "is_read",
            "is_dismissed",
        ]

    def _read_row(self, obj):
        if hasattr(obj, "my_reads"):
            return obj.my_reads[0] if obj.my_reads else None
        request = self.context.get("request")
        if not request or not getattr(request, "user", None):
            return None
        return obj.reads.filter(user=request.user).first()

    def get_client_id_resolved(self, obj):
        return obj.client_id or (obj.order.client_id if obj.order_id and obj.order else None) or (obj.quotation.client_id if obj.quotation_id and obj.quotation else None)

    def get_client_name(self, obj):
        if obj.client_id and obj.client:
            return obj.client.client_name
        if obj.order_id and obj.order and obj.order.client:
            return obj.order.client.client_name
        if obj.quotation_id and obj.quotation and obj.quotation.client:
            return obj.quotation.client.client_name
        return None

    def get_requires_action(self, obj):
        return (
            obj.event_type == Notification.CLIENT_ORDER_REQUESTED
            and getattr(obj.order, "approval_status", None) == "pending_approval"
        )

    def get_is_read(self, obj):
        if self.get_requires_action(obj):
            return False
        row = self._read_row(obj)
        return bool(row and row.read_at)

    def get_is_dismissed(self, obj):
        if self.get_requires_action(obj):
            return False
        row = self._read_row(obj)
        return bool(row and row.is_dismissed)


class InboxMessageSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()
    sender_role = serializers.SerializerMethodField()
    is_from_client = serializers.SerializerMethodField()
    is_mine = serializers.SerializerMethodField()
    order_no = serializers.CharField(source="order.order_no", read_only=True, default=None)
    quotation_no = serializers.CharField(source="quotation.quotation_no", read_only=True, default=None)
    client_name = serializers.CharField(source="client.client_name", read_only=True, default=None)
    attachment_url = serializers.SerializerMethodField()

    class Meta:
        model = InboxMessage
        fields = [
            "id",
            "channel",
            "client",
            "client_name",
            "sender",
            "sender_name",
            "sender_role",
            "is_from_client",
            "is_mine",
            "order",
            "order_no",
            "quotation",
            "quotation_no",
            "body",
            "attachment",
            "attachment_url",
            "attachment_name",
            "created_at",
        ]
        read_only_fields = ["id", "sender", "created_at"]

    def get_sender_name(self, obj):
        if not obj.sender:
            return "System"
        return obj.sender.get_full_name() or obj.sender.username

    def get_sender_role(self, obj):
        if not obj.sender:
            return "System"
        if getattr(obj.sender, "is_portal_client", False):
            return "Client"
        if obj.sender.is_superuser:
            return "Admin"
        return obj.sender.role.name if obj.sender.role else "Staff"

    def get_is_from_client(self, obj):
        return bool(obj.sender and getattr(obj.sender, "is_portal_client", False))

    def get_is_mine(self, obj):
        request = self.context.get("request")
        if not request or not getattr(request, "user", None):
            return False
        return obj.sender_id == request.user.id

    def get_attachment_url(self, obj):
        if not obj.attachment:
            return None
        request = self.context.get("request")
        url = obj.attachment.url
        return request.build_absolute_uri(url) if request else url
