"""The Suppliers list's ``attention`` items (api/supplier_attention.py) and
the fields every other page reads from GET /api/suppliers/."""
from collections import Counter
from datetime import date, timedelta

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from api.models import Category, Supplier, SupplierCategory, SupplierChangeLog, SupplierDocument
from api.tests.document_helpers import verify_documents
from api.tests.test_authorization import _login_as

# Every field the list returned before the redesign; matching, the dashboard
# and the review screen still read them.
EXISTING_FIELDS = {
    'id', 'company_name', 'email', 'status', 'business_type', 'tin', 'contact_person', 'products_services',
    'created_at', 'source', 'philgeps_no', 'is_active', 'deactivated_at', 'deactivated_by',
    'deactivation_reason', 'is_deleted', 'deleted_at', 'deleted_by', 'delete_reason', 'document_flags',
    'document_flag_codes', 'documents_eligible', 'source_label', 'invitation', 'documents_count', 'categories',
    'new_change_count', 'last_change_at', 'needs_attention',
}


def make_supplier(name, status='Approved', valid_until=None, **extra):
    supplier = Supplier.objects.create(
        company_name=name, status=status, business_type='Others',
        email=f'{name.split()[0].lower()}@example.com', **extra,
    )
    verify_documents(supplier, valid_until=valid_until)
    # The helper's TIN is the same for everyone; give each supplier its own.
    bir = SupplierDocument.objects.get(supplier=supplier, doc_type='bir_registration')
    bir.details = {**bir.details, 'tin': f'{supplier.id:03d}-456-789-000'}
    bir.save()
    return supplier


def document(supplier, doc_type):
    return SupplierDocument.objects.get(supplier=supplier, doc_type=doc_type, superseded_by__isnull=True)


