from django.utils.text import get_valid_filename, slugify
from rest_framework import serializers

from .models import (
    CampaignRecipient,
    EmailTemplate,
    MarketingCampaign,
    MarketingLead,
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
        fields = ["id", "email", "name", "company_name", "client", "client_name", "status", "error_message", "sent_at"]


class MarketingCampaignSerializer(serializers.ModelSerializer):
    template_name = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(source="created_by.get_full_name", read_only=True, default="")
    pending_count = serializers.SerializerMethodField()

    class Meta:
        model = MarketingCampaign
        fields = [
            "id",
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
            "total_recipients",
            "sent_count",
            "failed_count",
            "pending_count",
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
        return max(0, (obj.total_recipients or 0) - (obj.sent_count or 0) - (obj.failed_count or 0))


class MarketingSuppressionSerializer(serializers.ModelSerializer):
    class Meta:
        model = MarketingSuppression
        fields = ["id", "email", "reason", "notes", "created_at"]
        read_only_fields = ["id", "created_at"]

    def validate_email(self, value):
        return (value or "").strip().lower()


class MarketingLeadSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.get_full_name", read_only=True, default="")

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
            "created_by_name",
            "created_at",
            "updated_at",
        ]

    def validate_email(self, value):
        return (value or "").strip().lower()
