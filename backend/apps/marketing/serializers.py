from django.utils.text import get_valid_filename, slugify
from rest_framework import serializers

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
    MarketingSuppression,
    save_template_to_disk,
)


class EmailTemplateListSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.get_full_name", read_only=True, default="")

    class Meta:
        model = EmailTemplate
        fields = [
            "id",
            "name",
            "slug",
            "default_subject",
            "file_name",
            "disk_relative_path",
            "is_default",
            "is_active",
            "created_by_name",
            "created_at",
            "updated_at",
        ]


class EmailTemplateDetailSerializer(EmailTemplateListSerializer):
    class Meta(EmailTemplateListSerializer.Meta):
        fields = EmailTemplateListSerializer.Meta.fields + ["html_content"]


class EmailTemplateWriteSerializer(serializers.ModelSerializer):
    html_file = serializers.FileField(write_only=True, required=False)
    html_content = serializers.CharField(required=False, allow_blank=True)

    class Meta:
        model = EmailTemplate
        fields = ["id", "name", "default_subject", "is_default", "is_active", "html_file", "html_content"]

    def validate(self, attrs):
        html_file = attrs.get("html_file")
        raw_html = attrs.get("html_content")

        if html_file is not None:
            fname = html_file.name or "template.html"
            if not fname.lower().endswith((".html", ".htm")):
                raise serializers.ValidationError({"html_file": "Only .html or .htm template files are allowed."})
            if html_file.size > 5 * 1024 * 1024:
                raise serializers.ValidationError({"html_file": "Template HTML file must be under 5 MB."})
            content = html_file.read().decode("utf-8-sig", errors="replace").strip()
            if not content:
                raise serializers.ValidationError({"html_file": "Uploaded HTML file is empty."})
            attrs["_parsed_html"] = content
            attrs["_parsed_file_name"] = get_valid_filename(fname)
        elif raw_html is not None:
            content = raw_html.strip()
            if not content:
                raise serializers.ValidationError({"html_content": "HTML template content cannot be empty."})
            attrs["_parsed_html"] = content
        elif self.instance is None:
            raise serializers.ValidationError({"html_file": "Please upload an .html template file."})

        return attrs

    def _unique_slug(self, org, base_name: str, exclude_id=None) -> str:
        base = slugify(base_name)[:160] or "template"
        slug = base
        idx = 2
        qs = EmailTemplate.objects.filter(organization=org)
        if exclude_id:
            qs = qs.exclude(id=exclude_id)
        while qs.filter(slug=slug).exists():
            slug = f"{base[:150]}-{idx}"
            idx += 1
        return slug

    def create(self, validated_data):
        request = self.context.get("request")
        org = getattr(request, "organization", None)
        validated_data.pop("html_file", None)
        html_content = validated_data.pop("_parsed_html")
        file_name = validated_data.pop("_parsed_file_name", None)
        if not file_name:
            file_name = f"{slugify(validated_data['name']) or 'template'}.html"

        validated_data.pop("html_content", None)
        # DRF multipart QueryDict coerces omitted BooleanFields to False; default to True unless explicitly sent
        if "is_active" not in self.initial_data:
            validated_data["is_active"] = True
        if "is_default" not in self.initial_data and not EmailTemplate.objects.filter(organization=org).exists():
            validated_data["is_default"] = True

        slug = self._unique_slug(org, validated_data["name"])
        if not EmailTemplate.objects.filter(organization=org).exists():
            validated_data["is_default"] = True

        try:
            disk_rel = save_template_to_disk(org.slug, file_name, html_content)
        except Exception:
            disk_rel = ""

        if validated_data.get("is_default"):
            EmailTemplate.objects.filter(organization=org, is_default=True).update(is_default=False)

        return EmailTemplate.objects.create(
            slug=slug,
            file_name=file_name,
            disk_relative_path=disk_rel,
            html_content=html_content,
            **validated_data,
        )

    def update(self, instance, validated_data):
        org = instance.organization
        validated_data.pop("html_file", None)
        new_html = validated_data.pop("_parsed_html", None)
        new_file_name = validated_data.pop("_parsed_file_name", None)
        validated_data.pop("html_content", None)

        if new_html is not None:
            instance.html_content = new_html
            fname = new_file_name or instance.file_name or f"{instance.slug}.html"
            instance.file_name = fname
            try:
                instance.disk_relative_path = save_template_to_disk(
                    org.slug,
                    fname,
                    new_html,
                    existing_rel_path=instance.disk_relative_path,
                )
            except Exception:
                pass

        for attr, val in validated_data.items():
            if attr in ("is_active", "is_default") and attr not in self.initial_data:
                continue
            setattr(instance, attr, val)

        if validated_data.get("is_default"):
            EmailTemplate.objects.filter(organization=org, is_default=True).exclude(id=instance.id).update(
                is_default=False
            )

        instance.save()
        return instance

    def to_representation(self, instance):
        return EmailTemplateDetailSerializer(instance, context=self.context).data


