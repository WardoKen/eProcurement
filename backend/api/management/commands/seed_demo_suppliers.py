"""Give the bulk demo suppliers realistic documents and a few attention states.

    python manage.py seed_demo_suppliers            # apply
    python manage.py seed_demo_suppliers --dry-run  # only report what it would do

Only touches demo suppliers: an email ending in ``@demo-vendors.test`` AND a
company name ending in ``(Demo)``, not deleted. Real suppliers, and the test
accounts' suppliers from ``seed_test_accounts``, are never read or changed.

Every current document of every demo supplier becomes Verified, with declared
details (permit and registration numbers, issuing LGU, TIN, dates) and a
validity date between 4 months and 2 years from today, checked field by field
by "Seed data". Then a handful of them, always the same ones (lowest ids
first), are put in one attention state each, so the Suppliers list's "Needs
attention" tab shows a realistic few:

    expired           2  (Mayor's Permit / Tax Clearance past its date)
    expiring soon     2  (Tax Clearance / PhilGEPS within 30 days)
    documents to verify 3  (a new registration, a renewal, one ready to decide)
    duplicate number  2  (a pair sharing one PhilGEPS no.)
    profile change    2  (a contact number edit the BAC has not reviewed)
    no validity date  2  (shown in grey, not counted as needing attention)

Safe to run again: it updates the same rows in place and adds no duplicates.
The only rows it may add are one renewal document and one profile-change log
entry per supplier in those states, and only when that state is not already
there. Every run resets the demo suppliers to these states (dates are counted
from today, statuses back to Approved). Deactivated or deleted demo suppliers
are left as they are.

Each demo supplier also gets 5-10 products/services for its category, one
per line (api/management/demo_products.py; "Trading A" and "Trading B" get
different lists), so item-level supplier matching has something to compare.
One extra category registration is added (an office equipment dealer also
under Audio and Visual Equipment) to show a supplier registered in a category
whose products match none of its items. Both are set to the same values on
every run.

It sets no passwords and creates no accounts, so unlike seed_test_accounts it
runs with DEBUG off too.
"""
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from api import supplier_changes
from api.management.demo_products import EXTRA_REGISTRATIONS, products_for
from api.models import Category, Supplier, SupplierCategory, SupplierChangeLog, SupplierDocument

DEMO_EMAIL_DOMAIN = '@demo-vendors.test'
DEMO_NAME_SUFFIX = '(Demo)'
RENEWAL_FILE = 'seed_demo_renewal.pdf'
LGUS = ['Mandaue City', 'Cebu City', 'Lapu-Lapu City', 'Talisay City', 'Tuburan', 'Danao City', 'Toledo City']
RDO_CODES = ['080', '081', '082', '083']
CHECKED_BY = 'Seed data'

# State -> how many demo suppliers show it.
STATES = [
    ('expired', 2), ('expiring', 2), ('new_registration', 1), ('renewal', 1), ('ready_to_decide', 1),
    ('duplicate', 2), ('profile_change', 2), ('no_validity_date', 2),
]


def demo_suppliers():
    return (Supplier.objects
            .filter(email__iendswith=DEMO_EMAIL_DOMAIN, company_name__endswith=DEMO_NAME_SUFFIX)
            .order_by('id'))


def _tin(supplier):
    digits = ''.join(ch for ch in supplier.tin or '' if ch.isdigit())
    digits = (digits or f'{supplier.id:09d}').ljust(12, '0')[:12]
    return '-'.join(digits[i:i + 3] for i in range(0, 12, 3))


def demo_details(doc_type, supplier, today):
    """Declared details for one document; unique numbers per supplier."""
    n = supplier.id
    lgu = LGUS[n % len(LGUS)]
    issued = today - timedelta(days=30 + n % 200)
    registered = today - timedelta(days=700 + (n * 37) % 2500)
    valid = today + timedelta(days=120 + (n * 53) % 610)  # 4 months to about 2 years
    name = supplier.company_name
    return {
        'mayor_permit': {'permit_no': f'MP-{issued.year}-{n:05d}', 'issuing_lgu': lgu,
                         'date_issued': issued.isoformat(), 'valid_until': valid.isoformat()},
        'business_permit': {'permit_no': f'BP-{issued.year}-{n:05d}', 'issuing_lgu': lgu,
                            'date_issued': issued.isoformat(), 'valid_until': valid.isoformat()},
        'philgeps_registration': {'registration_no': f'{2020000 + n * 7:07d}', 'valid_until': valid.isoformat()},
        'bir_registration': {'tin': _tin(supplier), 'rdo_code': RDO_CODES[n % len(RDO_CODES)],
                             'registered_name': name, 'date_registered': registered.isoformat()},
        'tax_clearance': {'reference_no': f'TCL-{issued.year}-{n:06d}', 'date_issued': issued.isoformat(),
                          'valid_until': valid.isoformat()},
        'dti_registration': {'registration_no': f'{3100000 + n:07d}', 'registered_name': name,
                             'date_registered': registered.isoformat(), 'valid_until': valid.isoformat()},
        'sec_registration': {'registration_no': f'CS{registered.year}{n:06d}', 'registered_name': name,
                             'date_registered': registered.isoformat()},
        'cda_registration': {'registration_no': f'9520-{n:08d}', 'registered_name': name,
                             'date_registered': registered.isoformat()},
    }.get(doc_type, {})


