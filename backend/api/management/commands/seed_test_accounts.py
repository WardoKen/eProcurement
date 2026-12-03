"""Create or reset the local test accounts (see TEST_ACCOUNTS.md).

    python manage.py seed_test_accounts

Each account has a fixed test password (see TEST_ACCOUNTS.md). Re-running
resets the passwords and reactivates the accounts; nothing else about
existing records changes. The supplier account keeps its linked Supplier
(``User.supplier``); an unlinked one is linked to the supplier whose email
contains the username, or whose contact person equals the account's full
name. If none matches, an approved demo supplier with verified documents is
created and linked so the portal is usable.

Demo supplier documents carry declared details (permit numbers, validity
dates, ...) like a real registration, with validity dates counted from today
so they stay current. Two more approved demo suppliers show the expiry
states: one with an expired Mayor's Permit (excluded from matching and new
RFQs) and one with a Tax Clearance expiring within 30 days (still eligible,
flagged). Their dates are reset on every run.

The supplier account used to be called ``emailtest``. If that account exists
and ``suppliertest`` does not, it is renamed in place (and its password reset
like the others), keeping its supplier link.

Refuses to run when DEBUG is off, so these weak passwords never reach a
production database by accident.
"""
from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from api.models import Category, Role, Supplier, SupplierCategory, SupplierDocument, User
from api.supplier_registration import REQUIRED_UPLOAD_KEYS, get_required_business_document_key
from api.views import hash_password

TEST_ACCOUNTS = [
    # (username, password, role, full name, email)
    ('admintest', 'admintest', 'admin', 'BAC Secretariat (test)', ''),
    ('endusertest', 'endusertest', 'buyer', 'End User (test)', ''),
    # Renamed from ``emailtest``. It keeps that full name, which is what
    # links it to its supplier at login.
    ('suppliertest', 'suppliertest', 'supplier', 'emailtest', 'emailtest@demo-vendors.test'),
]

# Old username -> new username, applied once when only the old one exists.
RENAMED_ACCOUNTS = {'emailtest': 'suppliertest'}

DEMO_SUPPLIER_CATEGORIES = ['Advertising Agency Services', 'Janitorial Supplies']
DEMO_DOCUMENT_FILE = 'seed_demo_eligibility_document.pdf'
SEED_SUPPLIER_NAME = 'Emailtest Demo Trading'

# (login = password, company name, email, TIN, document type to age, days until it expires)
EXPIRY_DEMO_SUPPLIERS = [
    ('expiredtest', 'Expired Permit Demo Supplies', 'expired-permit@demo-vendors.test', '111-222-333-000', 'mayor_permit', -5),
    ('expiringtest', 'Expiring Soon Demo Trading', 'expiring-soon@demo-vendors.test', '444-555-666-000', 'tax_clearance', 15),
]