class CampaignRecipientSerializer(serializers.ModelSerializer):
    client_name = serializers.CharField(source="client.client_name", read_only=True, default="")

    class Meta:
        model = CampaignRecipient
        fields = [
            "id",
            "email",
            "name",
            "company_name",
            "client",
            "client_name",
            "lead",
            "source",
            "status",
            "delivery_outcome",
            "smtp_code",
            "error_message",
            "sent_at",
            "auto_reply_subject",
            "auto_reply_snippet",
            "auto_reply_at",
            "opened_count",
            "first_opened_at",
            "last_opened_at",
            "clicked_count",
            "first_clicked_at",
            "last_clicked_at",
            "unsubscribed_at",
        ]


class MarketingCampaignSerializer(serializers.ModelSerializer):
    template_name = serializers.SerializerMethodField()
    parent_campaign_name = serializers.CharField(source="parent_campaign.name", read_only=True, default="")
    created_by_name = serializers.CharField(source="created_by.get_full_name", read_only=True, default="")
    pending_count = serializers.SerializerMethodField()
    open_rate = serializers.SerializerMethodField()
    click_rate = serializers.SerializerMethodField()
    ctor = serializers.SerializerMethodField()
    delivery_rate = serializers.SerializerMethodField()
    followups_count = serializers.SerializerMethodField()

    class Meta:
        model = MarketingCampaign
        fields = [
            "id",
            "campaign_type",
            "parent_campaign",
            "parent_campaign_name",
            "rerun_segment",
            "template",
            "template_name",
            "name",
            "subject",
            "reply_to",
            "cc_emails",
            "bcc_emails",
            "disable_cc",
            "delay_seconds",
            "status",
            "scheduled_for",
            "total_recipients",
            "sent_count",
            "failed_count",
            "skipped_count",
            "pending_count",
            "policy_blocked_count",
            "spam_rejected_count",
            "bounced_count",
            "auto_replied_count",
            "followups_count",
            "track_opens",
            "track_clicks",
            "include_unsubscribe",
            "unique_opens_count",
            "total_opens_count",
            "unique_clicks_count",
            "total_clicks_count",
            "bot_filtered_clicks_count",
            "unsubscribed_count",
            "open_rate",
            "click_rate",
            "ctor",
            "delivery_rate",
            "attachment_name",
            "last_error",
            "created_by_name",
            "created_at",
            "started_at",
            "completed_at",
        ]

    def get_template_name(self, obj):
        return obj.template.name if obj.template else obj.template_name_snapshot

    def get_pending_count(self, obj):
        return max(
            0,
            (obj.total_recipients or 0)
            - (obj.sent_count or 0)
            - (obj.failed_count or 0)
            - (obj.skipped_count or 0),
        )

    def get_open_rate(self, obj):
        if not obj.sent_count:
            return 0.0
        return round((obj.unique_opens_count / obj.sent_count) * 100.0, 1)

    def get_click_rate(self, obj):
        if not obj.sent_count:
            return 0.0
        return round((obj.unique_clicks_count / obj.sent_count) * 100.0, 1)

    def get_ctor(self, obj):
        if not obj.unique_opens_count:
            return 0.0
        return round((obj.unique_clicks_count / obj.unique_opens_count) * 100.0, 1)

    def get_delivery_rate(self, obj):
        denom = (obj.sent_count or 0) + (obj.failed_count or 0)
        if not denom:
            return 0.0
        return round(((obj.sent_count or 0) / denom) * 100.0, 1)

    def get_followups_count(self, obj):
        return getattr(obj, "_followups_count", obj.followups.count() if obj.pk else 0)


class MarketingSuppressionSerializer(serializers.ModelSerializer):
    class Meta:
        model = MarketingSuppression
        fields = ["id", "email", "reason", "notes", "created_at"]
        read_only_fields = ["id", "created_at"]

    def validate_email(self, value):
        return (value or "").strip().lower()


class MarketingLeadSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.get_full_name", read_only=True, default="")
    last_campaign_name = serializers.CharField(source="last_campaign.name", read_only=True, default="")
    groups = serializers.SerializerMethodField()
    group_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        write_only=True,
    )

    class Meta:
        model = MarketingLead
        fields = [
            "id",
            "email",
            "name",
            "company_name",
            "phone",
            "city",
            "country",
            "list_name",
            "tags",
            "notes",
            "emails_sent_count",
            "last_sent_at",
            "last_send_status",
            "last_send_error",
            "last_campaign",
            "last_campaign_name",
            "total_opens",
            "total_clicks",
            "last_opened_at",
            "last_clicked_at",
            "engagement_score",
            "groups",
            "group_ids",
            "created_by_name",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "emails_sent_count",
            "last_sent_at",
            "last_send_status",
            "last_send_error",
            "last_campaign",
            "last_campaign_name",
            "total_opens",
            "total_clicks",
            "last_opened_at",
            "last_clicked_at",
            "engagement_score",
            "groups",
            "created_by_name",
            "created_at",
            "updated_at",
        ]

    def get_groups(self, obj):
        return [{"id": g.id, "name": g.name, "color": g.color} for g in obj.groups.all()]

    def validate_email(self, value):
        return (value or "").strip().lower()

    def create(self, validated_data):
        group_ids = validated_data.pop("group_ids", None)
        instance = super().create(validated_data)
        if group_ids is not None:
            valid_groups = MarketingLeadGroup.objects.filter(
                organization=instance.organization, id__in=group_ids
            )
            instance.groups.set(valid_groups)
        return instance

    def update(self, instance, validated_data):
        group_ids = validated_data.pop("group_ids", None)
        instance = super().update(instance, validated_data)
        if group_ids is not None:
            valid_groups = MarketingLeadGroup.objects.filter(
                organization=instance.organization, id__in=group_ids
            )
            instance.groups.set(valid_groups)
        return instance


class MarketingLeadGroupSerializer(serializers.ModelSerializer):
    leads_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = MarketingLeadGroup
        fields = ["id", "name", "description", "color", "leads_count", "created_at", "updated_at"]
        read_only_fields = ["id", "leads_count", "created_at", "updated_at"]


class MarketingDomainBlockSerializer(serializers.ModelSerializer):
    class Meta:
        model = MarketingDomainBlock
        fields = ["id", "domain", "reason", "notes", "created_at"]
        read_only_fields = ["id", "created_at"]

    def validate_domain(self, value):
        dom = (value or "").strip().lower().lstrip("@")
        if "@" in dom:
            dom = dom.rsplit("@", 1)[-1].strip()
        if not dom or "." not in dom:
            raise serializers.ValidationError("Enter a valid domain like example.com")
        return dom


class CampaignTrackedLinkSerializer(serializers.ModelSerializer):
    class Meta:
        model = CampaignTrackedLink
        fields = ["id", "original_url", "label", "total_clicks", "unique_clicks"]


class EmailTrackingEventSerializer(serializers.ModelSerializer):
    recipient_email = serializers.CharField(source="recipient.email", read_only=True)
    recipient_name = serializers.CharField(source="recipient.name", read_only=True, default="")
    link_url = serializers.CharField(source="tracked_link.original_url", read_only=True, default="")

    class Meta:
        model = EmailTrackingEvent
        fields = [
            "id",
            "event_type",
            "device_type",
            "is_bot_suspected",
            "recipient_email",
            "recipient_name",
            "link_url",
            "created_at",
        ]


class AutomationRuleSerializer(serializers.ModelSerializer):
    email_template_name = serializers.CharField(source="email_template.name", read_only=True, default="")
    trigger_label = serializers.CharField(source="get_trigger_type_display", read_only=True)

    class Meta:
        model = AutomationRule
        fields = [
            "id",
            "name",
            "description",
            "is_active",
            "trigger_type",
            "trigger_label",
            "send_email",
            "send_whatsapp",
            "send_portal_inbox",
            "notify_admin",
            "email_template",
            "email_template_name",
            "email_subject",
            "email_body",
            "whatsapp_message",
            "whatsapp_meta_template_name",
            "conditions",
            "created_at",
            "updated_at",
        ]


class AutomationExecutionLogSerializer(serializers.ModelSerializer):
    rule_name = serializers.CharField(source="rule.name", read_only=True, default="Automation Rule")

    class Meta:
        model = AutomationExecutionLog
        fields = [
            "id",
            "rule",
            "rule_name",
            "trigger_type",
            "channel",
            "target_type",
            "target_id",
            "recipient",
            "attempt_number",
            "status",
            "provider_message_id",
            "rendered_preview",
            "whatsapp_launch_url",
            "error_message",
            "next_eligible_at",
            "created_at",
        ]
