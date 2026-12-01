from pathlib import Path
from django.conf import settings
from django.core.management.base import BaseCommand

from apps.marketing.models import EmailTemplate
from apps.organizations.models import Organization


class Command(BaseCommand):
    help = "Seed Meewa Industries email template from crm_email_sender/email_templates (Ananta stays empty until admin uploads one)."

    def handle(self, *args, **options):
        meewa = Organization.objects.filter(slug="meewa").first()
        if not meewa:
            self.stdout.write(self.style.WARNING("Organization slug='meewa' not found; skipping template seed."))
            return

        if EmailTemplate.objects.filter(organization=meewa).exists():
            self.stdout.write("Meewa Industries already has email template(s); skipping.")
            return

        tpl_path = Path(settings.BASE_DIR).parent / "crm_email_sender" / "email_templates" / "meewa-email-template.html"
        if not tpl_path.is_file():
            self.stdout.write(self.style.WARNING(f"Template file not found at {tpl_path}; skipping."))
            return

        html_content = tpl_path.read_text(encoding="utf-8")
        tpl = EmailTemplate.objects.create(
            organization=meewa,
            name="MEEWA Food-Grade Packaging Campaign",
            slug="meewa-food-grade-packaging-campaign",
            default_subject="MEEWA Industries Private Ltd | Premium Certified Food-Grade Packaging & Custom OEM Solutions",
            file_name="meewa-email-template.html",
            disk_relative_path="meewa-email-template.html",
            html_content=html_content,
            is_default=True,
            is_active=True,
        )
        self.stdout.write(self.style.SUCCESS(f"Seeded template '{tpl.name}' (id={tpl.id}) for Meewa Industries."))