class Command(BaseCommand):
    help = 'Create or reset the local test accounts (passwords in TEST_ACCOUNTS.md).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--allow-without-debug', action='store_true',
            help='Run even when DEBUG is off (do not use on production).',
        )

    def handle(self, *args, **options):
        if not settings.DEBUG and not options['allow_without_debug']:
            raise CommandError('DEBUG is off. Test accounts with weak passwords are for local development only.')

        with transaction.atomic():
            for old, new in RENAMED_ACCOUNTS.items():
                if not User.objects.filter(username=new).exists():
                    renamed = User.objects.filter(username=old).update(username=new)
                    if renamed:
                        self.stdout.write(f'Renamed account {old} to {new}')

            for username, password, role_name, full_name, email in TEST_ACCOUNTS:
                role, _ = Role.objects.get_or_create(name=role_name)
                user = User.objects.filter(username=username).first()
                created = user is None
                if created:
                    user = User(username=username, role=role, full_name=full_name, email=email)
                elif user.role_id != role.id:
                    raise CommandError(f'{username} exists with role "{user.role.name}", expected "{role_name}". Not changed.')
                user.password_hash = hash_password(password)
                user.is_active = True
                user.save()
                self.stdout.write(f'{"Created" if created else "Reset"} {role_name} account {username}')

                if role_name == 'supplier':
                    self._ensure_supplier(user)

            for username, name, email, tin, aged_type, days in EXPIRY_DEMO_SUPPLIERS:
                supplier = self._ensure_expiry_demo(name, email, tin, aged_type, days)
                self._ensure_supplier_login(username, supplier)

        self.stdout.write(self.style.SUCCESS('Test accounts ready. Passwords are listed in TEST_ACCOUNTS.md.'))

    def _ensure_supplier(self, user):
        supplier = user.supplier
        if supplier is None:
            supplier = Supplier.objects.filter(email__icontains=user.username).order_by('-created_at').first()
        if supplier is None and user.full_name:
            supplier = Supplier.objects.filter(contact_person__iexact=user.full_name.strip()).order_by('-created_at').first()
        if supplier is not None:
            if user.supplier_id != supplier.id:
                user.supplier = supplier
                user.save(update_fields=['supplier'])
            self.stdout.write(f'  linked to supplier #{supplier.id} {supplier.company_name} ({supplier.status})')
            if supplier.company_name == SEED_SUPPLIER_NAME:
                self._ensure_documents(supplier)
            return

        supplier = Supplier.objects.create(
            company_name=SEED_SUPPLIER_NAME,
            business_type='Corporation',
            business_address='Tuburan, Cebu',
            contact_person=user.full_name or user.username,
            email=user.email or f'{user.username}@demo-vendors.test',
            tin='987-654-321-000',
            products_services='Demo supplier for local testing.',
            status='Approved',
        )
        self._add_categories(supplier)
        self._ensure_documents(supplier)
        user.supplier = supplier
        user.save(update_fields=['supplier'])
        self.stdout.write(f'  created approved supplier #{supplier.id} {supplier.company_name}')

    def _add_categories(self, supplier):
        for name in DEMO_SUPPLIER_CATEGORIES:
            category = Category.objects.filter(name=name).first()
            if category:
                SupplierCategory.objects.get_or_create(supplier=supplier, category=category)

    def _ensure_documents(self, supplier, aged_type=None, days=None):
        """Give a seed-owned demo supplier one verified document of each
        required type with details filled in, valid for a year from today
        (``aged_type`` instead expires ``days`` from today)."""
        today = timezone.localdate()
        doc_keys = list(REQUIRED_UPLOAD_KEYS)
        business_key = get_required_business_document_key(supplier.business_type)
        if business_key:
            doc_keys.append(business_key)
        for key in doc_keys:
            valid_until = today + timedelta(days=days if key == aged_type else 365)
            details = _demo_details(key, supplier, today - timedelta(days=400 if key == aged_type else 30), valid_until)
            document = supplier.documents.filter(doc_type=key, superseded_by__isnull=True).order_by('-uploaded_at').first()
            if document is None:
                document = SupplierDocument(supplier=supplier, doc_type=key, filename=DEMO_DOCUMENT_FILE,
                                            original_name=f'{key}.pdf')
            document.verification_status = 'Verified'
            document.details = details
            document.valid_until = valid_until if 'valid_until' in details else None
            # Verified documents show the BAC's checks: every detail matched.
            checked_at = timezone.now().isoformat()
            document.field_checks = {
                field: {'result': 'match', 'note': '', 'checked_by': 'Seed data', 'checked_at': checked_at}
                for field, value in details.items() if value
            }
            document.save()

    def _ensure_expiry_demo(self, name, email, tin, aged_type, days):
        supplier = Supplier.all_objects.filter(email__iexact=email).first()
        if supplier is None:
            supplier = Supplier.objects.create(
                company_name=name, business_type='Corporation', business_address='Tuburan, Cebu',
                contact_person='Demo Representative', email=email, tin=tin,
                products_services='Demo supplier for the document expiry states.', status='Approved',
            )
            self.stdout.write(f'Created approved demo supplier #{supplier.id} {name}')
        else:
            self.stdout.write(f'Reset demo supplier #{supplier.id} {name}')
        self._add_categories(supplier)
        self._ensure_documents(supplier, aged_type, days)
        when = 'expired' if days < 0 else 'expires'
        self.stdout.write(f'  its {aged_type.replace("_", " ")} {when} on {timezone.localdate() + timedelta(days=days)}')
        return supplier

    def _ensure_supplier_login(self, username, supplier):
        """A supplier login (password = username) for a demo supplier, so the
        renewal can be shown from the supplier side."""
        role, _ = Role.objects.get_or_create(name='supplier')
        user = User.objects.filter(username=username).first()
        if user is None:
            user = User(username=username, role=role, full_name=supplier.contact_person, email=supplier.email)
        elif user.role_id != role.id:
            raise CommandError(f'{username} exists with role "{user.role.name}", expected "supplier". Not changed.')
        user.password_hash = hash_password(username)
        user.is_active = True
        user.supplier = supplier
        user.save()
        self.stdout.write(f'  sign in as {username}')


def _demo_details(doc_type, supplier, issued, valid_until):
    number = f'DEMO-{supplier.id:04d}'
    return {
        'mayor_permit': {'permit_no': f'MP-{number}', 'issuing_lgu': 'Tuburan', 'date_issued': issued.isoformat(),
                         'valid_until': valid_until.isoformat()},
        'business_permit': {'permit_no': f'BP-{number}', 'issuing_lgu': 'Tuburan', 'date_issued': issued.isoformat(),
                            'valid_until': valid_until.isoformat()},
        'philgeps_registration': {'registration_no': f'PG-{number}', 'valid_until': valid_until.isoformat()},
        'bir_registration': {'tin': supplier.tin or '000-000-000-000', 'rdo_code': '083',
                             'registered_name': supplier.company_name, 'date_registered': issued.isoformat()},
        'tax_clearance': {'reference_no': f'TC-{number}', 'date_issued': issued.isoformat(),
                          'valid_until': valid_until.isoformat()},
        'dti_registration': {'registration_no': f'DTI-{number}', 'registered_name': supplier.company_name,
                             'date_registered': issued.isoformat(), 'valid_until': valid_until.isoformat()},
        'sec_registration': {'registration_no': f'SEC-{number}', 'registered_name': supplier.company_name,
                             'date_registered': issued.isoformat()},
        'cda_registration': {'registration_no': f'CDA-{number}', 'registered_name': supplier.company_name,
                             'date_registered': issued.isoformat()},
    }.get(doc_type, {})
