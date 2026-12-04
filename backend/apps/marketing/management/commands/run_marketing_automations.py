import json
from django.core.management.base import BaseCommand

from apps.marketing.automations import run_due_automations


class Command(BaseCommand):
    help = "Run scheduled CRM & Marketing auto-replies (Pending Payment, Deliverables, Quotation Follow-up, Inbox)."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Preview matching targets without sending emails/WhatsApp.")
        parser.add_argument("--org-id", type=int, default=None, help="Optionally restrict run to one organization ID.")

    def handle(self, *args, **options):
        summary = run_due_automations(
            org_id=options.get("org_id"),
            dry_run=options.get("dry_run", False),
        )
        self.stdout.write(json.dumps(summary, default=str))