class SupplierAttentionTests(TestCase):
    def setUp(self):
        _login_as(self.client, 'admin')
        self.today = timezone.localdate()

    def rows(self, query=''):
        return {row['company_name']: row for row in self.client.get(f'/api/suppliers/{query}').json()}

    def codes(self, row):
        return [item['code'] for item in row['attention']]

    def test_up_to_date_supplier_has_no_attention(self):
        make_supplier('Clean Supplies')
        row = self.rows()['Clean Supplies']
        self.assertEqual(row['attention'], [])
        self.assertFalse(row['needs_attention'])

    def test_expired_document_names_the_document_and_date(self):
        supplier = make_supplier('Lapsed Trading')
        permit = document(supplier, 'mayor_permit')
        SupplierDocument.objects.filter(id=permit.id).update(valid_until=date(2025, 12, 31))
        row = self.rows()['Lapsed Trading']
        self.assertEqual(row['attention'][0]['code'], 'expired')
        self.assertEqual(row['attention'][0]['level'], 'danger')
        self.assertEqual(row['attention'][0]['message'], "Mayor's Permit expired (Dec 31, 2025)")
        self.assertTrue(row['needs_attention'])

    def test_expiring_document_counts_the_days(self):
        supplier = make_supplier('Soon Trading')
        clearance = document(supplier, 'tax_clearance')
        SupplierDocument.objects.filter(id=clearance.id).update(valid_until=self.today + timedelta(days=17))
        row = self.rows()['Soon Trading']
        self.assertEqual(self.codes(row), ['expiring_soon'])
        self.assertEqual(row['attention'][0]['message'], 'Tax Clearance expires in 17 days')
        self.assertTrue(row['needs_attention'])

    def test_unverified_documents_of_a_new_registration(self):
        supplier = Supplier.objects.create(company_name='Fresh Pending', status='Pending Review',
                                           business_type='Others', email='fresh@example.com')
        verify_documents(supplier, status='Pending')
        row = self.rows()['Fresh Pending']
        self.assertEqual(self.codes(row), ['to_verify'])
        self.assertEqual(row['attention'][0]['message'], '5 documents to verify')

    def test_pending_registration_with_every_document_reviewed_waits_for_a_decision(self):
        supplier = Supplier.objects.create(company_name='Reviewed Pending', status='Pending Review',
                                           business_type='Others', email='reviewed@example.com')
        verify_documents(supplier)
        row = self.rows()['Reviewed Pending']
        self.assertEqual(row['attention'][0]['message'], 'Documents reviewed: ready for your decision')
        self.assertEqual(row['decision'], {'can_approve': True, 'can_reject': False, 'reasons': {
            'reject': 'Review the documents before rejecting: reject the document that does not match its details first.',
        }})

    def test_renewal_of_an_approved_supplier(self):
        supplier = make_supplier('Renewing Trading')
        old = document(supplier, 'tax_clearance')
        renewal = SupplierDocument.objects.create(supplier=supplier, doc_type='tax_clearance', filename='new.pdf',
                                                  details=old.details, valid_until=old.valid_until)
        SupplierDocument.objects.filter(id=old.id).update(superseded_by=renewal, superseded_at=timezone.now())
        row = self.rows()['Renewing Trading']
        self.assertEqual(row['attention'][0]['message'], 'Renewal to verify: Tax Clearance')
        # An approved supplier is not decided again from the list.
        self.assertEqual(row['decision'], {'can_approve': False, 'can_reject': False, 'reasons': {}})

    def test_duplicate_document_number_names_the_other_supplier(self):
        first = make_supplier('First Trading')
        second = make_supplier('Second Trading')
        philgeps = document(first, 'philgeps_registration')
        other = document(second, 'philgeps_registration')
        other.details = {**other.details, 'registration_no': philgeps.details['registration_no']}
        other.save()
        rows = self.rows()
        self.assertEqual(self.codes(rows['First Trading']), ['duplicate'])
        self.assertEqual(rows['First Trading']['attention'][0]['message'],
                         'Possible duplicate PhilGEPS no. (also used by Second Trading)')
        self.assertEqual(rows['Second Trading']['attention'][0]['other_supplier_id'], first.id)

    def test_deleted_supplier_is_not_a_duplicate(self):
        first = make_supplier('Kept Trading')
        gone = make_supplier('Gone Trading')
        other = document(gone, 'philgeps_registration')
        other.details = {**other.details, 'registration_no': document(first, 'philgeps_registration').details['registration_no']}
        other.save()
        Supplier.all_objects.filter(id=gone.id).update(is_deleted=True, deleted_at=timezone.now())
        self.assertEqual(self.rows('?show_deleted=1')['Kept Trading']['attention'], [])
        self.assertEqual(self.rows('?show_deleted=1')['Gone Trading']['attention'], [])

    def test_profile_changes_to_review(self):
        supplier = make_supplier('Edited Trading')
        SupplierChangeLog.objects.create(
            supplier=supplier, event_type=SupplierChangeLog.EVENT_FIELD_EDIT, field_name='contact_phone',
            old_value='1', new_value='2', changed_by_role='supplier', changed_at=timezone.now(),
        )
        row = self.rows()['Edited Trading']
        self.assertEqual(self.codes(row), ['profile_change'])
        self.assertEqual(row['attention'][0]['message'], '1 profile change to review')

    def test_no_validity_date_is_shown_but_not_counted(self):
        supplier = make_supplier('Undated Trading')
        SupplierDocument.objects.filter(id=document(supplier, 'mayor_permit').id).update(valid_until=None)
        row = self.rows()['Undated Trading']
        self.assertEqual(self.codes(row), ['no_validity_date'])
        self.assertEqual(row['attention'][0]['level'], 'muted')
        self.assertFalse(row['needs_attention'])

    def test_items_follow_the_priority_order(self):
        supplier = make_supplier('Busy Trading')
        SupplierDocument.objects.filter(id=document(supplier, 'tax_clearance').id).update(
            valid_until=self.today + timedelta(days=5))
        SupplierDocument.objects.filter(id=document(supplier, 'mayor_permit').id).update(
            valid_until=self.today - timedelta(days=3))
        SupplierDocument.objects.filter(id=document(supplier, 'business_permit').id).update(valid_until=None)
        SupplierChangeLog.objects.create(
            supplier=supplier, event_type=SupplierChangeLog.EVENT_FIELD_EDIT, field_name='contact_phone',
            old_value='1', new_value='2', changed_by_role='supplier', changed_at=timezone.now(),
        )
        row = self.rows()['Busy Trading']
        self.assertEqual(self.codes(row), ['expired', 'profile_change', 'expiring_soon', 'no_validity_date'])
        self.assertEqual(row['attention_rank'], 0)

    def test_deactivated_and_rejected_suppliers(self):
        make_supplier('Paused Trading', valid_until=self.today - timedelta(days=1), is_active=False)
        make_supplier('Refused Trading', status='Rejected', valid_until=self.today - timedelta(days=1))
        rows = self.rows()
        self.assertEqual(rows['Paused Trading']['attention'], [])
        # A rejected registration's documents decide nothing, so their dates are not raised.
        self.assertEqual(rows['Refused Trading']['attention'], [])

    def test_list_keeps_every_existing_field(self):
        supplier = make_supplier('Field Trading')
        category = Category.objects.create(name='Office Supplies')
        SupplierCategory.objects.create(supplier=supplier, category=category)
        row = self.rows()['Field Trading']
        self.assertTrue(EXISTING_FIELDS <= set(row), EXISTING_FIELDS - set(row))
        self.assertEqual(row['categories'], ['Office Supplies'])
        self.assertEqual(row['documents_count'], 5)

    def test_query_count_does_not_grow_with_the_list(self):
        make_supplier('One Trading')
        self.client.get('/api/suppliers/')
        with CaptureQueriesContext(connection) as few:
            self.client.get('/api/suppliers/')
        for index in range(5):
            make_supplier(f'More{index} Trading')
        with CaptureQueriesContext(connection) as many:
            self.client.get('/api/suppliers/')
        self.assertEqual(len(few), len(many))


