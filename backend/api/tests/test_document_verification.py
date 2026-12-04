"""Structured supplier document verification.

Declared details per document, validated on upload; one eligibility rule
(api/eligibility.py) for matching, RFQs and opportunities, with expiry
computed at check time; renewals; duplicate-number and consistency warnings;
and the BAC's field-by-field check before a document can be verified.
"""
import json
import tempfile
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone

from api import document_fields, eligibility
from api.models import (
    AuditLog, Category, PurchaseRequest, PurchaseRequestItem, RFQ, Supplier, SupplierCategory, SupplierDocument, User,
)
from api.tests.document_helpers import all_match, details_field, registration_details, sample_details, verify_documents
from api.tests.test_authorization import _login_as

_PDF = b'%PDF-1.4\n%%EOF\n'
TODAY = timezone.localdate


def _pdf(name='doc.pdf'):
    return SimpleUploadedFile(name, _PDF, content_type='application/pdf')


class _UploadsInTempDir(TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        override = override_settings(BASE_DIR=self._tmp.name)
        override.enable()
        self.addCleanup(override.disable)


def _supplier(name='Acme Supplies', **extra):
    fields = {'company_name': name, 'status': 'Approved', 'business_type': 'Others',
              'email': f'{name.split()[0].lower()}@example.com', 'contact_person': 'Rep', **extra}
    return Supplier.objects.create(**fields)


def _document(supplier, doc_type):
    return supplier.documents.filter(doc_type=doc_type).order_by('-uploaded_at', '-id').first()


def _expire(supplier, doc_type='mayor_permit', days_ago=3):
    document = _document(supplier, doc_type)
    document.valid_until = TODAY() - timedelta(days=days_ago)
    document.save(update_fields=['valid_until'])
    return document


class DetailValidationTests(TestCase):
    def test_missing_required_field(self):
        _, errors = document_fields.validate_details('philgeps_registration', {'valid_until': '2099-01-01'}, TODAY())
        self.assertIn('registration_no', errors)
        self.assertIn('is required', errors['registration_no'])

    def test_bad_tin(self):
        details = {**sample_details('bir_registration'), 'tin': '12-34'}
        _, errors = document_fields.validate_details('bir_registration', details, TODAY())
        self.assertIn('9-digit TIN', errors['tin'])

    def test_tin_with_dashes_and_spaces_is_fine(self):
        details = {**sample_details('bir_registration'), 'tin': '123 456-789'}
        _, errors = document_fields.validate_details('bir_registration', details, TODAY())
        self.assertEqual(errors, {})

    def test_tin_takes_a_3_or_5_digit_branch_code_only(self):
        for tin, ok in (('123-456-789-000', True), ('123-456-789-00000', True),
                        ('123-456-789-0', False), ('123-456-789-0000', False), ('123-456-789-000000', False)):
            details = {**sample_details('bir_registration'), 'tin': tin}
            _, errors = document_fields.validate_details('bir_registration', details, TODAY())
            self.assertEqual('tin' not in errors, ok, tin)

    def test_rdo_code_longer_than_4_characters_is_refused(self):
        details = {**sample_details('bir_registration'), 'rdo_code': '0811A'}
        _, errors = document_fields.validate_details('bir_registration', details, TODAY())
        self.assertIn('4 characters or fewer', errors['rdo_code'])

    def test_config_gives_text_fields_a_max_length_and_format(self):
        bir = {f['key']: f for f in document_fields.config_payload()['bir_registration']['fields']}
        self.assertEqual((bir['tin']['max_length'], bir['tin']['format']), (17, 'tin'))
        self.assertEqual((bir['rdo_code']['max_length'], bir['rdo_code']['format']), (4, 'rdo_code'))
        self.assertEqual(bir['registered_name']['max_length'], document_fields.MAX_TEXT_LENGTH)
        self.assertNotIn('max_length', bir['date_registered'])

    def test_future_issue_date(self):
        details = {**sample_details('tax_clearance'), 'date_issued': (TODAY() + timedelta(days=1)).isoformat()}
        _, errors = document_fields.validate_details('tax_clearance', details, TODAY())
        self.assertIn('cannot be in the future', errors['date_issued'])

    def test_valid_until_before_issue_date(self):
        details = {**sample_details('mayor_permit'), 'date_issued': (TODAY() - timedelta(days=5)).isoformat(),
                   'valid_until': (TODAY() - timedelta(days=10)).isoformat()}
        _, errors = document_fields.validate_details('mayor_permit', details, TODAY())
        self.assertIn('must be after the date issued', errors['valid_until'])

    def test_already_expired(self):
        details = {**sample_details('mayor_permit'), 'date_issued': (TODAY() - timedelta(days=400)).isoformat(),
                   'valid_until': (TODAY() - timedelta(days=1)).isoformat()}
        _, errors = document_fields.validate_details('mayor_permit', details, TODAY())
        self.assertIn('expired on', errors['valid_until'])

    def test_other_eligibility_needs_only_a_title(self):
        cleaned, errors = document_fields.validate_details('other_eligibility', {'document_title': 'ISO 9001'}, TODAY())
        self.assertEqual(errors, {})
        self.assertEqual(cleaned, {'document_title': 'ISO 9001'})


class UploadValidationTests(_UploadsInTempDir):
    def setUp(self):
        super().setUp()
        self.category = Category.objects.get_or_create(name='Office Supplies')[0]

    def _register(self, details):
        return self.client.post('/api/suppliers/register', data={
            'companyName': 'Acme Supply', 'businessType': 'Sole Proprietorship', 'businessAddress': '123 Main',
            'contactPerson': 'Jane Doe', 'contactNumber': '+63 917 123 4567', 'email': 'jane@example.com',
            'productsServices': 'Office supplies', 'category_ids': str(self.category.id),
            'mayor_permit': _pdf(), 'business_permit': _pdf(), 'philgeps_registration': _pdf(),
            'bir_registration': _pdf(), 'tax_clearance': _pdf(), 'dti_registration': _pdf(),
            'document_details': details,
        }, format='multipart')

    def test_registration_stores_the_details_and_validity_date(self):
        response = self._register(registration_details())
        self.assertEqual(response.status_code, 201, response.content)
        permit = SupplierDocument.objects.get(doc_type='mayor_permit')
        self.assertEqual(permit.details['issuing_lgu'], 'Tuburan')
        self.assertEqual(permit.valid_until.isoformat(), permit.details['valid_until'])

    def test_registration_with_an_expired_document_is_rejected(self):
        details = json.loads(registration_details())
        details['tax_clearance']['valid_until'] = (TODAY() - timedelta(days=2)).isoformat()
        response = self._register(json.dumps(details))
        self.assertEqual(response.status_code, 400)
        self.assertIn('expired on', response.json()['document_errors']['tax_clearance']['valid_until'])
        self.assertFalse(Supplier.objects.exists())

    def test_resubmission_with_an_expired_document_is_rejected(self):
        supplier = _supplier(status='For Compliance')
        _login_as(self.client, 'supplier', supplier=supplier)
        response = self.client.post(f'/api/suppliers/{supplier.id}/documents/resubmit/', {
            'doc_type': 'mayor_permit', 'file': _pdf(),
            'details': details_field(valid_until=(TODAY() - timedelta(days=1)).isoformat()),
        })
        self.assertEqual(response.status_code, 400)
        self.assertIn('expired on', response.json()['field_errors']['valid_until'])
        self.assertFalse(supplier.documents.exists())


class EligibilityRuleTests(TestCase):
    def test_existing_documents_without_details_still_pass(self):
        supplier = _supplier()
        verify_documents(supplier, with_details=False)
        state = eligibility.document_state(supplier)
        self.assertTrue(state['eligible'])
        # Only the documents that expire are flagged.
        self.assertEqual(
            sorted(flag['doc_type'] for flag in state['flags']),
            ['business_permit', 'mayor_permit', 'philgeps_registration', 'tax_clearance'],
        )
        self.assertEqual(state['flag_codes'], ['no_validity_date'])

    def test_expiring_soon_stays_eligible_but_is_flagged(self):
        supplier = _supplier()
        verify_documents(supplier)
        document = _document(supplier, 'philgeps_registration')
        document.valid_until = TODAY() + timedelta(days=10)
        document.save(update_fields=['valid_until'])

        state = eligibility.document_state(supplier)
        self.assertTrue(state['eligible'])
        self.assertEqual([flag['code'] for flag in state['flags']], ['expiring_soon'])

    def test_expired_is_not_eligible_with_the_reason(self):
        supplier = _supplier()
        verify_documents(supplier)
        document = _expire(supplier)
        state = eligibility.document_state(supplier)
        self.assertFalse(state['eligible'])
        self.assertEqual(state['reasons'], [f"Expired: Mayor's Permit (valid until {document.valid_until.isoformat()})"])

    def test_a_pending_renewal_does_not_cancel_a_valid_verified_document(self):
        supplier = _supplier()
        verify_documents(supplier)
        SupplierDocument.objects.create(supplier=supplier, doc_type='mayor_permit', filename='renewal.pdf',
                                        verification_status='Pending', details=sample_details('mayor_permit'))
        self.assertTrue(eligibility.document_state(supplier)['eligible'])

    def test_expired_optional_document_is_flagged_but_never_excludes(self):
        supplier = _supplier()
        verify_documents(supplier)
        SupplierDocument.objects.create(supplier=supplier, doc_type='other_eligibility', filename='iso.pdf',
                                        verification_status='Verified', details={'document_title': 'ISO 9001'},
                                        valid_until=TODAY() - timedelta(days=1))
        state = eligibility.document_state(supplier)
        self.assertTrue(state['eligible'])
        self.assertEqual([(flag['code'], flag['required']) for flag in state['flags']], [('expired', False)])


class ExpiryEffectTests(TestCase):
    """Expired documents remove the supplier from matching and new RFQs only."""

    def setUp(self):
        self.category = Category.objects.get_or_create(name='Janitorial Supplies')[0]
        self.pr = PurchaseRequest.objects.create(entity_name='CTU-Tuburan Campus', pr_no='2026-12-001',
                                                 status=PurchaseRequest.STATUS_MATCHED, grand_total=1000)
        PurchaseRequestItem.objects.create(purchase_request=self.pr, item_description='Mop', category=self.category.name,
                                           quantity=1, unit='pc', unit_cost=1000, total_cost=1000)
        self.supplier = _supplier()
        verify_documents(self.supplier)
        SupplierCategory.objects.create(supplier=self.supplier, category=self.category)
        _login_as(self.client, 'admin')

    def _group(self):
        return self.client.get(f'/api/pr/{self.pr.id}/supplier-match/').json()['groups'][0]

    def _new_rfq(self):
        return self.client.post(f'/api/pr/{self.pr.id}/rfq/', data=json.dumps({
            'supplier_id': self.supplier.id, 'category': self.category.name, 'mode_of_procurement': 'Shopping',
        }), content_type='application/json')

    def test_expired_supplier_is_listed_as_excluded_with_the_reason(self):
        self.assertEqual([s['id'] for s in self._group()['suppliers']], [self.supplier.id])
        document = _expire(self.supplier)

        group = self._group()
        self.assertEqual(group['suppliers'], [])
        self.assertEqual(group['excluded_suppliers'], [{
            'id': self.supplier.id, 'company_name': 'Acme Supplies',
            'reasons': [f"Expired: Mayor's Permit (valid until {document.valid_until.isoformat()})"],
        }])

    def test_expiring_supplier_is_still_matched_and_flagged(self):
        document = _document(self.supplier, 'tax_clearance')
        document.valid_until = TODAY() + timedelta(days=5)
        document.save(update_fields=['valid_until'])
        [matched] = self._group()['suppliers']
        self.assertEqual([flag['code'] for flag in matched['document_flags']], ['expiring_soon'])

    def test_a_new_rfq_is_refused_with_the_reason(self):
        _expire(self.supplier)
        response = self._new_rfq()
        self.assertEqual(response.status_code, 400)
        self.assertIn("Expired: Mayor's Permit", response.json()['message'])
        self.assertFalse(RFQ.objects.exists())

    def test_a_manual_selection_is_refused_too(self):
        _expire(self.supplier)
        response = self.client.post(f'/api/pr/{self.pr.id}/rfq/', data=json.dumps({
            'supplier_id': self.supplier.id, 'category': self.category.name, 'selection_type': RFQ.SELECTION_MANUAL_BAC,
        }), content_type='application/json')
        self.assertEqual(response.status_code, 400)

    def test_rfqs_already_sent_are_untouched(self):
        self.assertEqual(self._new_rfq().status_code, 201)
        rfq = RFQ.objects.get()
        RFQ.objects.filter(id=rfq.id).update(status=RFQ.STATUS_SENT, rfq_no='2026-12-001-01')
        _expire(self.supplier)

        rfq.refresh_from_db()
        self.assertEqual(rfq.status, RFQ.STATUS_SENT)
        supplier_client = self.client_class()
        _login_as(supplier_client, 'supplier', supplier=self.supplier)
        rfqs = supplier_client.get(f'/api/suppliers/{self.supplier.id}/rfqs/').json()['rfqs']
        self.assertEqual([row['id'] for row in rfqs], [rfq.id])
        # The account itself stays Approved.
        self.supplier.refresh_from_db()
        self.assertEqual(self.supplier.status, 'Approved')

    def test_expired_supplier_sees_no_new_opportunities(self):
        _expire(self.supplier)
        supplier_client = self.client_class()
        _login_as(supplier_client, 'supplier', supplier=self.supplier)
        response = supplier_client.get(f'/api/suppliers/{self.supplier.id}/opportunities/')
        self.assertEqual(response.json()['opportunities'], [])


class RenewalTests(_UploadsInTempDir):
    def test_verifying_a_renewal_makes_an_expired_supplier_eligible_again(self):
        supplier = _supplier()
        verify_documents(supplier)
        expired = _expire(supplier)
        self.assertFalse(eligibility.document_state(supplier)['eligible'])

        supplier_client = self.client_class()
        _login_as(supplier_client, 'supplier', supplier=supplier)
        renewed_until = TODAY() + timedelta(days=300)
        response = supplier_client.post(f'/api/suppliers/{supplier.id}/documents/resubmit/', {
            'doc_type': 'mayor_permit', 'file': _pdf('permit-2027.pdf'),
            'details': details_field(permit_no='MP-2027', valid_until=renewed_until.isoformat()),
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['supplier_status'], 'Approved')  # a renewal never changes the status
        renewal = SupplierDocument.objects.get(id=response.json()['document']['id'])
        self.assertEqual(renewal.verification_status, 'Pending')
        self.assertEqual(renewal.valid_until, renewed_until)
        expired.refresh_from_db()
        self.assertEqual(expired.superseded_by_id, renewal.id)  # kept, marked replaced
        self.assertFalse(eligibility.document_state(supplier)['eligible'])  # not until verified

        _login_as(self.client, 'admin')
        checks = {key: {'result': 'match'} for key in renewal.details}
        response = self.client.patch(f'/api/suppliers/{supplier.id}/status/', data=json.dumps({
            'status': 'Approved', 'document_statuses': {str(renewal.id): 'Verified'},
            'document_reviews': {str(renewal.id): {'field_checks': checks}},
        }), content_type='application/json')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(eligibility.document_state(supplier)['eligible'])


class DuplicateWarningTests(TestCase):
    def _warnings(self, supplier, doc_type):
        client = self.client_class()
        _login_as(client, 'admin')
        documents = client.get(f'/api/suppliers/{supplier.id}/profile/').json()['documents']
        return next(d for d in documents if d['doc_type'] == doc_type)['warnings']

    def _with(self, supplier, doc_type, **details):
        SupplierDocument.objects.create(supplier=supplier, doc_type=doc_type, filename=f'{doc_type}.pdf',
                                        details={**sample_details(doc_type), **details})

    def test_same_philgeps_number_across_suppliers_is_flagged(self):
        acme, abc = _supplier('Acme Supplies'), _supplier('ABC Trading')
        self._with(acme, 'philgeps_registration', registration_no='12345')
        self._with(abc, 'philgeps_registration', registration_no=' 123-45 ')
        [warning] = self._warnings(acme, 'philgeps_registration')
        self.assertEqual(warning['message'], 'PhilGEPS no. 12345 is also used by ABC Trading')
        self.assertEqual(warning['other_supplier_id'], abc.id)

    def test_same_permit_number_from_a_different_lgu_is_not_flagged(self):
        acme, abc = _supplier('Acme Supplies'), _supplier('ABC Trading')
        self._with(acme, 'mayor_permit', permit_no='2026-001', issuing_lgu='Tuburan')
        self._with(abc, 'mayor_permit', permit_no='2026-001', issuing_lgu='Cebu City')
        self.assertEqual(self._warnings(acme, 'mayor_permit'), [])

    def test_same_permit_number_and_lgu_is_flagged_across_permit_types(self):
        acme, abc = _supplier('Acme Supplies'), _supplier('ABC Trading')
        self._with(acme, 'mayor_permit', permit_no='2026-001', issuing_lgu='Tuburan')
        self._with(abc, 'business_permit', permit_no='2026001', issuing_lgu='TUBURAN')
        self.assertEqual(len(self._warnings(acme, 'mayor_permit')), 1)

    def test_the_suppliers_own_documents_are_ignored(self):
        acme = _supplier('Acme Supplies')
        self._with(acme, 'philgeps_registration', registration_no='12345')
        self._with(acme, 'philgeps_registration', registration_no='12345')
        self.assertEqual(self._warnings(acme, 'philgeps_registration'), [])


class ConsistencyWarningTests(TestCase):
    def _warning_codes(self, supplier, doc_type, **details):
        document = SupplierDocument(supplier=supplier, doc_type=doc_type, details={**sample_details(doc_type), **details})
        return [warning['code'] for warning in document_fields.consistency_warnings(document, supplier)]

    def test_tin_differing_from_the_profile(self):
        supplier = _supplier(tin='123-456-789-000')
        self.assertEqual(self._warning_codes(supplier, 'bir_registration', tin='123 456 789 000'), [])
        self.assertIn('tin_mismatch', self._warning_codes(supplier, 'bir_registration', tin='999-456-789-000'))

    def test_name_comparison_ignores_case_punctuation_and_legal_suffixes(self):
        supplier = _supplier('Acme Supplies, Inc.')
        self.assertEqual(self._warning_codes(supplier, 'sec_registration', registered_name='ACME SUPPLIES CORP'), [])

    def test_words_like_trading_are_still_compared(self):
        supplier = _supplier('Acme Supplies')
        self.assertEqual(self._warning_codes(supplier, 'dti_registration', registered_name='Acme Supplies Trading'),
                         ['name_mismatch'])


class RegistrationDecisionTests(TestCase):
    """The BAC decides a registration on its reviewed documents only."""

    def setUp(self):
        self.supplier = _supplier(status='Pending Review')
        verify_documents(self.supplier, status='Pending')
        _login_as(self.client, 'admin')

    def _decide(self, status, remarks='', **extra):
        return self.client.patch(f'/api/suppliers/{self.supplier.id}/status/', data=json.dumps({
            'status': status, 'remarks': remarks, **extra,
        }), content_type='application/json')

    def test_approval_needs_every_required_document_verified(self):
        response = self._decide('Approved')
        self.assertEqual(response.status_code, 400)
        self.assertIn("Not yet verified: Mayor's Permit", response.json()['message'])
        self.supplier.refresh_from_db()
        self.assertEqual(self.supplier.status, 'Pending Review')

        documents = list(self.supplier.documents.all())
        response = self._decide(
            'Approved',
            document_statuses={str(d.id): 'Verified' for d in documents},
            document_reviews={str(d.id): {'field_checks': all_match(d)} for d in documents},
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.supplier.refresh_from_db()
        self.assertEqual(self.supplier.status, 'Approved')

    def test_rejection_needs_a_rejected_document(self):
        response = self._decide('Rejected', 'Fake permit.')
        self.assertEqual(response.status_code, 400)
        self.assertIn('reject the document that does not match', response.json()['message'])

        permit = _document(self.supplier, 'mayor_permit')
        response = self._decide('Rejected', 'Fake permit.', document_statuses={str(permit.id): 'Rejected'},
                                document_reviews={str(permit.id): {'field_checks': {
                                    'permit_no': {'result': 'mismatch', 'note': 'Not on the file'}}}})
        self.assertEqual(response.status_code, 200, response.content)
        self.supplier.refresh_from_db()
        self.assertEqual(self.supplier.status, 'Rejected')

    def test_rejecting_a_document_needs_a_detail_marked_does_not_match(self):
        permit = _document(self.supplier, 'mayor_permit')
        response = self._decide('Pending Review', document_statuses={str(permit.id): 'Rejected'},
                                document_reviews={str(permit.id): {'field_checks': all_match(permit)}})
        self.assertEqual(response.status_code, 400)
        self.assertIn("Compare the Mayor's Permit with its details first", response.json()['message'])
        permit.refresh_from_db()
        self.assertEqual(permit.verification_status, 'Pending')

    def test_documents_without_details_can_be_rejected_as_is(self):
        legacy = _document(self.supplier, 'mayor_permit')
        legacy.details = {}
        legacy.save(update_fields=['details'])
        response = self._decide('Pending Review', document_statuses={str(legacy.id): 'Rejected'})
        self.assertEqual(response.status_code, 200, response.content)

    def test_keeping_an_approved_status_is_not_a_new_decision(self):
        self.supplier.status = 'Approved'
        self.supplier.save(update_fields=['status'])
        response = self._decide('Approved')  # e.g. "Apply Document Changes"
        self.assertEqual(response.status_code, 200, response.content)


class FieldCheckTests(TestCase):
    def setUp(self):
        self.supplier = _supplier(status='Pending Review')
        self.document = SupplierDocument.objects.create(
            supplier=self.supplier, doc_type='mayor_permit', filename='permit.pdf',
            details=sample_details('mayor_permit'), valid_until=TODAY() + timedelta(days=365),
        )
        _login_as(self.client, 'admin')

    def _decide(self, status='Pending Review', remarks='', statuses=None, reviews=None):
        return self.client.patch(f'/api/suppliers/{self.supplier.id}/status/', data=json.dumps({
            'status': status, 'remarks': remarks, 'document_statuses': statuses or {},
            'document_reviews': reviews or {},
        }), content_type='application/json')

    def _checks(self, **results):
        return {key: {'result': results.get(key, 'match'), 'note': ''} for key in self.document.details}

    def test_verify_is_refused_unless_every_field_is_marked_match(self):
        response = self._decide(statuses={str(self.document.id): 'Verified'},
                                reviews={str(self.document.id): {'field_checks': self._checks(valid_until='mismatch')}})
        self.assertEqual(response.status_code, 400)
        self.assertIn('Not yet matched: Valid until', response.json()['message'])
        self.document.refresh_from_db()
        self.assertEqual(self.document.verification_status, 'Pending')
        self.assertEqual(self.document.field_checks, {})  # nothing saved

    def test_verify_with_every_field_matched(self):
        response = self._decide(statuses={str(self.document.id): 'Verified'},
                                reviews={str(self.document.id): {'field_checks': self._checks()}})
        self.assertEqual(response.status_code, 200, response.content)
        self.document.refresh_from_db()
        self.assertEqual(self.document.verification_status, 'Verified')
        self.assertEqual(self.document.field_checks['permit_no']['result'], 'match')
        self.assertTrue(self.document.field_checks['permit_no']['checked_by'])
        self.assertTrue(AuditLog.objects.filter(action=AuditLog.ACTION_STATUS_CHANGED, entity_type='supplier_document',
                                                entity_id=self.document.id).exists())

    def test_return_for_compliance_keeps_the_mismatches_and_the_remarks(self):
        checks = self._checks(valid_until='mismatch')
        checks['valid_until']['note'] = 'The permit says 2026-06-30.'
        remarks = "Mayor's Permit: Valid until does not match the document (The permit says 2026-06-30.)."
        response = self._decide('For Compliance', remarks, reviews={str(self.document.id): {'field_checks': checks}})
        self.assertEqual(response.status_code, 200, response.content)
        self.supplier.refresh_from_db()
        self.assertEqual(self.supplier.status, 'For Compliance')
        self.assertEqual(self.supplier.review_remarks, remarks)
        self.document.refresh_from_db()
        self.assertEqual(self.document.field_checks['valid_until']['result'], 'mismatch')
        self.assertTrue(AuditLog.objects.filter(entity_type='supplier', action=AuditLog.ACTION_STATUS_CHANGED,
                                                reason=remarks).exists())

    def test_the_bac_can_correct_the_validity_date(self):
        corrected = TODAY() + timedelta(days=200)
        response = self._decide(reviews={str(self.document.id): {'valid_until': corrected.isoformat(),
                                                                 'field_checks': self._checks()}})
        self.assertEqual(response.status_code, 200, response.content)
        self.document.refresh_from_db()
        self.assertEqual(self.document.valid_until, corrected)
        self.assertIn('Corrected by the BAC', self.document.field_checks['valid_until']['note'])
        # The supplier's declared value is kept as declared.
        self.assertNotEqual(self.document.details['valid_until'], corrected.isoformat())
        entry = AuditLog.objects.get(action=AuditLog.ACTION_UPDATED, entity_id=self.document.id)
        self.assertEqual(entry.changes['valid_until']['after'], corrected.isoformat())

    def test_a_cleared_mismatch_is_removed(self):
        self.document.field_checks = {'valid_until': {'result': 'mismatch', 'note': 'Wrong year.'}}
        self.document.save(update_fields=['field_checks'])
        response = self._decide(reviews={str(self.document.id): {'field_checks': {'valid_until': {'result': '', 'note': ''}}}})
        self.assertEqual(response.status_code, 200, response.content)
        self.document.refresh_from_db()
        self.assertNotIn('valid_until', self.document.field_checks)

    def test_old_documents_without_details_can_still_be_verified(self):
        legacy = SupplierDocument.objects.create(supplier=self.supplier, doc_type='tax_clearance', filename='tax.pdf')
        response = self._decide(statuses={str(legacy.id): 'Verified'})
        self.assertEqual(response.status_code, 200, response.content)


class BadgeAndDashboardTests(TestCase):
    def test_supplier_list_and_admin_dashboard_show_expiring_documents(self):
        expiring, expired = _supplier('Acme Supplies'), _supplier('Bravo Office Depot')
        verify_documents(expiring, expired)
        soon = _document(expiring, 'tax_clearance')
        soon.valid_until = TODAY() + timedelta(days=12)
        soon.save(update_fields=['valid_until'])
        _expire(expired)
        _login_as(self.client, 'admin')

        rows = {row['company_name']: row for row in self.client.get('/api/suppliers/').json()}
        self.assertEqual(rows['Acme Supplies']['document_flag_codes'], ['expiring_soon'])
        self.assertEqual(rows['Bravo Office Depot']['document_flag_codes'], ['expired'])
        self.assertFalse(rows['Bravo Office Depot']['documents_eligible'])

        summary = self.client.get('/api/admin/dashboard-summary/').json()['expiring_documents']
        self.assertEqual((summary['expiring_count'], summary['expired_count']), (1, 1))
        self.assertEqual(summary['documents'][0]['company_name'], 'Bravo Office Depot')  # soonest first


class SupplierDashboardRenewalTests(_UploadsInTempDir):
    def test_dashboard_lists_documents_to_renew_and_notes_an_uploaded_renewal(self):
        supplier = _supplier()
        verify_documents(supplier)
        _expire(supplier)
        soon = _document(supplier, 'tax_clearance')
        soon.valid_until = TODAY() + timedelta(days=10)
        soon.save(update_fields=['valid_until'])
        _login_as(self.client, 'supplier', supplier=supplier)

        summary = self.client.get(f'/api/suppliers/{supplier.id}/dashboard/').json()
        self.assertFalse(summary['documents_eligible'])
        renewals = {row['doc_type']: row for row in summary['document_renewals']}
        self.assertEqual(renewals['mayor_permit']['code'], 'expired')
        self.assertEqual(renewals['tax_clearance']['code'], 'expiring_soon')
        self.assertFalse(renewals['tax_clearance']['renewal_pending'])

        response = self.client.post(f'/api/suppliers/{supplier.id}/documents/resubmit/', {
            'doc_type': 'tax_clearance', 'file': _pdf('tax-2027.pdf'), 'details': details_field('tax_clearance'),
        })
        self.assertEqual(response.status_code, 200, response.content)
        summary = self.client.get(f'/api/suppliers/{supplier.id}/dashboard/').json()
        renewals = {row['doc_type']: row for row in summary['document_renewals']}
        self.assertTrue(renewals['tax_clearance']['renewal_pending'])  # still counts until verified
        self.assertFalse(renewals['mayor_permit']['renewal_pending'])


@override_settings(DEBUG=True)
class SeedDemoSupplierTests(TestCase):
    def test_seed_creates_demo_suppliers_in_each_expiry_state(self):
        from django.core.management import call_command
        from io import StringIO
        call_command('seed_test_accounts', stdout=StringIO())
        call_command('seed_test_accounts', stdout=StringIO())  # re-running resets, never duplicates

        states = {}
        for supplier in Supplier.objects.filter(email__endswith='@demo-vendors.test'):
            documents = list(supplier.documents.all())
            self.assertTrue(all(document.details for document in documents), supplier.company_name)
            states[supplier.company_name] = eligibility.document_state(supplier, documents=documents)
        self.assertEqual(len(states), 3)
        self.assertTrue(states['Emailtest Demo Trading']['eligible'])
        self.assertEqual(states['Emailtest Demo Trading']['flags'], [])
        self.assertFalse(states['Expired Permit Demo Supplies']['eligible'])
        self.assertIn("Expired: Mayor's Permit", states['Expired Permit Demo Supplies']['reasons'][0])
        self.assertTrue(states['Expiring Soon Demo Trading']['eligible'])
        self.assertEqual(states['Expiring Soon Demo Trading']['flag_codes'], ['expiring_soon'])
        logins = dict(User.objects.filter(username__in=['expiredtest', 'expiringtest']).values_list('username', 'supplier__company_name'))
        self.assertEqual(logins, {'expiredtest': 'Expired Permit Demo Supplies', 'expiringtest': 'Expiring Soon Demo Trading'})
