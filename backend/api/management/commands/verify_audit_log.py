"""Check that no audit log entry was changed or removed."""
from django.core.management.base import BaseCommand

from api.audit import verify_audit_chain


class Command(BaseCommand):
    help = 'Recompute the audit log hash chain and report the first broken entry, if any.'

    def handle(self, *args, **options):
        result = verify_audit_chain()
        if result['ok']:
            self.stdout.write(self.style.SUCCESS(f"Verified - {result['count']} entries, chain intact."))
            return
        broken = result['broken']
        self.stdout.write(self.style.ERROR(
            f"Broken at entry #{broken['id']} ({broken['created_at']} {broken['action']} "
            f"{broken['entity_label']}): {broken['problem']}"
        ))
        raise SystemExit(1)