def _all_match(details, now):
    return {key: {'result': 'match', 'note': '', 'checked_by': CHECKED_BY, 'checked_at': now}
            for key, value in details.items() if value}


def _set(document, details, *, status='Verified', checked=True, now=''):
    document.details = details
    document.valid_until = details.get('valid_until') or None
    document.verification_status = status
    document.field_checks = _all_match(details, now) if checked else {}


class Command(BaseCommand):
    help = 'Give the demo suppliers realistic verified documents and a few attention states (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help='Report what would change; change nothing.')

    def handle(self, *args, **options):
        suppliers = list(demo_suppliers())
        if not suppliers:
            self.stdout.write('No demo suppliers found (email ending in @demo-vendors.test and name ending in "(Demo)"). Nothing to do.')
            return
        needed = sum(count for _, count in STATES)
        picks, cursor = {}, 0
        for state, count in STATES:
            picks[state] = suppliers[cursor:cursor + count]
            cursor += count
        if len(suppliers) < needed:
            self.stdout.write(self.style.WARNING(f'Only {len(suppliers)} demo suppliers; some states get none.'))

        self.stdout.write(f'{len(suppliers)} demo suppliers: documents verified with details, valid 4 months to 2 years.')
        for state, chosen in picks.items():
            for supplier in chosen:
                self.stdout.write(f'  {state.replace("_", " ")}: #{supplier.id} {supplier.company_name}')
        if options['dry_run']:
            self.stdout.write('Dry run: nothing changed.')
            return

        with transaction.atomic():
            self._reset(suppliers)
            self._apply_states(picks)
            added = self._extra_registrations(suppliers)
            updated = self._products(suppliers)
        for company_name, category in added:
            self.stdout.write(f'  registered {company_name} under {category}')
        self.stdout.write(f'Products/services set for {updated} demo supplier(s).')
        self.stdout.write(self.style.SUCCESS('Demo suppliers ready. Safe to run again.'))

    def _extra_registrations(self, suppliers):
        """EXTRA_REGISTRATIONS, added once (only for demo suppliers and categories that exist)."""
        by_name = {s.company_name: s for s in suppliers}
        added = []
        for company_name, category_name in EXTRA_REGISTRATIONS:
            supplier = by_name.get(company_name)
            category = Category.objects.filter(name=category_name).first()
            if supplier is None or category is None:
                continue
            _, created = SupplierCategory.objects.get_or_create(supplier=supplier, category=category)
            if created:
                added.append((company_name, category_name))
        return added

    def _products(self, suppliers):
        """Products/services for every demo supplier, from its first registered category."""
        categories = {}
        for supplier_id, name in (
            SupplierCategory.objects.filter(supplier_id__in=[s.id for s in suppliers])
            .order_by('id').values_list('supplier_id', 'category__name')
        ):
            categories.setdefault(supplier_id, []).append(name)
        changed = []
        for supplier in suppliers:
            products = products_for(supplier.company_name, categories.get(supplier.id, []))
            if products and supplier.products_services != products:
                supplier.products_services = products
                changed.append(supplier)
        Supplier.objects.bulk_update(changed, ['products_services'], batch_size=300)
        return len(changed)

    def _reset(self, suppliers):
        """Every demo supplier: Approved, every current document Verified."""
        today = timezone.localdate()
        now = timezone.now().isoformat()
        ids = [s.id for s in suppliers]
        Supplier.objects.filter(id__in=ids).update(status='Approved')
        by_id = {s.id: s for s in suppliers}
        documents = list(SupplierDocument.objects.filter(supplier_id__in=ids, superseded_by__isnull=True))
        for document in documents:
            _set(document, demo_details(document.doc_type, by_id[document.supplier_id], today), now=now)
        SupplierDocument.objects.bulk_update(
            documents, ['details', 'valid_until', 'verification_status', 'field_checks'], batch_size=300,
        )

    def _current(self, supplier, doc_type):
        return SupplierDocument.objects.filter(supplier=supplier, doc_type=doc_type, superseded_by__isnull=True) \
            .order_by('-uploaded_at', '-id').first()

    def _update(self, supplier, doc_type, **changes):
        document = self._current(supplier, doc_type)
        if document is None:
            return
        for key, value in changes.items():
            setattr(document, key, value)
        document.save()

    def _shift_validity(self, supplier, doc_type, days, today):
        document = self._current(supplier, doc_type)
        if document is None:
            return
        valid_until = today + timedelta(days=days)
        document.details = {**document.details, 'valid_until': valid_until.isoformat()}
        if 'date_issued' in document.details:
            document.details['date_issued'] = (valid_until - timedelta(days=365)).isoformat()
        document.valid_until = valid_until
        document.field_checks = _all_match(document.details, timezone.now().isoformat())
        document.save()

    def _apply_states(self, picks):
        today = timezone.localdate()
        now = timezone.now().isoformat()

        for supplier, (doc_type, days) in zip(picks['expired'], [('mayor_permit', -12), ('tax_clearance', -40)]):
            self._shift_validity(supplier, doc_type, days, today)
        for supplier, (doc_type, days) in zip(picks['expiring'], [('tax_clearance', 17), ('philgeps_registration', 26)]):
            self._shift_validity(supplier, doc_type, days, today)

        # A new registration: every document waiting for the BAC's comparison.
        for supplier in picks['new_registration']:
            Supplier.all_objects.filter(id=supplier.id).update(status='Pending Review')
            documents = list(SupplierDocument.objects.filter(supplier=supplier, superseded_by__isnull=True))
            for document in documents:
                document.verification_status = 'Pending'
                document.field_checks = {}
            SupplierDocument.objects.bulk_update(documents, ['verification_status', 'field_checks'])

        # A renewal: a new Tax Clearance waiting, the old verified one replaced.
        for supplier in picks['renewal']:
            renewal = SupplierDocument.objects.filter(supplier=supplier, doc_type='tax_clearance',
                                                      filename=RENEWAL_FILE).first()
            old = SupplierDocument.objects.filter(supplier=supplier, doc_type='tax_clearance') \
                .exclude(filename=RENEWAL_FILE).order_by('-uploaded_at', '-id').first()
            if renewal is None:
                renewal = SupplierDocument(supplier=supplier, doc_type='tax_clearance', filename=RENEWAL_FILE,
                                           original_name='tax_clearance_renewal.pdf')
            details = demo_details('tax_clearance', supplier, today)
            details.update(reference_no=f'TCL-{today.year + 1}-{supplier.id:06d}',
                           date_issued=today.isoformat(),
                           valid_until=(today + timedelta(days=365)).isoformat())
            _set(renewal, details, status='Pending', checked=False)
            renewal.save()
            if old is not None and old.id != renewal.id:
                _set(old, {**demo_details('tax_clearance', supplier, today),
                           'valid_until': (today + timedelta(days=20)).isoformat()}, now=now)
                old.superseded_by = renewal
                old.superseded_at = old.superseded_at or timezone.now()
                old.save()

        # Every document verified, the registration waiting for the decision.
        for supplier in picks['ready_to_decide']:
            Supplier.all_objects.filter(id=supplier.id).update(status='Pending Review')

        # Two suppliers declaring the same PhilGEPS number.
        pair = picks['duplicate']
        if len(pair) == 2:
            first = self._current(pair[0], 'philgeps_registration')
            if first is not None:
                self._update(pair[1], 'philgeps_registration', details={
                    **self._current(pair[1], 'philgeps_registration').details,
                    'registration_no': first.details['registration_no'],
                })

        # A contact number change the BAC has not reviewed yet (added only
        # when the supplier has no unreviewed change, so no duplicates).
        waiting = supplier_changes.new_change_summary()
        for index, supplier in enumerate(picks['profile_change']):
            if supplier.id in waiting:
                continue
            old_phone = supplier.contact_phone or ''
            new_phone = f'+63 917 555 {1000 + supplier.id % 9000:04d}'
            if old_phone == new_phone:
                new_phone = f'+63 918 555 {1000 + supplier.id % 9000:04d}'
            Supplier.all_objects.filter(id=supplier.id).update(contact_phone=new_phone)
            SupplierChangeLog.objects.create(
                supplier=supplier, event_type=SupplierChangeLog.EVENT_FIELD_EDIT, field_name='contact_phone',
                old_value=old_phone, new_value=new_phone, changed_by_role='supplier',
                changed_by_username='demo supplier', changed_at=timezone.now() - timedelta(hours=index + 1),
            )

        # A permit recorded without its validity date.
        for supplier, doc_type in zip(picks['no_validity_date'], ['mayor_permit', 'business_permit']):
            document = self._current(supplier, doc_type)
            if document is not None:
                details = {key: value for key, value in document.details.items() if key != 'valid_until'}
                _set(document, details, now=now)
                document.save()
