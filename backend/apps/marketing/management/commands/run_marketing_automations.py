import json
from django.core.management.base import BaseCommand

from apps.marketing.automations import run_due_automations
from apps.marketing.deliverability import dispatch_due_scheduled_campaigns, sync_org_imap_campaign_signals
from apps.organizations.models import Organization


class Command(BaseCommand):
    help = "Run scheduled CRM auto-replies, dispatch scheduled campaigns, and optionally sync IMAP bounce/OOO signals."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Preview matching targets without sending emails/WhatsApp.")
        parser.add_argument("--org-id", type=int, default=None, help="Optionally restrict run to one organization ID.")
        parser.add_argument("--sync-imap", action="store_true", help="Also scan IMAP mailboxes for delayed NDR bounces and auto-replies.")

    def handle(self, *args, **options):
        summary = run_due_automations(
            org_id=options.get("org_id"),
            dry_run=options.get("dry_run", False),
        )
        if not options.get("dry_run", False):
            summary["scheduled_campaigns_dispatched"] = dispatch_due_scheduled_campaigns()
            if options.get("sync_imap"):
                imap_results = {}
                orgs = Organization.objects.exclude(imap_host="")
                if options.get("org_id"):
                    orgs = orgs.filter(id=options.get("org_id"))
                for org in orgs:
                    imap_results[org.slug] = sync_org_imap_campaign_signals(org)
                summary["imap_signals"] = imap_results
        self.stdout.write(json.dumps(summary, default=str))