class SeedDemoSuppliersTests(TestCase):
    """seed_demo_suppliers changes demo suppliers only and can run again."""

    def test_states_only_on_demo_suppliers_and_rerun_is_safe(self):
        from django.core.management import call_command
        from io import StringIO

        real = make_supplier('Real Hardware')
        SupplierDocument.objects.filter(supplier=real).update(details={}, valid_until=None, verification_status='Pending')
        for index in range(16):
            supplier = Supplier.objects.create(
                company_name=f'Shop {index:02d} Trading (Demo)', status='Approved', business_type='Corporation',
                email=f'shop{index}@demo-vendors.test', tin=f'9000000{index:02d}-000',
            )
            verify_documents(supplier, with_details=False)

        call_command('seed_demo_suppliers', stdout=StringIO())
        counts = (SupplierDocument.objects.count(), SupplierChangeLog.objects.count())
        call_command('seed_demo_suppliers', stdout=StringIO())
        self.assertEqual((SupplierDocument.objects.count(), SupplierChangeLog.objects.count()), counts)

        _login_as(self.client, 'admin')
        rows = {row['company_name']: row for row in self.client.get('/api/suppliers/').json()}
        codes = Counter(item['code'] for row in rows.values() if row['company_name'].endswith('(Demo)')
                        for item in row['attention'])
        self.assertEqual(codes, Counter({'expired': 2, 'to_verify': 3, 'duplicate': 2, 'profile_change': 2,
                                         'expiring_soon': 3, 'no_validity_date': 2}))
        # Real suppliers are untouched.
        self.assertFalse(SupplierDocument.objects.filter(supplier=real).exclude(details={}).exists())
        self.assertFalse(SupplierDocument.objects.filter(supplier=real, verification_status='Verified').exists())
        # The rest of the demo suppliers are verified with details and dates past 30 days.
        quiet = rows['Shop 15 Trading (Demo)']
        self.assertEqual(quiet['attention'], [])
        self.assertTrue(quiet['documents_eligible'])
